// After a merge (`.github/workflows/feature-merge.yml`): every issue the PR body closes gets
// its line ticked in its umbrella's checklist, `- [ ] #<n> …` → `- [x] #<n> …`. The umbrella
// is the issue the sub-issue's body names with `Refs #<umbrella>` and whose checklist has the
// line (an earlier unrelated `Refs` is passed over). A PR merged into a branch other than the
// default one also gets those issues closed here: GitHub honors `Closes #N` only on a
// default-branch merge.
//
// Several merges in a row run in parallel, and each one writes the whole umbrella body: the
// last writer would erase the others' ticks. So every write is read back after a pause and
// redone until the tick holds. One issue that fails is reported and the others still run.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { withoutCode } from '../pr-hygiene/hygiene.mjs';

// The keywords pr-hygiene accepts; `\b` keeps "hotfix #12" and "unresolved #7" out.
const CLOSES_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) +#(\d+)(?!\d)/gi;
const REFS_RE = /\brefs? +#(\d+)(?!\d)/gi;

const prose = (text) => withoutCode(String(text ?? '').replace(/<!--[\s\S]*?-->/g, ''));
const numbers = (re, text) => [...new Set([...prose(text).matchAll(re)].map((m) => Number(m[1])))];

export const closingNumbers = (body) => numbers(CLOSES_RE, body);
export const refNumbers = (body) => numbers(REFS_RE, body);

const line = (n, box) => new RegExp(`^([ \\t]*[-*][ \\t]+)\\[${box}\\]([ \\t]+#${n})(?!\\d)`, 'm');

export const isTicked = (body, n) => line(n, '[xX]').test(body);

// The body with the line of #n ticked, or null when it has no unticked line for #n.
export function tick(body, n) {
  const re = line(n, ' ');
  return re.test(body) ? body.replace(re, '$1[x]$2') : null;
}

// Ticks #n in `umbrella`, reads it back after a pause, and ticks again while another run's
// write has erased it. 'ticked', 'already' (ticked before this run) or 'absent' (no line).
export async function tickInUmbrella({ github, sleep, umbrella, n, attempts = 5, pauseMs = 10_000 }) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const body = github.issue(umbrella).body ?? '';
    if (isTicked(body, n)) return attempt === 1 ? 'already' : 'ticked';
    const next = tick(body, n);
    if (next === null) return 'absent';
    github.editBody(umbrella, next);
    await sleep(pauseMs);
  }
  // The last write has had its pause too: it may have held.
  if (isTicked(github.issue(umbrella).body ?? '', n)) return 'ticked';
  throw new Error(`the tick of #${n} in umbrella #${umbrella} did not hold after ${attempts} writes`);
}

export async function run({ github, sleep, log, prNumber, prBody, baseRef, defaultBranch }) {
  const closes = closingNumbers(prBody);
  if (closes.length === 0) {
    log('No closing keyword in the PR body: nothing to close or tick.');
    return 0;
  }
  let failures = 0;
  for (const n of closes) {
    try {
      const issue = github.issue(n);
      if (baseRef !== defaultBranch) {
        if (issue.state === 'OPEN') {
          github.close(n, `Closed by #${prNumber}, merged into \`${baseRef}\`.`);
          log(`Closed #${n} (merged into ${baseRef}, not ${defaultBranch}).`);
        } else {
          log(`#${n} is already closed.`);
        }
      }
      const umbrellas = refNumbers(issue.body).filter((u) => u !== n);
      if (umbrellas.length === 0) {
        log(`#${n} names no umbrella (no 'Refs #N' in its body): nothing to tick.`);
        continue;
      }
      let found = false;
      for (const umbrella of umbrellas) {
        const outcome = await tickInUmbrella({ github, sleep, umbrella, n });
        if (outcome === 'absent') continue;
        found = true;
        log(outcome === 'already' ? `#${n} was already ticked in umbrella #${umbrella}.` : `Ticked #${n} in umbrella #${umbrella}.`);
        break;
      }
      if (!found) log(`No '- [ ] #${n}' line in #${umbrellas.join(', #')}: nothing to tick.`);
    } catch (error) {
      failures += 1;
      log(`::error::#${n}: ${error.message}`);
    }
  }
  return failures ? 1 : 0;
}

function gh(args, input) {
  const res = spawnSync('gh', args, { encoding: 'utf8', input });
  if (res.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${res.stderr.trim()}`);
  return res.stdout;
}

const github = {
  issue: (n) => JSON.parse(gh(['issue', 'view', String(n), '--json', 'state,body'])),
  close: (n, comment) => gh(['issue', 'close', String(n), '--comment', comment]),
  editBody: (n, body) => gh(['issue', 'edit', String(n), '--body-file', '-'], body),
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  process.exitCode = await run({
    github,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (message) => console.log(message),
    prNumber: env.PR_NUMBER,
    prBody: env.PR_BODY,
    baseRef: env.BASE_REF,
    defaultBranch: env.DEFAULT_BRANCH,
  });
}
