import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closingNumbers, isTicked, refNumbers, run, tick, tickInUmbrella } from './tick.mjs';

test('closing keywords count as whole words, outside code and comments', () => {
  assert.deepEqual(closingNumbers('Closes #12\nfixes #3, resolved #4 and Fix #3'), [12, 3, 4]);
  assert.deepEqual(closingNumbers('a hotfix #12, prefixes #5, unresolved #7'), []);
  assert.deepEqual(closingNumbers('```\nCloses #9\n```\nthe log says `fixes #8`\n<!-- Closes #7 -->'), []);
  assert.deepEqual(closingNumbers('Closes #123'), [123]);
});

test('every Refs in the sub-issue is an umbrella candidate, in order', () => {
  assert.deepEqual(refNumbers('Like Refs #3 before.\n\nRefs #41'), [3, 41]);
  assert.deepEqual(refNumbers('prefs #3'), []);
});

test('tick changes the line of that issue only, not one with a longer number', () => {
  const body = '- [ ] #301 — later\n- [ ] #30 — this one\n* [ ] #3 — star';
  assert.equal(tick(body, 30), '- [ ] #301 — later\n- [x] #30 — this one\n* [ ] #3 — star');
  assert.equal(tick(body, 3), '- [ ] #301 — later\n- [ ] #30 — this one\n* [x] #3 — star');
  assert.equal(tick(body, 7), null);
  assert.equal(tick('see #30 in prose', 30), null);
  assert.equal(isTicked('- [x] #30 — done', 30), true);
  assert.equal(isTicked('- [x] #301 — done', 30), false);
  assert.equal(isTicked('- [X] #30 — done', 30), true);
  assert.equal(isTicked('* [X] #30 — done', 30), true);
});

// Issues in memory. `race` erases the next tick written to an umbrella once, the way a
// parallel run that read the body before this write would.
function fakeGithub(issues, { race = 0 } = {}) {
  const writes = [];
  const closed = [];
  let racesLeft = race;
  return {
    writes,
    closed,
    issue(n) {
      if (!issues[n]) throw new Error(`no issue #${n}`);
      return { ...issues[n] };
    },
    close(n, comment) {
      issues[n].state = 'CLOSED';
      closed.push([n, comment]);
    },
    editBody(n, body) {
      writes.push(n);
      const before = issues[n].body;
      issues[n].body = body;
      if (racesLeft > 0) {
        racesLeft -= 1;
        issues[n].body = before.replace('- [ ] #99', '- [x] #99');
      }
    },
  };
}

const noSleep = async () => {};

test('a tick erased by a parallel run is written again until it holds', async () => {
  const issues = { 10: { state: 'OPEN', body: '- [ ] #11 — a\n- [ ] #99 — b' } };
  const github = fakeGithub(issues, { race: 2 });
  const sleeps = [];
  const outcome = await tickInUmbrella({ github, sleep: async (ms) => sleeps.push(ms), umbrella: 10, n: 11 });
  assert.equal(outcome, 'ticked');
  assert.equal(issues[10].body, '- [x] #11 — a\n- [x] #99 — b');
  assert.deepEqual(github.writes, [10, 10, 10]);
  assert.deepEqual(sleeps, [10_000, 10_000, 10_000]);
});

test('a tick that never holds is an error after the last attempt', async () => {
  const issues = { 10: { state: 'OPEN', body: '- [ ] #11 — a\n- [ ] #99 — b' } };
  const github = fakeGithub(issues, { race: 99 });
  await assert.rejects(tickInUmbrella({ github, sleep: noSleep, umbrella: 10, n: 11, attempts: 3 }), /did not hold after 3 writes/);
});

test('a tick that holds on the last attempt is ticked, not an error', async () => {
  const issues = { 10: { state: 'OPEN', body: '- [ ] #11 — a\n- [ ] #99 — b' } };
  const github = fakeGithub(issues, { race: 2 });
  const outcome = await tickInUmbrella({ github, sleep: noSleep, umbrella: 10, n: 11, attempts: 3 });
  assert.equal(outcome, 'ticked');
  assert.deepEqual(github.writes, [10, 10, 10]);
});

function runWith(issues, body, extra = {}) {
  const github = fakeGithub(issues);
  const lines = [];
  return run({
    github,
    sleep: noSleep,
    log: (m) => lines.push(m),
    prNumber: 50,
    prBody: body,
    baseRef: 'main',
    defaultBranch: 'main',
    ...extra,
  }).then((code) => ({ code, lines, github }));
}

test('the umbrella is the referenced issue that has the line, not the first Refs', async () => {
  const issues = {
    3: { state: 'OPEN', body: 'an old discussion' },
    41: { state: 'OPEN', body: '- [ ] #12 — the phase' },
    12: { state: 'CLOSED', body: 'See Refs #3 for history.\n\nRefs #41' },
  };
  const { code, lines } = await runWith(issues, 'Closes #12');
  assert.equal(code, 0);
  assert.equal(issues[41].body, '- [x] #12 — the phase');
  assert.match(lines.join('\n'), /Ticked #12 in umbrella #41/);
});

test('one failing issue is reported, the others still get their ticks', async () => {
  const issues = {
    41: { state: 'OPEN', body: '- [ ] #12 — a\n- [ ] #13 — b' },
    12: { state: 'CLOSED', body: 'Refs #41' },
    13: { state: 'CLOSED', body: 'Refs #41' },
  };
  const { code, lines } = await runWith(issues, 'Closes #404\nCloses #12\nCloses #13');
  assert.equal(code, 1);
  assert.equal(issues[41].body, '- [x] #12 — a\n- [x] #13 — b');
  assert.match(lines.join('\n'), /::error::#404: no issue #404/);
});

test('a merge into another branch closes the open issues it names', async () => {
  const issues = { 41: { state: 'OPEN', body: '- [ ] #12 — a' }, 12: { state: 'OPEN', body: 'Refs #41' } };
  const { code, github } = await runWith(issues, 'Closes #12', { baseRef: 'release-1' });
  assert.equal(code, 0);
  assert.deepEqual(github.closed, [[12, 'Closed by #50, merged into `release-1`.']]);
  assert.equal(issues[41].body, '- [x] #12 — a');
});

test('a merge into the default branch leaves closing to GitHub', async () => {
  const issues = { 41: { state: 'OPEN', body: '- [ ] #12 — a' }, 12: { state: 'OPEN', body: 'Refs #41' } };
  const { code, github } = await runWith(issues, 'Closes #12');
  assert.equal(code, 0);
  assert.deepEqual(github.closed, []);
  assert.equal(issues[12].state, 'OPEN');
  assert.equal(issues[41].body, '- [x] #12 — a');
});

test('an issue is never its own umbrella', async () => {
  const issues = {
    41: { state: 'OPEN', body: '- [ ] #12 — a' },
    12: { state: 'CLOSED', body: '- [ ] #12 — a (copied from the umbrella)\n\nRefs #12\nRefs #41' },
    13: { state: 'CLOSED', body: 'Refs #13' },
  };
  const { code, lines } = await runWith(issues, 'Closes #12\nCloses #13');
  assert.equal(code, 0);
  assert.equal(issues[12].body, '- [ ] #12 — a (copied from the umbrella)\n\nRefs #12\nRefs #41');
  assert.equal(issues[41].body, '- [x] #12 — a');
  assert.match(lines.join('\n'), /#13 names no umbrella/);
});

test('nothing to do: no keyword, no umbrella, no line, already ticked', async () => {
  const issues = {
    41: { state: 'OPEN', body: '- [x] #12 — a' },
    12: { state: 'CLOSED', body: 'Refs #41' },
    14: { state: 'CLOSED', body: 'no reference' },
    15: { state: 'CLOSED', body: 'Refs #41' },
  };
  assert.equal((await runWith(issues, 'Refs #12')).code, 0);
  const { code, lines, github } = await runWith(issues, 'Closes #12\nCloses #14\nCloses #15');
  assert.equal(code, 0);
  assert.deepEqual(github.writes, []);
  assert.match(lines.join('\n'), /#12 was already ticked/);
  assert.match(lines.join('\n'), /#14 names no umbrella/);
  assert.match(lines.join('\n'), /No '- \[ \] #15' line in #41/);
});

// The workflow runs this script from the default branch; pin the call and its inputs.
const workflowFile = [
  new URL('../../workflows/feature-merge.yml', import.meta.url),
  new URL('../../../.github/workflows/feature-merge.yml', import.meta.url),
].find((url) => existsSync(url));

test('feature-merge.yml runs this script with the PR from the environment', () => {
  assert.ok(workflowFile, 'feature-merge.yml not found next to the script module');
  const text = readFileSync(workflowFile, 'utf8');
  assert.match(text, /run: node \.agents\/scripts\/feature-merge\/tick\.mjs/);
  for (const name of ['PR_NUMBER', 'PR_BODY', 'BASE_REF', 'DEFAULT_BRANCH']) assert.match(text, new RegExp(`${name}: \\$\\{\\{`));
});
