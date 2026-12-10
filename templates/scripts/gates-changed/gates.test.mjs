import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, isProtectedPath, loadConfig } from './gates.mjs';

const body = (text) => `## What changed\n\nx\n\n## Gates changed\n\n${text}\n\n## Docs\n\nDocs: none — x\n`;

// The gates every adopter has. This file is installed byte for byte, while protected.json is
// the project's: it may add entries, never take one away. So the installed file is read only
// to check that this minimum is still in it, and every assertion that a path is NOT protected
// runs against this baseline, where a project's own entries cannot turn it red.
const BASELINE = {
  prefixes: ['.github/workflows/', '.githooks/', '.agents/', '.claude/', 'docs/rules/'],
  files: new Set(['AGENTS.md', 'CLAUDE.md', '.gitleaks.toml', '.gitleaksignore']),
  patterns: [],
  json: { 'package.json': ['scripts'] },
};

function missingFromBaseline(config) {
  return [
    ...BASELINE.prefixes.filter((prefix) => !config.prefixes.includes(prefix)),
    ...[...BASELINE.files].filter((file) => !config.files.has(file)),
    ...Object.entries(BASELINE.json).flatMap(([file, keys]) =>
      keys.filter((key) => !config.json[file]?.includes(key)).map((key) => `${file} ${key}`),
    ),
  ];
}

function configFile(content) {
  const file = join(mkdtempSync(join(tmpdir(), 'gates-')), 'protected.json');
  writeFileSync(file, JSON.stringify(content));
  return loadConfig(pathToFileURL(file));
}

test('the installed protected.json still carries the gates every adopter has', () => {
  assert.deepEqual(missingFromBaseline(loadConfig()), []);
});

test("a project's own entries keep the baseline check green, a removed gate turns it red", () => {
  const prefixes = [...BASELINE.prefixes];
  const files = [...BASELINE.files];
  const json = BASELINE.json;
  assert.deepEqual(missingFromBaseline(configFile({ prefixes: [...prefixes, 'e2e/'], files: [...files, 'vitest.config.ts'], json })), []);
  assert.deepEqual(missingFromBaseline(configFile({ prefixes: prefixes.slice(1), files, json })), ['.github/workflows/']);
  assert.deepEqual(missingFromBaseline(configFile({ prefixes, files: ['AGENTS.md', 'vitest.config.ts'], json })), [
    'CLAUDE.md',
    '.gitleaks.toml',
    '.gitleaksignore',
  ]);
  assert.deepEqual(missingFromBaseline(configFile({ prefixes, files })), ['package.json scripts']);
});

test('protected paths', () => {
  for (const p of [
    '.github/workflows/ci.yml',
    '.githooks/pre-push',
    '.agents/scripts/pr-wait/wait.mjs',
    '.agents/scripts/gates-changed/protected.json',
    'AGENTS.md',
    'CLAUDE.md',
    '.claude/settings.json',
    '.claude/skills/ship',
    '.claude/rules/auth.md',
    'docs/rules/auth.md',
    '.gitleaks.toml',
  ]) {
    assert.equal(isProtectedPath(p), true, p);
  }
});

// The shipped patterns, read from the template: a project may change its own copy.
const shippedTemplate = JSON.parse(readFileSync(new URL('./protected.json', import.meta.url), 'utf8'));
const templateConfig = () =>
  configFile({ ...BASELINE, files: [...BASELINE.files], patterns: shippedTemplate.patterns ?? [] });

test('the shipped patterns catch test and lint configs wherever they sit', () => {
  const config = templateConfig();
  for (const p of [
    'vitest.config.ts',
    'vitest.config.mts',
    'packages/web/vitest.config.js',
    'vitest.workspace.ts',
    'playwright.config.ts',
    'jest.config.cjs',
    'eslint.config.js',
    '.eslintrc.json',
    '.eslintrc',
    '.eslintignore',
    '.oxlintrc.json',
    'knip.json',
    '.knip.jsonc',
    'knip.config.ts',
    '.prettierignore',
  ]) {
    assert.equal(isProtectedPath(p, config), true, p);
  }
  for (const p of ['src/vitest.config.helpers.ts', 'src/eslint.ts', 'docs/rules.md', 'src/knip.tsx', 'vite.config.ts']) {
    assert.equal(isProtectedPath(p, config), false, p);
  }
});

const PKG = (scripts, dependencies = { a: '1.0.0' }) => JSON.stringify({ name: 'x', scripts, dependencies });
const versionsOf = (base, head) => () => ({ base, head });

test('package.json counts only when its scripts change', () => {
  const run = (versions) => check({ files: ['package.json'], body: '## What changed\n\nx\n', author: 'ref', config: BASELINE, versions });
  const scripts = run(versionsOf(PKG({ test: 'vitest run' }), PKG({ test: 'vitest run src/a' })));
  assert.equal(scripts.ok, false);
  assert.deepEqual(scripts.touched, ['package.json (scripts)']);
  const deps = run(versionsOf(PKG({ test: 'vitest run' }), PKG({ test: 'vitest run' }, { a: '2.0.0' })));
  assert.equal(deps.ok, true);
  assert.deepEqual(deps.touched, []);
  assert.equal(run(versionsOf(null, PKG({ test: 'vitest run' }))).ok, false, 'a new package.json with scripts');
});

test('package.json fails closed when its versions cannot be read or parsed', () => {
  const base = { files: ['package.json'], body: '## What changed\n\nx\n', author: 'ref', config: BASELINE };
  assert.deepEqual(check(base).touched, ['package.json (scripts)']);
  assert.equal(check({ ...base, versions: versionsOf(PKG({}), '{ broken') }).ok, false);
});

test('a pattern that is not a regular expression stops the check with a readable message', () => {
  assert.throws(() => configFile({ patterns: ['(unclosed'] }), /a pattern in .*protected\.json is not a regular expression/);
});

test('ordinary paths are not protected', () => {
  for (const p of ['src/a.ts', 'docs/RUNBOOK.md', 'README.md', '.github/pull_request_template.md', 'vitest.config.ts', 'docs/AGENTS.md']) {
    assert.equal(isProtectedPath(p, BASELINE), false, p);
  }
});

test('a project adds its own gate files through the config', () => {
  const config = configFile({ prefixes: ['.agents/'], files: ['AGENTS.md', 'vitest.config.ts'] });
  assert.equal(isProtectedPath('vitest.config.ts', config), true);
  assert.equal(isProtectedPath('src/vitest.config.ts', config), false);
  assert.equal(isProtectedPath('.githooks/pre-push', config), false, 'only what the config lists');
  const r = check({ files: ['vitest.config.ts'], body: '## What changed\n\nx\n', author: 'ref', config });
  assert.equal(r.ok, false);
  assert.deepEqual(r.touched, ['vitest.config.ts']);
});

test('a config missing a key means no entries of that kind', () => {
  const config = configFile({ files: ['AGENTS.md'] });
  assert.equal(isProtectedPath('AGENTS.md', config), true);
  assert.equal(isProtectedPath('.agents/x.mjs', config), false);
});

test('no protected path touched: passes without the section', () => {
  const r = check({ files: ['src/a.ts'], body: '## What changed\n\nx\n', author: 'ref', config: BASELINE });
  assert.equal(r.ok, true);
  assert.deepEqual(r.touched, []);
});

test('protected path without the section fails and names the path and the section', () => {
  const r = check({ files: ['src/a.ts', '.github/workflows/ci.yml'], body: '## What changed\n\nx\n', author: 'ref', config: BASELINE });
  assert.equal(r.ok, false);
  assert.deepEqual(r.touched, ['.github/workflows/ci.yml']);
  assert.match(r.message, /\.github\/workflows\/ci\.yml/);
  assert.match(r.message, /## Gates changed/);
});

test('an empty or placeholder section fails', () => {
  for (const text of ['', '   ', '<!-- why -->', 'none', 'None.', 'N/A', '-']) {
    const r = check({ files: ['AGENTS.md'], body: body(text), author: 'ref' });
    assert.equal(r.ok, false, JSON.stringify(text));
  }
});

test('a filled section passes', () => {
  const r = check({ files: ['AGENTS.md'], body: body('Adds the protected-path rule.'), author: 'ref' });
  assert.equal(r.ok, true);
});

test('the section is found by heading, not by substring', () => {
  const r = check({ files: ['AGENTS.md'], body: 'See Gates changed above.\n### Gates changed\n\ntext\n', author: 'ref' });
  assert.equal(r.ok, false);
});

test('dependabot is exempt for workflow pins only', () => {
  const pins = check({ files: ['.github/workflows/ci.yml', '.github/workflows/release.yml'], body: '', author: 'dependabot[bot]' });
  assert.equal(pins.ok, true);
  const other = check({ files: ['.github/workflows/ci.yml', '.agents/scripts/x.mjs'], body: '', author: 'dependabot[bot]' });
  assert.equal(other.ok, false);
  assert.deepEqual(other.touched, ['.agents/scripts/x.mjs']);
});

test('a human author gets no workflow exemption', () => {
  assert.equal(check({ files: ['.github/workflows/ci.yml'], body: '', author: 'ref' }).ok, false);
});

// The CLI diffs base...head in a scratch repository, the way pr-gates.yml calls it.
const cli = fileURLToPath(new URL('./gates.mjs', import.meta.url));

function git(cwd, ...args) {
  const res = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout;
}

function repoWithGateChange() {
  const dir = mkdtempSync(join(tmpdir(), 'gates-repo-'));
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'name: CI\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'task');
  writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'name: CI\non: push\n');
  git(dir, 'commit', '-q', '-am', 'change the gate');
  return dir;
}

function runCli(dir, bodyText, author = 'ref') {
  const bodyFile = join(dir, 'body.md');
  writeFileSync(bodyFile, bodyText);
  return spawnSync(process.execPath, [cli, '--base', 'main', '--head', 'task', '--body-file', bodyFile, '--author', author], {
    cwd: dir,
    encoding: 'utf8',
  });
}

test('CLI exits 1 when a gate changed and the body has no section, 0 when it explains', () => {
  const dir = repoWithGateChange();
  const red = runCli(dir, '## What changed\n\nx\n');
  assert.equal(red.status, 1);
  assert.match(red.stderr, /\.github\/workflows\/ci\.yml/);
  const green = runCli(dir, body('The push trigger was missing.'));
  assert.equal(green.status, 0, green.stderr);
});

test('CLI exits 1 on missing arguments', () => {
  const res = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /usage/);
});

test('CLI exits 1 with a readable message when protected.json is unreadable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gates-'));
  const file = join(dir, 'protected.json');
  writeFileSync(file, '{ not json');
  assert.throws(() => loadConfig(pathToFileURL(file)), /cannot read the protected paths from .*protected\.json/);
});

// pr-gates.yml calls this script from the default branch; pin the command line it uses, so
// the Dependabot exemption (`--author`) and the base...head range cannot be trimmed unnoticed.
const workflowFile = [
  new URL('../../workflows/pr-gates.yml', import.meta.url),
  new URL('../../../.github/workflows/pr-gates.yml', import.meta.url),
].find((url) => existsSync(url));

test('pr-gates.yml runs gates.mjs with base, head, body-file and author', () => {
  assert.ok(workflowFile, 'pr-gates.yml not found next to the script module');
  const text = readFileSync(workflowFile, 'utf8');
  assert.match(
    text,
    /node \.\.\/gate\/\.agents\/scripts\/gates-changed\/gates\.mjs \\\n\s+--base "origin\/\$BASE_REF" --head HEAD --body-file "\$RUNNER_TEMP\/pr-body\.md" \\\n\s+--author "\$PR_AUTHOR"/,
  );
});

test('the heading still inside the PR template comment is not a section', () => {
  const templateFile = [
    new URL('../../pull_request_template.md', import.meta.url),
    new URL('../../../.github/pull_request_template.md', import.meta.url),
  ].find((url) => existsSync(url));
  assert.ok(templateFile, 'pull_request_template.md not found next to the script module');
  const template = readFileSync(templateFile, 'utf8');
  const r = check({ files: ['.github/workflows/ci.yml'], body: template, author: 'someone' });
  assert.equal(r.ok, false);
  const moved = template.replace(/(<!-- Only when[\s\S]*?)\n\n## Gates changed\n\n-->/, '$1 -->\n\n## Gates changed\n\nci.yml gains a step.');
  assert.notEqual(moved, template);
  assert.equal(check({ files: ['.github/workflows/ci.yml'], body: moved, author: 'someone' }).ok, true);
});

test('CLI reads package.json at the merge base and the head: scripts count, dependencies do not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gates-pkg-'));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'package.json'), PKG({ test: 'vitest run' }));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'task');
  writeFileSync(join(dir, 'package.json'), PKG({ test: 'vitest run' }, { a: '2.0.0' }));
  git(dir, 'commit', '-q', '-am', 'bump a');
  assert.equal(runCli(dir, '## What changed\n\nx\n').status, 0);
  writeFileSync(join(dir, 'package.json'), PKG({ test: 'vitest run src/one.test.ts' }, { a: '2.0.0' }));
  git(dir, 'commit', '-q', '-am', 'narrow the tests');
  const red = runCli(dir, '## What changed\n\nx\n');
  assert.equal(red.status, 1);
  assert.match(red.stderr, /package\.json \(scripts\)/);
});

test('CLI sees a protected path whose name git would quote', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gates-quote-'));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'task');
  mkdirSync(join(dir, '.agents'));
  writeFileSync(join(dir, '.agents', 'we"ird.mjs'), 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'odd name');
  const red = runCli(dir, '## What changed\n\nx\n');
  assert.equal(red.status, 1);
  assert.match(red.stderr, /\.agents\/we"ird\.mjs/);
});
