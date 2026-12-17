import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { attributionLine, check, commitMessage } from './hygiene.mjs';

const TITLE = 'feat(feed): add pagination';

// The PR template: the installed `.github/pull_request_template.md` at the repository root
// when this module runs inside an adopting project (found by walking up to the first
// `.git` or `package.json`), else the playbook's own copy two levels up.
function readPrTemplate() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, '.git')) || existsSync(join(dir, 'package.json'))) {
      const installed = join(dir, '.github', 'pull_request_template.md');
      if (existsSync(installed)) return readFileSync(installed, 'utf8');
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return readFileSync(new URL('../../pull_request_template.md', import.meta.url), 'utf8');
}

function body(overrides = {}) {
  const sections = {
    link: 'Closes #12',
    'What changed': '* paginates the feed',
    'Decided without asking': 'nothing',
    'How to test by hand': '1. Open the feed\n2. Scroll to the bottom',
    Evidence: 'gate: 214 passed',
    'Tests changed': 'none',
    Docs: '* README.md — documents the page size',
    'Risk nearby': 'none',
    ...overrides,
  };
  const parts = [];
  if (sections.link !== null) parts.push(sections.link);
  for (const heading of [
    'What changed',
    'Decided without asking',
    'How to test by hand',
    'Evidence',
    'Tests changed',
    'Docs',
    'Risk nearby',
  ]) {
    if (sections[heading] === null) continue;
    parts.push(`## ${heading}\n\n${sections[heading]}`);
  }
  return parts.join('\n\n') + '\n';
}

test('a complete PR passes', () => {
  const r = check({ title: TITLE, body: body() });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});

test('conventional title required', () => {
  assert.equal(check({ title: 'feat(x): y', body: body() }).ok, true);
  assert.equal(check({ title: 'fix: y', body: body() }).ok, true);
  assert.equal(check({ title: 'feat!: y', body: body() }).ok, true);
  for (const bad of ['Update stuff', 'feat: ', 'Feat: y', 'feature: y', '']) {
    const r = check({ title: bad, body: body() });
    assert.equal(r.ok, false, bad);
    assert.match(r.problems.join('\n'), /title/i);
  }
});

test('Closes, Refs and No issue each satisfy the issue link', () => {
  for (const link of ['Closes #12', 'Fixes #3', 'Refs #7', 'No issue']) {
    assert.equal(check({ title: TITLE, body: body({ link }) }).ok, true, link);
  }
});

test('no issue link fails', () => {
  const r = check({ title: TITLE, body: body({ link: null }) });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /issue/i);
});

test('two different kinds of issue link fail', () => {
  const r = check({ title: TITLE, body: body({ link: 'Closes #1\nRefs #2' }) });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /exactly one/i);
});

test('an issue link inside code is not a link', () => {
  const log = '```\nabc123 fix: the feed (resolves #9)\n```';
  assert.equal(check({ title: TITLE, body: body({ Evidence: `gate: 214 passed\n\n${log}` }) }).ok, true);
  assert.equal(check({ title: TITLE, body: body({ Evidence: 'the old commit says `Refs #3`' }) }).ok, true);
  const onlyInCode = check({ title: TITLE, body: body({ link: '`Closes #12`' }) });
  assert.equal(onlyInCode.ok, false);
  assert.match(onlyInCode.problems.join('\n'), /must link its issue/);
});

test('an unclosed fence hides the rest of the body from the link check', () => {
  const r = check({ title: TITLE, body: body({ link: '~~~\nCloses #12' }) });
  assert.match(r.problems.join('\n'), /must link its issue/);
});

test('heading case does not matter', () => {
  const text = body().replace('## What changed', '## What Changed').replace('## Tests changed', '## TESTS CHANGED');
  assert.equal(check({ title: TITLE, body: text }).ok, true);
});

test('several Closes lines are one kind', () => {
  const r = check({ title: TITLE, body: body({ link: 'Closes #1\nCloses #2' }) });
  assert.equal(r.ok, true);
});

test('hint comments from the template do not count as an issue link', () => {
  const r = check({
    title: TITLE,
    body: body({ link: '<!-- Closes #<n>, Refs #<n> or No issue -->' }),
  });
  assert.equal(r.ok, false);
});

test('every required heading must be present', () => {
  for (const heading of [
    'What changed',
    'Decided without asking',
    'How to test by hand',
    'Evidence',
    'Tests changed',
    'Docs',
    'Risk nearby',
  ]) {
    const r = check({ title: TITLE, body: body({ [heading]: null }) });
    assert.equal(r.ok, false, heading);
    assert.match(r.problems.join('\n'), new RegExp(heading), heading);
  }
});

test('a heading followed directly by the next heading is a problem', () => {
  for (const heading of ['Decided without asking', 'How to test by hand', 'Evidence', 'Tests changed', 'Docs']) {
    const r = check({ title: TITLE, body: body({ [heading]: '' }) });
    assert.equal(r.ok, false, heading);
    assert.match(r.problems.join('\n'), /empty/i, heading);
  }
});

test('a section holding only the template hint comment is empty', () => {
  const r = check({
    title: TITLE,
    body: body({ Evidence: '<!-- the gate output, tests added, screenshots -->' }),
  });
  assert.equal(r.ok, false);
});

test('What changed and Risk nearby may be empty', () => {
  const r = check({ title: TITLE, body: body({ 'What changed': '', 'Risk nearby': '' }) });
  assert.equal(r.ok, true);
});

test('Docs must be bullets or "Docs: none — <reason>"', () => {
  assert.equal(check({ title: TITLE, body: body({ Docs: '* a.md — b' }) }).ok, true);
  assert.equal(check({ title: TITLE, body: body({ Docs: '- a.md — b' }) }).ok, true);
  assert.equal(check({ title: TITLE, body: body({ Docs: 'Docs: none — internal refactor' }) }).ok, true);
  for (const bad of ['updated the readme', 'Docs: none —', 'Docs: none', '+ a.md — b']) {
    const r = check({ title: TITLE, body: body({ Docs: bad }) });
    assert.equal(r.ok, false, bad);
    assert.match(r.problems.join('\n'), /Docs/, bad);
  }
});

test('headings inside fenced code blocks are not headings', () => {
  const r = check({
    title: TITLE,
    body: body({ Evidence: '```\n## Docs\n```' }),
  });
  assert.equal(r.ok, true);
});

test('a Dependabot PR is exempt from everything but the title', () => {
  const author = 'dependabot[bot]';
  const dependabot = 'Bumps [left-pad](https://example.invalid) from 1.0.0 to 1.0.1.\n';
  assert.equal(check({ title: 'chore(deps): bump left-pad from 1.0.0 to 1.0.1', body: dependabot, author }).ok, true);
  const r = check({ title: 'Bump left-pad', body: dependabot, author });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /title/i);
});

test('a non-Dependabot body does not earn the exemption', () => {
  const r = check({ title: 'chore(deps): bump left-pad from 1 to 2', body: 'bumped it\n', author: 'dependabot[bot]' });
  assert.equal(r.ok, false);
});

test('a Dependabot-shaped PR from any other author is not exempt', () => {
  const dependabot = 'Bumps [left-pad](https://example.invalid) from 1.0.0 to 1.0.1.\n';
  const title = 'chore(deps): bump left-pad from 1.0.0 to 1.0.1';
  assert.equal(check({ title, body: dependabot, author: 'agent-bot' }).ok, false);
  assert.equal(check({ title, body: dependabot }).ok, false);
});

test('a lone list marker is not content', () => {
  for (const marker of ['1.', '-', '* ', '1.\n2.']) {
    const r = check({ title: TITLE, body: body({ 'How to test by hand': marker }) });
    assert.equal(r.ok, false, JSON.stringify(marker));
    assert.match(r.problems.join('\n'), /empty/i);
  }
});

test('"no issue" inside prose is not an issue link', () => {
  const r = check({
    title: TITLE,
    body: body({ link: 'Closes #1', 'Risk nearby': 'There is no issue with caching here.' }),
  });
  assert.equal(r.ok, true);
});

test('"No issue" on its own line is the issue link', () => {
  assert.equal(check({ title: TITLE, body: body({ link: 'No issue.' }) }).ok, true);
});

test('the unedited PR template fails', () => {
  assert.equal(check({ title: TITLE, body: readPrTemplate() }).ok, false);
});

test('tolerates a null body and CRLF line endings', () => {
  assert.equal(check({ title: TITLE, body: null }).ok, false);
  assert.equal(check({ title: TITLE, body: body().replace(/\n/g, '\r\n') }).ok, true);
});

const cli = fileURLToPath(new URL('./hygiene.mjs', import.meta.url));

function runCli(title, text) {
  const dir = mkdtempSync(join(tmpdir(), 'hygiene-'));
  writeFileSync(join(dir, 'title.txt'), title);
  writeFileSync(join(dir, 'body.md'), text);
  return spawnSync(
    process.execPath,
    [cli, '--title-file', join(dir, 'title.txt'), '--body-file', join(dir, 'body.md')],
    { encoding: 'utf8' },
  );
}

test('CLI exits 0 for a complete PR', () => {
  assert.equal(runCli(TITLE, body()).status, 0);
});

test('CLI exits 1 and lists problems', () => {
  const res = runCli('Update stuff', body({ link: null }));
  assert.equal(res.status, 1);
  assert.match(res.stderr, /title/i);
  assert.match(res.stderr, /issue/i);
});

test('CLI exits 1 on missing arguments', () => {
  assert.equal(spawnSync(process.execPath, [cli], { encoding: 'utf8' }).status, 1);
});

// AI attribution: the lines a harness adds on its own. Each is refused on its own line, and
// each passes when the PR only quotes it as code.
const SIGNED = [
  'Co-Authored-By: Claude <noreply@anthropic.com>',
  'co-authored-by: Claude Sonnet 5.5 <noreply@anthropic.com>',
  'Co-authored-by: Copilot <copilot@github.com>',
  'Co-authored-by: Cursor <cursoragent@cursor.com>',
  'Co-authored-by: Devin AI <devin-ai-integration[bot]@users.noreply.github.com>',
  'Claude-Session: 01abc',
  '\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)',
  'Generated with [Claude Code](https://claude.com/claude-code)',
  'Generated by Claude Code',
  'https://claude.ai/code/session_01abc',
  'Requested-by: someone',
  'Requested by: someone',
];

for (const line of SIGNED) {
  test(`refuses an attribution line in the body: ${line}`, () => {
    const res = check({ title: TITLE, body: `${body()}\n\n${line}\n` });
    assert.equal(res.ok, false);
    assert.equal(res.problems.length, 1);
    assert.match(res.problems[0], /attribution/);
  });
}

test('refuses an attribution mark in the title', () => {
  const res = check({ title: `${TITLE} \u{1F916}`, body: body() });
  assert.equal(res.ok, false);
  assert.match(res.problems.join('\n'), /attribution/);
});

test('a quoted attribution line and prose about a model pass', () => {
  const quoted = body({
    'What changed':
      '* the hook refuses `Co-Authored-By: Claude <noreply@anthropic.com>`\n' +
      '* the Claude API client retries on 529\n' +
      '* a human co-author is fine\n\n```\nClaude-Session: https://claude.ai/code/session_01abc\n```',
  });
  assert.equal(check({ title: TITLE, body: `${quoted}\n\nCo-Authored-By: Ann Lee <ann@example.com>\n` }).ok, true);
  assert.equal(attributionLine('feat(ai): generated by Claude models are cached'), null);
  assert.equal(attributionLine('regenerated with claude fixtures'), null);
  assert.equal(attributionLine('Co-authored-by: Devin Smith <devin@example.com>'), null);
});

test('an attribution line inside an HTML comment is refused, the template\'s own comments are not', () => {
  for (const hidden of ['<!-- Generated with Claude Code -->', '<!-- Co-Authored-By: Claude <noreply@anthropic.com> -->']) {
    const res = check({ title: TITLE, body: `${body()}\n\n${hidden}\n` });
    assert.equal(res.ok, false, hidden);
    assert.match(res.problems.join('\n'), /attribution/);
  }
  assert.equal(attributionLine(readPrTemplate().replace(/<!--|-->/g, '\n')), null);
});

test('a Dependabot PR is not checked for attribution', () => {
  const res = check({
    title: 'chore(deps): bump vitest from 3.0.0 to 3.1.0',
    body: 'Bumps vitest.\n\nCo-authored-by: Copilot <copilot@github.com>',
    author: 'dependabot[bot]',
  });
  assert.equal(res.ok, true);
});

test('commitMessage drops comment lines and the diff under the scissors', () => {
  const raw =
    'fix(feed): page size\n\nBody.\n# Please enter the commit message\n' +
    '# ------------------------ >8 ------------------------\n' +
    'diff --git a/x b/x\n+Co-Authored-By: Claude <noreply@anthropic.com>\n';
  assert.equal(commitMessage(raw), 'fix(feed): page size\n\nBody.\n');
  assert.equal(attributionLine(commitMessage(raw)), null);
});

function runCommitMsg(message) {
  const dir = mkdtempSync(join(tmpdir(), 'hygiene-'));
  writeFileSync(join(dir, 'COMMIT_EDITMSG'), message);
  return spawnSync(process.execPath, [cli, '--commit-msg-file', join(dir, 'COMMIT_EDITMSG')], { encoding: 'utf8' });
}

test('CLI --commit-msg-file passes a plain message and refuses a signed one', () => {
  assert.equal(runCommitMsg('fix(feed): page size\n\nWhy it was wrong.\n').status, 0);
  const res = runCommitMsg('fix(feed): page size\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /attribution/);
  assert.match(res.stderr, /Co-Authored-By: Claude/);
});

// The hook itself, in a throwaway repository laid out as an adopted project.
test('the commit-msg hook refuses a signed commit and lets a plain one through', () => {
  const hook = [
    new URL('../../githooks/commit-msg', import.meta.url),
    new URL('../../../.githooks/commit-msg', import.meta.url),
  ]
    .map((url) => fileURLToPath(url))
    .find((path) => existsSync(path));
  assert.ok(hook, 'commit-msg hook not found');
  const repo = mkdtempSync(join(tmpdir(), 'hygiene-hook-'));
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });
  git('init', '-q');
  mkdirSync(join(repo, '.githooks'));
  mkdirSync(join(repo, '.agents', 'scripts', 'pr-hygiene'), { recursive: true });
  copyFileSync(hook, join(repo, '.githooks', 'commit-msg'));
  chmodSync(join(repo, '.githooks', 'commit-msg'), 0o755);
  copyFileSync(cli, join(repo, '.agents', 'scripts', 'pr-hygiene', 'hygiene.mjs'));
  git('config', 'core.hooksPath', '.githooks');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git('add', 'a.txt');

  const signed = git('commit', '-q', '-m', 'feat: a', '-m', 'Co-Authored-By: Claude <noreply@anthropic.com>');
  assert.notEqual(signed.status, 0);
  assert.match(signed.stderr, /attribution/);
  assert.equal(git('rev-parse', '--verify', '-q', 'HEAD').status, 1, 'nothing was committed');

  const plain = git('commit', '-q', '-m', 'feat: a', '-m', 'Co-Authored-By: Ann Lee <ann@example.com>');
  assert.equal(plain.status, 0, plain.stderr);
});
