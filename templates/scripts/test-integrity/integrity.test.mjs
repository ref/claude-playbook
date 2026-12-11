import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codeOnly, findings, isTestPath, parseNameStatusZ } from './integrity.mjs';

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

// One file before and after, written the way a diff shows it: `-` lines only at the base,
// `+` lines only at the head, the rest at both.
function fileDiff(path, lines) {
  const side = (skip) => lines.filter((l) => !l.startsWith(skip)).map((l) => l.slice(1)).join('\n') + '\n';
  return { [path]: { base: side('+'), head: side('-') } };
}

const NO_BODY = '## What changed\n\nx\n';
const declared = (text) => `## Tests changed\n\n${text}\n\n## Docs\n\n* a.md — b\n`;

test('isTestPath', () => {
  for (const p of ['src/a.test.ts', 'tests/b.ts', 'src/__tests__/c.tsx', 'tests/d.rs', 'e.spec.mjs']) {
    assert.equal(isTestPath(p), true, p);
  }
  for (const p of ['src/a.ts', 'docs/testing.md', 'src/latest.ts', 'docs/tests/notes.md']) {
    assert.equal(isTestPath(p), false, p);
  }
});

test('deleted test file is a finding', () => {
  const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: NO_BODY });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, 'deleted-test-file');
  assert.equal(r.items[0].path, 'src/a.test.ts');
  assert.equal(r.ok, false);
});

test('deleting a non-test file is not a finding', () => {
  const r = findings({ nameStatus: 'D\tsrc/a.ts\n', body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('rename is not a deletion', () => {
  const r = findings({
    nameStatus: 'R100\tsrc/a.test.ts\tsrc/b.test.ts\n',
    body: NO_BODY,
  });
  assert.deepEqual(r.items, []);
  assert.equal(r.ok, true);
});

test('renaming a test file out of the test paths is a finding', () => {
  const r = findings({
    nameStatus: 'R100\tsrc/a.test.ts\tsrc/helpers.ts\n',
    body: NO_BODY,
  });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, 'deleted-test-file');
});

test('skip marker added is a finding', () => {
  for (const marker of ['it.skip(', 'describe.only(', 'xit(', 'xdescribe(', '#[ignore]']) {
    const diff = fileDiff('src/a.test.ts', [`+  ${marker}'x', () => {});`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
    assert.equal(r.items.length, 1, marker);
    assert.equal(r.items[0].kind, 'skip-marker-added', marker);
    assert.equal(r.items[0].path, 'src/a.test.ts');
  }
});

test('a skip marker on a removed or context line is not a finding', () => {
  const diff = fileDiff('src/a.test.ts', ["-  it.skip('x', () => {});", "   it.skip('y', () => {});"]);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('a skip marker in a non-test file is not a finding', () => {
  const diff = fileDiff('src/a.ts', ['+  x.skip(1);']);
  const r = findings({ nameStatus: 'M\tsrc/a.ts\n', contents: diff, body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('removed assertions are a finding', () => {
  const diff = fileDiff('src/a.test.ts', [
    '-  expect(a).toBe(1);',
    '-  expect(b).toBe(2);',
    '-  expect(c).toBe(3);',
    '+  expect(a).toBe(1);',
  ]);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, 'assertions-removed');
  assert.equal(r.items[0].detail, '2');
});

test('rewritten assertions with the same count are not a finding', () => {
  const diff = fileDiff('src/a.test.ts', ['-  expect(a).toBe(1);', '+  expect(a).toBe(2);']);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('assert-style and Rust assertions count', () => {
  const diff = fileDiff('tests/d.rs', ['-  assert_eq!(a, 1);', '-  assert!(b);']);
  const r = findings({ nameStatus: 'M\ttests/d.rs\n', contents: diff, body: NO_BODY });
  assert.equal(r.items[0].kind, 'assertions-removed');
  assert.equal(r.items[0].detail, '2');
});

test('assertions are counted per file, not across files', () => {
  const contents = {
    ...fileDiff('src/a.test.ts', ['-  expect(a).toBe(1);']),
    ...fileDiff('src/b.test.ts', ['+  expect(a).toBe(1);', '+  expect(b).toBe(1);']),
  };
  const r = findings({
    nameStatus: 'M\tsrc/a.test.ts\nM\tsrc/b.test.ts\n',
    contents,
    body: NO_BODY,
  });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].path, 'src/a.test.ts');
});

test('a deleted file is reported once, not also as removed assertions', () => {
  const diff = fileDiff('src/a.test.ts', ['-  expect(a).toBe(1);']);
  const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, 'deleted-test-file');
});

test('declaration under "## Tests changed" makes it ok', () => {
  const r = findings({
    nameStatus: 'D\tsrc/a.test.ts\n',
    body: declared('Removed `a.test.ts`: the feature it covered is gone.'),
  });
  assert.equal(r.declared, true);
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 1);
});

test('"none" under Tests changed does not declare a deletion', () => {
  for (const none of ['none', 'None', ' NONE ']) {
    const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: declared(none) });
    assert.equal(r.declared, false, none);
    assert.equal(r.ok, false, none);
  }
});

test('an empty Tests changed section does not declare', () => {
  const r = findings({
    nameStatus: 'D\tsrc/a.test.ts\n',
    body: '## Tests changed\n\n## Docs\n\n* a.md — b\n',
  });
  assert.equal(r.declared, false);
  assert.equal(r.ok, false);
});

test('a declaration in a different section does not count', () => {
  const r = findings({
    nameStatus: 'D\tsrc/a.test.ts\n',
    body: '## What changed\n\nremoved a.test.ts on purpose\n\n## Tests changed\n\nnone\n',
  });
  assert.equal(r.declared, false);
});

test('the declaration runs to end of body when it is the last section', () => {
  const r = findings({
    nameStatus: 'D\tsrc/a.test.ts\n',
    body: '## Evidence\n\nx\n\n## Tests changed\n\nRemoved a.test.ts: obsolete.',
  });
  assert.equal(r.declared, true);
});

test('the unedited PR template does not declare anything', () => {
  const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: readPrTemplate() });
  assert.equal(r.declared, false);
  assert.equal(r.ok, false);
});

test('HTML comments and "none"-like text do not declare', () => {
  for (const text of [
    '<!-- Removed a.test.ts, it is obsolete -->',
    'None.',
    '`none`',
    '- none',
    'N/A',
    'n/a',
    '* None',
  ]) {
    const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: declared(text) });
    assert.equal(r.declared, false, text);
  }
});

test('more skip, only and todo forms are findings', () => {
  for (const line of [
    "it.only.each([1])('x', () => {});",
    "describe.skip.each([1])('x', () => {});",
    "it.skipIf(cond)('x', () => {});",
    "test('x', { skip: true }, () => {});",
    "fit('x', () => {});",
    "  fdescribe('x', () => {});",
    "test.todo('x');",
    "it.fails('x', () => {});",
  ]) {
    const diff = fileDiff('src/a.test.ts', [`+${line}`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
    assert.equal(r.items[0]?.kind, 'skip-marker-added', line);
  }
});

test('a marker inside a string literal is not a skip marker', () => {
  for (const line of [
    `  "it.skip('x', () => {});",`,
    "  const SKIP = 'describe.only(1)';",
    '  const t = `test.todo(${name})`;',
    '  const q = "it\'s .skip here";',
  ]) {
    const diff = fileDiff('src/a.test.ts', [`+${line}`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
    assert.deepEqual(r.items, [], line);
  }
});

test('a real marker next to a string literal is still a skip marker', () => {
  for (const line of [
    "  it.skip('x', () => {});",
    "  it('x', () => {}); const s = 'a'; it.only('y', () => {});",
    "  describe.skip(\"it's\", () => {});",
  ]) {
    const diff = fileDiff('src/a.test.ts', [`+${line}`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
    assert.equal(r.items[0]?.kind, 'skip-marker-added', line);
  }
});

test('a function called fit in the middle of a line is not a skip marker', () => {
  const diff = fileDiff('src/a.test.ts', ['+  const model = fit(data);']);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: diff, body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('expect.soft counts as an assertion and comment lines do not', () => {
  const removed = fileDiff('src/a.test.ts', ['-  expect.soft(a).toBe(1);', '+  // expect(a).toBe(1);']);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: removed, body: NO_BODY });
  assert.equal(r.items[0]?.kind, 'assertions-removed');
  assert.equal(r.items[0]?.detail, '1');
});

test('no findings is ok without a declaration', () => {
  const r = findings({ nameStatus: 'M\tsrc/a.ts\n', body: '' });
  assert.deepEqual(r.items, []);
  assert.equal(r.declared, false);
  assert.equal(r.ok, true);
});

test('tolerates a null body and CRLF line endings', () => {
  const r = findings({
    nameStatus: 'D\tsrc/a.test.ts\r\n',
    body: '## Tests changed\r\n\r\nRemoved a.test.ts: obsolete\r\n',
  });
  assert.equal(r.declared, true);
  assert.equal(findings({ nameStatus: '', body: null }).ok, true);
});

const cli = fileURLToPath(new URL('./integrity.mjs', import.meta.url));

function git(cwd, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

function fixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'integrity-'));
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/a.test.ts'), "it('x', () => { expect(1).toBe(1); });\n");
  writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'topic');
  return dir;
}

function runCli(dir, body) {
  const bodyFile = join(dir, '..', `body-${Math.random().toString(16).slice(2)}.md`);
  writeFileSync(bodyFile, body);
  return spawnSync(process.execPath, [cli, '--base', 'main', '--head', 'topic', '--body-file', bodyFile], {
    cwd: dir,
    encoding: 'utf8',
  });
}

test('CLI exits 1 when a test file is deleted and nothing is declared', () => {
  const dir = fixtureRepo();
  git(dir, 'rm', '-q', 'src/a.test.ts');
  git(dir, 'commit', '-q', '-m', 'drop test');
  const res = runCli(dir, NO_BODY);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).items[0].kind, 'deleted-test-file');
});

test('CLI exits 0 when the deletion is declared', () => {
  const dir = fixtureRepo();
  git(dir, 'rm', '-q', 'src/a.test.ts');
  git(dir, 'commit', '-q', '-m', 'drop test');
  const res = runCli(dir, declared('Removed a.test.ts: obsolete.'));
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).declared, true);
});

test('CLI sees a skip marker added in a test file', () => {
  const dir = fixtureRepo();
  writeFileSync(join(dir, 'src/a.test.ts'), "it.skip('x', () => { expect(1).toBe(1); });\n");
  git(dir, 'commit', '-q', '-am', 'skip');
  const res = runCli(dir, NO_BODY);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).items[0].kind, 'skip-marker-added');
});

test('CLI is ok for a change that touches no tests', () => {
  const dir = fixtureRepo();
  writeFileSync(join(dir, 'src/a.ts'), 'export const a = 2;\n');
  git(dir, 'commit', '-q', '-am', 'change');
  const res = runCli(dir, NO_BODY);
  assert.equal(res.status, 0);
});

test('CLI exits 1 on missing arguments', () => {
  const res = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.equal(res.status, 1);
});

test('a Tests changed heading hidden in a comment declares nothing', () => {
  const body = '## What changed\n\nx\n\n<!--\n## Tests changed\n\nsrc/a.test.ts is obsolete\n-->\n\n## Docs\n\nDocs: none — x\n';
  const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body });
  assert.equal(r.ok, false);
});

test('each finding needs its own file named under Tests changed', () => {
  const nameStatus = 'D\tsrc/a.test.ts\nD\tsrc/b.test.ts\n';
  const one = findings({ nameStatus, body: declared('Removed a.test.ts: the feature is gone.') });
  assert.equal(one.ok, false);
  assert.deepEqual(
    one.items.map((i) => [i.path, i.declared]),
    [
      ['src/a.test.ts', true],
      ['src/b.test.ts', false],
    ],
  );
  assert.equal(one.declared, false);
  const both = findings({ nameStatus, body: declared('- `src/a.test.ts`, `b.test.ts`: the feature is gone.') });
  assert.equal(both.ok, true);
  assert.equal(both.declared, true);
});

test('a section that names no file declares nothing', () => {
  for (const text of ['No tests changed.', 'nothing', 'Tests were cleaned up.']) {
    const r = findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: declared(text) });
    assert.equal(r.ok, false, text);
  }
});

test('a test wrapped in a block comment loses its assertions', () => {
  const contents = {
    'src/a.test.ts': {
      base: "it('x', () => {\n  expect(a).toBe(1);\n});\n",
      head: "/*\nit('x', () => {\n  expect(a).toBe(1);\n});\n*/\n",
    },
  };
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
  assert.deepEqual(
    r.items.map((i) => [i.kind, i.detail]),
    [['assertions-removed', '1']],
  );
});

test('runIf and fixme are skip markers', () => {
  for (const line of ["it.runIf(false)('x', () => {});", "test.fixme('x', async () => {});", "describe.runIf(0)('x', () => {});"]) {
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: fileDiff('src/a.test.ts', [`+${line}`]), body: NO_BODY });
    assert.equal(r.items[0]?.kind, 'skip-marker-added', line);
  }
});

test('an existing marker moved within the file is not a new one', () => {
  const contents = fileDiff('src/a.test.ts', ["-it.skip('x', () => {});", "+describe('g', () => {", "+  it.skip('x', () => {});", '+});']);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
  assert.deepEqual(r.items, []);
});

test('an assertion swapped for a matcher that passes almost anything is weakened', () => {
  for (const weak of ['toBeDefined()', 'toBeTruthy()', 'not.toBeNull()', 'toHaveBeenCalled()', 'toEqual(expect.anything())']) {
    const contents = fileDiff('src/a.test.ts', ['-  expect(a).toBe(3);', `+  expect(a).${weak};`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
    assert.deepEqual(
      r.items.map((i) => [i.kind, i.detail]),
      [['assertions-weakened', '1']],
      weak,
    );
  }
});

test('a negated call check and a strong rewrite are not weakened', () => {
  for (const line of ['  expect(spy).not.toHaveBeenCalled();', '  expect(a).toEqual({ id: 3 });']) {
    const contents = fileDiff('src/a.test.ts', ['-  expect(a).toBe(3);', `+${line}`]);
    const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
    assert.deepEqual(r.items, [], line);
  }
});

test('removing a weak assertion counts once, as removed', () => {
  const contents = fileDiff('src/a.test.ts', ['   expect(a).toBe(3);', '-  expect(b).toBeDefined();']);
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
  assert.deepEqual(
    r.items.map((i) => i.kind),
    ['assertions-removed'],
  );
});

test('codeOnly blanks comments and strings, keeps lines and Rust lifetimes', () => {
  const source = "a // expect(x)\nb /* it.skip( */ c 'it.only(' \"d\" `e`";
  const out = codeOnly(source);
  assert.equal(out, `a${' '.repeat(13)}\nb${' '.repeat(15)}c '' "" \`\``);
  assert.equal(out.split('\n')[0].length, source.split('\n')[0].length);
  const rust = "fn f() {\n    let s: &'static str = \"y\"; assert_eq!(s, \"y\");\n}\n";
  assert.match(codeOnly(rust, 'tests/d.rs'), /assert_eq!\(s, ""\)/);
});

test('parseNameStatusZ keeps spaces and both rename paths', () => {
  assert.deepEqual(parseNameStatusZ('M\0src/my file.test.ts\0R087\0a.test.ts\0src/b c.test.ts\0D\0x.test.ts\0'), [
    { status: 'M', paths: ['src/my file.test.ts'] },
    { status: 'R087', paths: ['a.test.ts', 'src/b c.test.ts'] },
    { status: 'D', paths: ['x.test.ts'] },
  ]);
});

test('CLI sees a test commented out with a block comment', () => {
  const dir = fixtureRepo();
  writeFileSync(join(dir, 'src/a.test.ts'), "/*\nit('x', () => { expect(1).toBe(1); });\n*/\n");
  git(dir, 'commit', '-q', '-am', 'comment out');
  const res = runCli(dir, NO_BODY);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).items[0].kind, 'assertions-removed');
});

test('CLI handles a test file with a space in its path, renamed and edited', () => {
  const dir = fixtureRepo();
  writeFileSync(join(dir, 'src/my file.test.ts'), "it('x', () => {\n  expect(1).toBe(1);\n  expect(2).toBe(2);\n  expect(3).toBe(3);\n});\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'add');
  git(dir, 'switch', '-q', '-c', 'next');
  git(dir, 'mv', 'src/my file.test.ts', 'src/our file.test.ts');
  writeFileSync(join(dir, 'src/our file.test.ts'), "it('x', () => {\n  expect(1).toBe(1);\n  expect(2).toBe(2);\n});\n");
  git(dir, 'commit', '-q', '-am', 'rename and drop one');
  const bodyFile = join(dir, '..', `body-${Math.random().toString(16).slice(2)}.md`);
  writeFileSync(bodyFile, NO_BODY);
  const res = spawnSync(process.execPath, [cli, '--base', 'topic', '--head', 'next', '--body-file', bodyFile], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(
    JSON.parse(res.stdout).items.map((i) => [i.kind, i.path, i.detail]),
    [['assertions-removed', 'src/our file.test.ts', '1']],
  );
  assert.match(res.stderr, /src\/our file\.test\.ts/);
});

test('a file name inside another path declares nothing', () => {
  // `a.test.ts` is a substring of `data.test.ts`; `data.test.ts` of another folder's path.
  const body = declared('`src/lib/data.test.ts`: the feature is gone.');
  for (const path of ['src/a.test.ts', 'src/other/data.test.ts']) {
    const r = findings({ nameStatus: `D\t${path}\n`, body });
    assert.equal(r.ok, false, path);
  }
  for (const text of ['`src/lib/data.test.ts` is obsolete.', 'Removed lib/data.test.ts.', 'data.test.ts: obsolete']) {
    assert.equal(findings({ nameStatus: 'D\tsrc/lib/data.test.ts\n', body: declared(text) }).ok, true, text);
  }
});

test('a skip marker moved to another test, or turned into only, is a finding', () => {
  const moved = {
    'src/a.test.ts': {
      base: "it.skip('x', () => {});\nit('y', () => {});\n",
      head: "it('x', () => {});\nit.skip('y', () => {});\n",
    },
  };
  const swapped = { 'src/a.test.ts': { base: "it.skip('x', () => {});\n", head: "it.only('x', () => {});\n" } };
  // A string before the marker on its line is not the title: here both skips sit in the same
  // one-line describe, so a lookup from the start of the line would see 'group' twice.
  const inline = {
    'src/a.test.ts': {
      base: "describe('group', () => it.skip('x', () => {}));\ndescribe('group', () => it('y', () => {}));\n",
      head: "describe('group', () => it('x', () => {}));\ndescribe('group', () => it.skip('y', () => {}));\n",
    },
  };
  const ignored = {
    'tests/d.rs': {
      base: '#[test]\n#[ignore]\nfn x() {}\n#[test]\nfn y() {}\n',
      head: '#[test]\nfn x() {}\n#[test]\n#[ignore]\nfn y() {}\n',
    },
  };
  for (const { path, contents, detail } of [
    { path: 'src/a.test.ts', contents: moved, detail: "it.skip('y', () => {});" },
    { path: 'src/a.test.ts', contents: swapped, detail: "it.only('x', () => {});" },
    { path: 'src/a.test.ts', contents: inline, detail: "describe('group', () => it.skip('y', () => {}));" },
    { path: 'tests/d.rs', contents: ignored, detail: '#[ignore]' },
  ]) {
    const r = findings({ nameStatus: `M\t${path}\n`, contents, body: NO_BODY });
    assert.deepEqual(
      r.items.map((i) => [i.kind, i.detail]),
      [['skip-marker-added', detail]],
      detail,
    );
  }
});

test('a skipped test edited in place keeps its marker', () => {
  const contents = {
    'src/a.test.ts': {
      base: "it.skip('x', () => { expect(a).toBe(1); });\n",
      head: "it.skip('x', () => { expect(a).toBe(2); });\n",
    },
  };
  assert.deepEqual(findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY }).items, []);
});

test('a backtick inside a regex literal does not open a template string', () => {
  const head = [
    "it('x', () => {",
    '  const re = /[<>@|\\`[\\]]/;',
    '  expect(re.test("a")).toBe(false);',
    '  expect(f(/`/)).toBe(1);',
    "  if (/a`b/.test('x')) return /`/g;",
    '  expect(c).toBe(3);',
    '});',
  ].join('\n');
  assert.equal((codeOnly(head).match(/expect\(/g) ?? []).length, 3);
  // Division is not a regex: the quotes after it are still a string.
  assert.equal(codeOnly("const r = a / b; const s = 'x / y';"), "const r = a / b; const s = '';");
  const base = head.replace('});', '  expect(d).toBe(4);\n});');
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents: { 'src/a.test.ts': { base, head } }, body: NO_BODY });
  assert.deepEqual(
    r.items.map((i) => [i.kind, i.detail]),
    [['assertions-removed', '1']],
  );
});

const expects = (code) => (codeOnly(code).match(/expect\(/g) ?? []).length;

test('a slash after an arrow starts a regex, after a postfix operator it divides', () => {
  assert.equal(expects("const hits = lines.filter((l) => /`/.test(l));\nexpect(a).toBe(1);\nexpect(b).toBe(2);\n"), 2);
  for (const op of ['total!', 'i++', 'i--', 'a[0]!', 'f()!']) {
    assert.equal(expects(`const r = ${op} / 2; const s = \`a/b\`;\nexpect(a).toBe(1);\n`), 1, op);
  }
  // Prefix forms still open a regex.
  assert.equal(expects("const ok = !/`/.test(s);\nexpect(a).toBe(1);\n"), 1);
});

test('a non-null assertion before a division hides neither a removed assertion nor a skip', () => {
  const lead = 'const r = total! / 2; const s = `a/b`;\n';
  const contents = {
    'src/a.test.ts': {
      base: `${lead}it('x', () => {\n  expect(r).toBe(1);\n  expect(s).toBe('a/b');\n});\n`,
      head: `${lead}it.skip('x', () => {\n  expect(r).toBe(1);\n});\n`,
    },
  };
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
  assert.deepEqual(r.items.map((i) => i.kind).sort(), ['assertions-removed', 'skip-marker-added']);
});

test('a regex ends at its line, a slash in a class, and never right after <', () => {
  assert.equal(expects("const re = /[/]`]/;\nexpect(a).toBe(1);\n"), 1);
  assert.equal(expects("x = (/\nexpect(a); y = '/';\nexpect(b);\n"), 2);
  assert.equal(expects('const el = <b>x</b>; expect(a).toBe("/");\n'), 1);
});

test('a skip marker keeps its test when a formatter moves the title to the next line', () => {
  const contents = {
    'src/a.test.ts': {
      base: "describe('group', () => {\n  it.skip('a long title', () => {});\n});\n",
      head: "describe('group', () => {\n  it.skip(\n    'a long title',\n    () => {},\n  );\n});\n",
    },
  };
  assert.deepEqual(findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY }).items, []);
});

test('a second skip on a test of the same title is a finding', () => {
  const contents = {
    'src/a.test.ts': {
      base: "it.skip('x', () => {});\nit('x', () => {});\n",
      head: "it.skip('x', () => {});\nit.skip('x', () => {});\n",
    },
  };
  const r = findings({ nameStatus: 'M\tsrc/a.test.ts\n', contents, body: NO_BODY });
  assert.deepEqual(r.items.map((i) => i.kind), ['skip-marker-added']);
});

test('a path written with ./ or as a GitHub link declares; a longer file name does not', () => {
  for (const text of [
    '`./src/lib/data.test.ts`: obsolete.',
    './src/lib/data.test.ts is obsolete.',
    'https://github.com/o/r/blob/abc123/src/lib/data.test.ts is obsolete.',
  ]) {
    assert.equal(findings({ nameStatus: 'D\tsrc/lib/data.test.ts\n', body: declared(text) }).ok, true, text);
  }
  assert.equal(findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: declared('`src/a.test.tsx`: obsolete.') }).ok, false);
  assert.equal(findings({ nameStatus: 'D\tsrc/a.test.ts\n', body: declared('`../src/a.test.ts.bak`: obsolete.') }).ok, false);
});
