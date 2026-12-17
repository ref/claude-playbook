// Waits on one pull request head and reports the first decisive outcome: `red` as soon as
// any check or status fails, `green` once every required check passed, `merged` when the PR
// was merged meanwhile (auto-merge, or the human), `timeout` when the wait outlives its
// limit. A `red` from a check that runs the code also says whether the trunk itself is red
// (`trunk`): that red is not the PR's to fix. The `ship` skill runs it in the background
// after every push and acts on the one JSON line it prints.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// The two merge gates of AGENTS.md "Getting to the trunk".
export const REQUIRED = ['checks', 'pr-gates'];

// `cancelled` is red too: the newest run of a check on the waited head is cancelled when its
// job ran out of time (a hung test) or a person stopped it. A run cancelled because a newer
// push replaced it belongs to an older head, which this wait never judges.
const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required', 'cancelled']);
const PASSED = new Set(['success', 'neutral', 'skipped']);

// checkRuns: the head's check runs (REST shape). statuses: the latest status per context,
// as the combined-status endpoint returns them. since (ms, optional): a `pr-gates` run that
// failed and started before it counts as still running. A PR edit re-runs `pr-gates` on the
// same head, and until the new run appears the old failure is the newest one. Only
// `pr-gates`: the edit re-runs nothing else, so any other failure stays red.
export function classify({ checkRuns, statuses, since }) {
  // A re-run is a new check run with the same name; only the latest one counts.
  const latest = new Map();
  for (const run of checkRuns) {
    const seen = latest.get(run.name);
    if (!seen || run.id > seen.id) latest.set(run.name, run);
  }
  const passed = new Set();
  const failed = [];
  for (const run of latest.values()) {
    if (run.status !== 'completed') continue;
    if (FAILED.has(run.conclusion)) {
      if (since !== undefined && run.name === 'pr-gates' && Date.parse(run.started_at) < since) continue;
      failed.push({ name: run.name, kind: 'check', description: run.conclusion, url: run.html_url ?? '' });
    } else if (PASSED.has(run.conclusion)) {
      passed.add(run.name);
    }
  }
  for (const status of statuses) {
    if (status.state === 'success') {
      passed.add(status.context);
      continue;
    }
    if (status.state !== 'failure' && status.state !== 'error') continue;
    failed.push({ name: status.context, kind: 'status', description: status.description ?? '', url: status.target_url ?? '' });
  }
  const pending = REQUIRED.filter((name) => !passed.has(name));
  const outcome = failed.length > 0 ? 'red' : pending.length === 0 ? 'green' : 'pending';
  return { outcome, failed, pending };
}

// runs: the push runs of ci.yml on the PR's base branch, newest first. The newest one that
// was not cancelled decides: the `concurrency` group cancels a trunk run when the next merge
// lands, so a cancelled run says nothing. The open `master-red` issue is not the signal; it
// can outlive its red.
export function trunkOf(runs) {
  const run = runs.find((r) => r.conclusion !== 'cancelled');
  if (!run) return { state: 'unknown' };
  const url = run.html_url ?? '';
  if (run.status !== 'completed') return { state: 'pending', url };
  if (FAILED.has(run.conclusion)) return { state: 'red', url };
  return PASSED.has(run.conclusion) ? { state: 'green', url } : { state: 'unknown' };
}

// Reads the trunk for a red PR, waiting for a run that is still going until the deadline.
async function readTrunk({ api, branch, sleep, now, deadline, intervalMs, log }) {
  for (;;) {
    let trunk;
    try {
      trunk = trunkOf(await api.trunkRuns(branch));
    } catch (error) {
      return { state: 'unknown', description: error.message };
    }
    if (trunk.state !== 'pending' || now() >= deadline) return trunk;
    log(`red; waiting for the trunk's own run: ${trunk.url}`);
    await sleep(intervalMs);
  }
}

// api: { pull(pr) -> { state, merged, headSha, baseRef }, checkRuns(sha), statuses(sha),
// trunkRuns(branch) }; any of them may throw. sha: the head this wait is for; while the PR
// shows another head (GitHub not caught up with the push yet) nothing is judged, and after
// movedGraceMs it is `moved`.
export async function waitFor({ pr, sha, since, api, sleep, now, intervalMs, timeoutMs, movedGraceMs, maxErrors = 5, log = () => {} }) {
  const start = now();
  let errors = 0;
  let mismatchSince = null;
  let pending = [...REQUIRED];
  let lastReport = '';
  for (;;) {
    try {
      const pull = await api.pull(pr);
      errors = 0;
      if (pull.state !== 'open') return { outcome: pull.merged ? 'merged' : 'closed', pr, sha: pull.headSha };
      if (sha && pull.headSha !== sha) {
        mismatchSince ??= now();
        if (now() - mismatchSince >= movedGraceMs) return { outcome: 'moved', pr, sha: pull.headSha, expected: sha };
      } else {
        mismatchSince = null;
        const result = classify({ checkRuns: await api.checkRuns(pull.headSha), statuses: await api.statuses(pull.headSha), since });
        if (result.outcome === 'green') return { ...result, pr, sha: pull.headSha };
        if (result.outcome === 'red') {
          // `pr-gates` and a commit status never run the code, so the trunk cannot break them.
          const ranCode = result.failed.some((f) => f.kind === 'check' && f.name !== 'pr-gates');
          if (!ranCode) return { ...result, pr, sha: pull.headSha };
          const trunk = await readTrunk({ api, branch: pull.baseRef, sleep, now, deadline: start + timeoutMs, intervalMs, log });
          return { ...result, pr, sha: pull.headSha, trunk };
        }
        pending = result.pending;
        const report = `waiting for ${pending.join(', ')}`;
        if (report !== lastReport) log(report);
        lastReport = report;
      }
    } catch (error) {
      errors += 1;
      log(`GitHub API error ${errors}/${maxErrors}: ${error.message}`);
      if (errors >= maxErrors) return { outcome: 'error', pr, sha: sha ?? null, description: error.message };
    }
    if (now() - start >= timeoutMs) return { outcome: 'timeout', pr, sha: sha ?? null, pending };
    await sleep(intervalMs);
  }
}

function gh(args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error((r.stderr || `gh api exited with ${r.status}`).trim());
  return r.stdout;
}

const restApi = {
  pull(pr) {
    const p = JSON.parse(gh([`repos/{owner}/{repo}/pulls/${pr}`]));
    return { state: p.state, merged: p.merged, headSha: p.head.sha, baseRef: p.base.ref };
  },
  checkRuns(sha) {
    const out = gh([
      '--paginate',
      `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`,
      '--jq',
      '.check_runs[] | {id, name, status, conclusion, html_url, started_at}',
    ]);
    return out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  },
  statuses(sha) {
    return JSON.parse(gh([`repos/{owner}/{repo}/commits/${sha}/status`])).statuses;
  },
  trunkRuns(branch) {
    const out = gh([
      `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&event=push&per_page=10`,
      '--jq',
      '.workflow_runs[] | {id, status, conclusion, html_url}',
    ]);
    return out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  },
};

const USAGE =
  'usage: wait.mjs --pr <number> [--sha <head sha>] [--since <ISO time>] [--interval <seconds, 30>] [--timeout <minutes, 30>]';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!key.startsWith('--') || argv[i + 1] === undefined) return null;
    args[key.slice(2)] = argv[i + 1];
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  const pr = Number(args?.pr);
  const interval = Number(args?.interval ?? 30);
  const timeout = Number(args?.timeout ?? 30);
  const since = args?.since === undefined ? undefined : Date.parse(args.since);
  if (!Number.isInteger(pr) || pr <= 0 || !(interval > 0) || !(timeout > 0) || Number.isNaN(since)) {
    console.error(USAGE);
    return 2;
  }
  const result = await waitFor({
    pr,
    sha: args.sha,
    since,
    api: restApi,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    intervalMs: interval * 1000,
    timeoutMs: timeout * 60_000,
    movedGraceMs: 3 * 60_000,
    log: (line) => console.error(`pr-wait: ${line}`),
  });
  console.log(JSON.stringify(result));
  return ['green', 'merged'].includes(result.outcome) ? 0 : result.outcome === 'red' ? 1 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
