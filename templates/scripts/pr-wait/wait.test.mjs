import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REQUIRED, classify, trunkOf, waitFor } from './wait.mjs';

const SHA = 'a'.repeat(40);

function run(name, conclusion, id = 1) {
  return conclusion === null
    ? { id, name, status: 'in_progress', conclusion: null, html_url: `https://ci/${name}/${id}` }
    : { id, name, status: 'completed', conclusion, html_url: `https://ci/${name}/${id}` };
}

const GREEN_RUNS = ['checks', 'pr-gates'].map((n) => run(n, 'success'));
const APPROVED = { context: 'some/status', state: 'success', description: 'ok', target_url: '' };

test('a PR waits for the two gates', () => {
  assert.deepEqual(REQUIRED, ['checks', 'pr-gates']);
});

test('every required check passed: green', () => {
  const r = classify({ checkRuns: GREEN_RUNS, statuses: [APPROVED] });
  assert.equal(r.outcome, 'green');
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.pending, []);
});

test('green needs every required check, not just one passing run', () => {
  const r = classify({ checkRuns: [run('checks', 'success')], statuses: [] });
  assert.equal(r.outcome, 'pending');
  assert.deepEqual(r.pending, ['pr-gates']);
});

test('a failed commit status is red with kind status', () => {
  const r = classify({
    checkRuns: GREEN_RUNS,
    statuses: [{ context: 'deploy/preview', state: 'failure', description: 'no', target_url: '' }],
  });
  assert.equal(r.outcome, 'red');
  assert.equal(r.failed[0].kind, 'status');
});

test('one failed check is red at once, while the others still run', () => {
  const r = classify({
    checkRuns: [run('checks', 'failure'), run('pr-gates', null)],
    statuses: [],
  });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(
    r.failed.map((f) => [f.name, f.kind, f.url]),
    [['checks', 'check', 'https://ci/checks/1']],
  );
  assert.deepEqual(r.pending, ['checks', 'pr-gates']);
});

test('timed_out, startup_failure and action_required are red too', () => {
  for (const conclusion of ['timed_out', 'startup_failure', 'action_required']) {
    const r = classify({ checkRuns: [...GREEN_RUNS, run('extra', conclusion, 9)], statuses: [APPROVED] });
    assert.equal(r.outcome, 'red', conclusion);
  }
});

test('a check outside the required list that fails is red', () => {
  const r = classify({ checkRuns: [...GREEN_RUNS, run('CodeQL', 'failure', 7)], statuses: [APPROVED] });
  assert.equal(r.outcome, 'red');
  assert.equal(r.failed[0].name, 'CodeQL');
});

test('a re-run that passed replaces the earlier failed run of the same name', () => {
  const r = classify({
    checkRuns: [...GREEN_RUNS.filter((c) => c.name !== 'checks'), run('checks', 'failure', 1), run('checks', 'success', 2)],
    statuses: [APPROVED],
  });
  assert.equal(r.outcome, 'green');
});

test('a re-run that failed replaces the earlier passed run of the same name', () => {
  const r = classify({
    checkRuns: [...GREEN_RUNS.filter((c) => c.name !== 'checks'), run('checks', 'success', 1), run('checks', 'failure', 2)],
    statuses: [APPROVED],
  });
  assert.equal(r.outcome, 'red');
});

test('a cancelled newest run is red: a job over its time limit ends cancelled', () => {
  const r = classify({
    checkRuns: [...GREEN_RUNS.filter((c) => c.name !== 'checks'), run('checks', 'cancelled', 3)],
    statuses: [APPROVED],
  });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(
    r.failed.map((f) => [f.name, f.description]),
    [['checks', 'cancelled']],
  );
});

test('a cancelled run under a newer passed run of the same name does not count', () => {
  const r = classify({
    checkRuns: [...GREEN_RUNS.filter((c) => c.name !== 'checks'), run('checks', 'cancelled', 1), run('checks', 'success', 2)],
    statuses: [APPROVED],
  });
  assert.equal(r.outcome, 'green');
});

const at = (iso, r) => ({ ...r, started_at: iso });
const EDIT = Date.parse('2026-12-10T10:00:00Z');

test('since: a failure from before the PR edit waits for the re-run instead of ending red', () => {
  const checkRuns = [run('checks', 'success', 1), at('2026-12-10T09:58:00Z', run('pr-gates', 'failure', 2))];
  const r = classify({ checkRuns, statuses: [], since: EDIT });
  assert.equal(r.outcome, 'pending');
  assert.deepEqual(r.pending, ['pr-gates']);
  assert.equal(classify({ checkRuns, statuses: [] }).outcome, 'red');
});

test('since: an older pass under the old failure does not turn it green', () => {
  const checkRuns = [
    run('checks', 'success', 1),
    at('2026-12-10T09:50:00Z', run('pr-gates', 'success', 2)),
    at('2026-12-10T09:58:00Z', run('pr-gates', 'failure', 3)),
  ];
  assert.equal(classify({ checkRuns, statuses: [], since: EDIT }).outcome, 'pending');
});

test('since: a failure of another check stays red, whenever it started', () => {
  // `checks` was still running when `pr-gates` went red, and fails after the body edit.
  const checkRuns = [
    at('2026-12-10T09:55:00Z', run('checks', 'failure', 1)),
    at('2026-12-10T09:58:00Z', run('pr-gates', 'failure', 2)),
  ];
  const r = classify({ checkRuns, statuses: [], since: EDIT });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(r.failed.map((f) => f.name), ['checks']);
});

test('since: the re-run after the edit decides, red or green', () => {
  const base = [run('checks', 'success', 1), at('2026-12-10T09:58:00Z', run('pr-gates', 'failure', 2))];
  const failed = classify({ checkRuns: [...base, at('2026-12-10T10:00:20Z', run('pr-gates', 'failure', 3))], statuses: [], since: EDIT });
  assert.equal(failed.outcome, 'red');
  const passed = classify({ checkRuns: [...base, at('2026-12-10T10:00:20Z', run('pr-gates', 'success', 3))], statuses: [], since: EDIT });
  assert.equal(passed.outcome, 'green');
});

test('skipped and neutral count as passed', () => {
  const runs = GREEN_RUNS.map((c) =>
    c.name === 'pr-gates' ? run('pr-gates', 'skipped') : c.name === 'checks' ? run('checks', 'neutral') : c,
  );
  assert.equal(classify({ checkRuns: runs, statuses: [APPROVED] }).outcome, 'green');
});

test('a commit status in error is red', () => {
  const r = classify({
    checkRuns: GREEN_RUNS,
    statuses: [APPROVED, { context: 'deploy/preview', state: 'error', description: 'boom', target_url: '' }],
  });
  assert.equal(r.outcome, 'red');
  assert.equal(r.failed[0].name, 'deploy/preview');
});

// A fake GitHub and a fake clock for waitFor. `polls` is one entry per poll:
// { pull, checkRuns, statuses } or { error }.
function harness(polls, { head = SHA } = {}) {
  let clock = 0;
  let i = 0;
  const current = () => polls[Math.min(i, polls.length - 1)];
  const sleeps = [];
  const trunkReads = [];
  const api = {
    pull() {
      const p = current();
      if (p.error) throw new Error(p.error);
      return p.pull ?? { state: 'open', merged: false, headSha: head, baseRef: 'master' };
    },
    checkRuns() {
      return current().checkRuns ?? [];
    },
    statuses() {
      return current().statuses ?? [];
    },
    trunkRuns(branch) {
      trunkReads.push(branch);
      const p = current();
      if (p.trunkError) throw new Error(p.trunkError);
      return p.trunkRuns ?? [];
    },
  };
  return {
    api,
    trunkReads,
    sleeps,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      i += 1;
    },
  };
}

const OPTS = { intervalMs: 30_000, timeoutMs: 30 * 60_000, movedGraceMs: 3 * 60_000 };

test('waitFor returns red on the first poll that shows a failure', async () => {
  const h = harness([{ checkRuns: [run('checks', 'failure')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'red');
  assert.equal(r.pr, 7);
  assert.equal(r.sha, SHA);
  assert.deepEqual(h.sleeps, []);
});

test('waitFor polls through pending until green', async () => {
  const h = harness([
    { checkRuns: [] },
    { checkRuns: [run('checks', 'success')] },
    { checkRuns: GREEN_RUNS, statuses: [APPROVED] },
  ]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'green');
  assert.deepEqual(h.sleeps, [30_000, 30_000]);
});

test('waitFor gives up with timeout and names what is still pending', async () => {
  const h = harness([{ checkRuns: [run('checks', 'success')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'timeout');
  assert.deepEqual(r.pending, ['pr-gates']);
  assert.equal(h.sleeps.length, 60);
});

test('waitFor does not judge the old head while GitHub has not caught up with the push', async () => {
  const old = 'b'.repeat(40);
  const h = harness([
    { pull: { state: 'open', merged: false, headSha: old }, checkRuns: [run('checks', 'failure')] },
    { checkRuns: GREEN_RUNS, statuses: [APPROVED] },
  ]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'green');
});

test('waitFor reports moved when the PR head stays on another sha', async () => {
  const other = 'c'.repeat(40);
  const h = harness([{ pull: { state: 'open', merged: false, headSha: other } }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'moved');
  assert.equal(r.sha, other);
  assert.equal(h.sleeps.length, 6);
});

test('waitFor stops on a closed or merged PR and tells them apart', async () => {
  for (const [merged, outcome] of [[false, 'closed'], [true, 'merged']]) {
    const h = harness([{ pull: { state: 'closed', merged, headSha: SHA } }]);
    const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
    assert.equal(r.outcome, outcome);
  }
});

test('waitFor rides out a transient API error', async () => {
  const h = harness([{ error: 'HTTP 502' }, { checkRuns: GREEN_RUNS, statuses: [APPROVED] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'green');
});

test('waitFor stops with error after five API failures in a row', async () => {
  const h = harness([{ error: 'HTTP 401: Bad credentials' }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'error');
  assert.match(r.description, /Bad credentials/);
  assert.equal(h.sleeps.length, 4);
});

// A push run of ci.yml on the trunk, newest first, as the API lists them.
function trunkRun(id, status, conclusion = null) {
  return { id, status, conclusion, html_url: `https://ci/trunk/${id}` };
}

test('trunkOf: the newest run decides, red or green', () => {
  assert.deepEqual(trunkOf([trunkRun(2, 'completed', 'failure'), trunkRun(1, 'completed', 'success')]), {
    state: 'red',
    url: 'https://ci/trunk/2',
  });
  assert.deepEqual(trunkOf([trunkRun(2, 'completed', 'success'), trunkRun(1, 'completed', 'failure')]), {
    state: 'green',
    url: 'https://ci/trunk/2',
  });
  assert.equal(trunkOf([trunkRun(2, 'completed', 'timed_out')]).state, 'red');
});

test('trunkOf: a cancelled run is skipped, the next merge cancelled it', () => {
  const runs = [trunkRun(3, 'completed', 'cancelled'), trunkRun(2, 'completed', 'failure'), trunkRun(1, 'completed', 'success')];
  assert.deepEqual(trunkOf(runs), { state: 'red', url: 'https://ci/trunk/2' });
});

test('trunkOf: a run still going is pending, and no run at all is unknown', () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'pending']) {
    assert.deepEqual(trunkOf([trunkRun(2, status), trunkRun(1, 'completed', 'failure')]), { state: 'pending', url: 'https://ci/trunk/2' }, status);
  }
  assert.deepEqual(trunkOf([]), { state: 'unknown' });
  assert.deepEqual(trunkOf([trunkRun(1, 'completed', 'cancelled')]), { state: 'unknown' });
});

test('waitFor: a red check on a red trunk says so, with the trunk run', async () => {
  const h = harness([{ checkRuns: [run('checks', 'failure')], trunkRuns: [trunkRun(9, 'completed', 'failure')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(r.trunk, { state: 'red', url: 'https://ci/trunk/9' });
  assert.deepEqual(h.trunkReads, ['master']);
});

test('waitFor: a red check on a green trunk is the PR\'s own', async () => {
  const h = harness([{ checkRuns: [run('checks', 'failure')], trunkRuns: [trunkRun(9, 'completed', 'success')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.trunk.state, 'green');
});

test('waitFor: a red pr-gates alone does not read the trunk, it never runs the code', async () => {
  const h = harness([{ checkRuns: [run('checks', 'success'), run('pr-gates', 'failure', 2)], trunkRuns: [trunkRun(9, 'completed', 'failure')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'red');
  assert.equal(r.trunk, undefined);
  assert.deepEqual(h.trunkReads, []);
  // Nor does a failed commit status: it is not a run of the code either.
  const s = harness([{ checkRuns: GREEN_RUNS, statuses: [{ context: 'deploy/preview', state: 'failure' }] }]);
  assert.equal((await waitFor({ pr: 7, sha: SHA, ...s, ...OPTS })).trunk, undefined);
});

test('waitFor: waits for a trunk run that is still going, then reports it', async () => {
  const red = { checkRuns: [run('checks', 'failure')] };
  const h = harness([
    { ...red, trunkRuns: [trunkRun(9, 'in_progress'), trunkRun(8, 'completed', 'success')] },
    { ...red, trunkRuns: [trunkRun(9, 'in_progress'), trunkRun(8, 'completed', 'success')] },
    { ...red, trunkRuns: [trunkRun(9, 'completed', 'failure'), trunkRun(8, 'completed', 'success')] },
  ]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.deepEqual(r.trunk, { state: 'red', url: 'https://ci/trunk/9' });
  assert.deepEqual(h.sleeps, [30_000, 30_000]);
});

test('waitFor: a trunk run that outlives the wait is reported as pending', async () => {
  const h = harness([{ checkRuns: [run('checks', 'failure')], trunkRuns: [trunkRun(9, 'in_progress')] }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(r.trunk, { state: 'pending', url: 'https://ci/trunk/9' });
  assert.equal(h.sleeps.length, 60);
});

test('waitFor: a trunk that cannot be read is unknown, and the red still stands', async () => {
  const h = harness([{ checkRuns: [run('checks', 'failure')], trunkError: 'HTTP 404' }]);
  const r = await waitFor({ pr: 7, sha: SHA, ...h, ...OPTS });
  assert.equal(r.outcome, 'red');
  assert.deepEqual(r.trunk, { state: 'unknown', description: 'HTTP 404' });
});

test('the CLI refuses to run without --pr', () => {
  const script = fileURLToPath(new URL('./wait.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: wait\.mjs --pr <number>/);
});

test('the CLI refuses a --since that is not a time', () => {
  const script = fileURLToPath(new URL('./wait.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, '--pr', '7', '--since', 'yesterday'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--since <ISO time>/);
});

// REQUIRED names the jobs as GitHub reports them: the job ids of ci.yml and pr-gates.yml.
// A renamed job would make every wait end in `timeout`.
test('every REQUIRED check is a job id in the workflows', () => {
  const ids = [];
  for (const file of ['ci.yml', 'pr-gates.yml']) {
    const url = [new URL(`../../workflows/${file}`, import.meta.url), new URL(`../../../.github/workflows/${file}`, import.meta.url)].find(
      (u) => existsSync(u),
    );
    assert.ok(url, `${file} not found next to the script module`);
    const text = readFileSync(url, 'utf8');
    const jobs = text.slice(text.search(/^jobs:$/m));
    ids.push(...[...jobs.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1]));
  }
  for (const name of REQUIRED) assert.ok(ids.includes(name), `${name} is not a job id (${ids.join(', ')})`);
});
