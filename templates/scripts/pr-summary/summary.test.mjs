import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PR_MARKER,
  buildReleaseIssue,
  deletesData,
  filesFromApi,
  isMigration,
  parsePatch,
  prComment,
  readFlags,
  releaseIssueBody,
  riskyPaths,
  risks,
  runRelease,
  upsertPrComment,
} from './summary.mjs';

test('code that deletes rows is found', () => {
  for (const line of [
    '        .delete(artistCandidates)',
    '    await tx.delete(releases).where(inArray(releases.mbid, gone))',
    '  await db.delete(users).where(eq(users.id, id))',
    '  await prisma.track.delete({ where: { id } })',
    "  await supabase.from('tracks').delete().eq('id', id)",
    '  await Track.deleteMany({ artist })',
    '  await Track.destroy({ where: { artist } })',
    '  await sql`DELETE FROM ${table} WHERE artist_id = ${id}`',
    '  await client.query("TRUNCATE TABLE sessions")',
    "  await knex.raw('DROP TABLE old_tracks')",
    '  await this.repository.delete(id)',
  ]) {
    assert.ok(deletesData(line, 'src/lib/x.ts'), line);
  }
});

test('ordinary code that only says delete is not', () => {
  for (const line of [
    '    cache.delete(key)',
    '  url.searchParams.delete("page")',
    '  `query ${name}: ${rows.length} rows${truncated ? " (TRUNCATED)" : ""}`',
    '  // drop this artist\'s credit, then DELETE FROM the rest',
    ' * deletes the releases with no catalogued artist',
    '  stream.destroy()',
    "  const label = 'delete from the list'",
    '  await sql`DROP INDEX tracks_title_idx`',
  ]) {
    assert.equal(deletesData(line, 'src/lib/x.ts'), false, line);
  }
});

test('a .sql file is read in any case, its comments are not', () => {
  assert.ok(deletesData('delete from artists where mbid is null;', 'drizzle/0025_x.sql'));
  assert.ok(deletesData('ALTER TABLE "a" DROP COLUMN "b";--> statement-breakpoint', 'drizzle/0029_x.sql'));
  assert.equal(deletesData('-- DELETE FROM artists once the backfill lands', 'drizzle/0025_x.sql'), false);
  assert.equal(deletesData('ALTER TABLE "a" ADD COLUMN "b" text ON DELETE CASCADE;', 'drizzle/0030_x.sql'), false);
});

test('a migration is a migration file, not its snapshot or a test fixture', () => {
  for (const path of ['drizzle/0032_x.sql', 'prisma/migrations/2026_x/migration.sql', 'migrations/001_init.js', 'db/migrate/2026_add.rb', 'seed.sql']) {
    assert.ok(isMigration(path), path);
  }
  for (const path of ['drizzle/meta/0032_snapshot.json', 'drizzle.config.ts', 'tests/fixtures/dump.sql', 'scripts/migrate.mjs']) {
    assert.equal(isMigration(path), false, path);
  }
});

const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1..2 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' const x = 1',
  '--- a line that was removed and starts with two dashes',
  '+await db.delete(users)',
  'diff --git a/drizzle/0001_x.sql b/drizzle/0001_x.sql',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/drizzle/0001_x.sql',
  '@@ -0,0 +1 @@',
  '+DELETE FROM users;',
  'diff --git a/old.ts b/old.ts',
  'deleted file mode 100644',
  '--- a/old.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-await db.delete(users)',
  'diff --git "a/sp\\"ace.ts" "b/sp\\"ace.ts"',
  '--- "a/sp\\"ace.ts"',
  '+++ "b/sp\\"ace.ts"',
  '@@ -1 +1 @@',
  '+x',
].join('\n');

test('the patch gives each file its paths and its added lines', () => {
  const files = parsePatch(PATCH);
  assert.deepEqual(files[0], { path: 'src/a.ts', oldPath: 'src/a.ts', added: ['await db.delete(users)'] });
  assert.deepEqual(files[1], { path: 'drizzle/0001_x.sql', oldPath: null, added: ['DELETE FROM users;'] });
  assert.deepEqual(files[2], { path: null, oldPath: 'old.ts', added: [] });
  assert.equal(files[3].path, 'sp"ace.ts');
});

const AGENTS = `# Workflow

## Risky paths (reviewed before users get them)

A PR is risky when ... (\`.github/workflows/release.yml\`) ... \`/status\` flags ...

- \`drizzle/**\`, \`src/lib/db/**\` (schema and migrations), \`scripts/migrate.mjs\`,
  \`scripts/entrypoint.sh\`, \`Dockerfile\`
- \`src/lib/auth\` and \`src/proxy.ts\`

## Shared mutable state

- \`not/this/**\`
`;

test('the risky paths are the code spans of the bullets in their section', () => {
  assert.deepEqual(
    riskyPaths(AGENTS).map((g) => g.glob),
    ['drizzle/**', 'src/lib/db/**', 'scripts/migrate.mjs', 'scripts/entrypoint.sh', 'Dockerfile', 'src/lib/auth', 'src/proxy.ts'],
  );
  const match = (path) => riskyPaths(AGENTS).some(({ re }) => re.test(path));
  for (const path of ['src/lib/db/schema.ts', 'src/lib/auth/session.ts', 'src/proxy.ts', 'Dockerfile', 'scripts/entrypoint.sh']) {
    assert.ok(match(path), path);
  }
  for (const path of ['src/lib/dbx.ts', 'Dockerfile.dev', 'src/proxy.tsx', 'not/this/x.ts', 'src/lib/authors.ts']) {
    assert.equal(match(path), false, path);
  }
  assert.deepEqual(riskyPaths('## Risky paths\n\n- _(add the project\'s own: the migrations directory, auth)_\n'), []);
  assert.deepEqual(riskyPaths('# No such section\n'), []);
});

test('the flags: database, deletes, a risky area, weakened tests, each once', () => {
  const files = [
    { path: 'drizzle/0001_x.sql', oldPath: null, added: ['DELETE FROM users;'] },
    { path: 'drizzle/meta/_journal.json', oldPath: 'drizzle/meta/_journal.json', added: ['{}'] },
    { path: 'src/lib/db/schema.ts', oldPath: 'src/lib/db/schema.ts', added: ['export const x = 1'] },
    { path: 'src/lib/db/schema.test.ts', oldPath: 'src/lib/db/schema.test.ts', added: ['await db.delete(users)'] },
    { path: 'README.md', oldPath: 'README.md', added: ['Run DELETE FROM users to reset.'] },
    { path: null, oldPath: 'src/old.ts', added: [] },
  ];
  const integrity = { items: [{ kind: 'assertions-removed', path: 'src/a.test.ts', detail: '2' }] };
  const flags = risks({ files, integrity, globs: riskyPaths(AGENTS) });
  assert.deepEqual(
    flags.map((f) => [f.kind, f.files.map((x) => x.path)]),
    [
      ['database', ['drizzle/0001_x.sql']],
      ['deletes', ['drizzle/0001_x.sql']],
      ['risky', ['src/lib/db/schema.ts']],
      ['tests', ['src/a.test.ts']],
    ],
  );
  assert.equal(flags[3].files[0].example, '2 checks removed');
  assert.deepEqual(risks({ files: [{ path: 'src/a.ts', oldPath: 'src/a.ts', added: ['cache.delete(k)'] }] }), []);
});

test('a gates change and a spec or plan are flagged, after the other flags', () => {
  const file = (path, oldPath = path) => ({ path, oldPath, added: [] });
  const files = [file('docs/specs/x.md', null), file(null, 'docs/plans/old.md'), file('docs/specsheet.md'), file('src/a.ts')];
  const flags = risks({ files, gates: ['.github/workflows/ci.yml', 'package.json (scripts)'] });
  assert.deepEqual(
    flags.map((f) => [f.kind, f.files.map((x) => x.path)]),
    [
      ['gates', ['.github/workflows/ci.yml', 'package.json (scripts)']],
      ['spec', ['docs/specs/x.md', 'docs/plans/old.md']],
    ],
  );
  assert.deepEqual(risks({ files: [file('docs/specsheet.md'), file('src/a.ts')], gates: [] }), []);
});

const GATES = { kind: 'gates', files: [{ path: '.githooks/pre-push' }] };
const SPEC = { kind: 'spec', files: [{ path: 'docs/specs/x.md' }] };

test('a gates or spec PR waits for a reviewer\'s approve before the merge, release workflow or not', () => {
  for (const flag of [GATES, SPEC]) {
    for (const release of [true, false]) {
      const comment = prComment({ flags: [flag], release, number: 5 });
      const label = `${flag.kind}, release ${release}`;
      assert.match(comment, /\*\*Risk: needs a review\.\*\*/, label);
      assert.match(comment, /before you merge: run `\/review 5` in a fresh session and wait for its approve\. Then test by hand and merge\./, label);
      assert.doesNotMatch(comment, /, then merge\.|merge as usual/, label);
      assert.deepEqual(readFlags(comment).map((f) => f.kind), [flag.kind], label);
    }
  }
  assert.match(prComment({ flags: [GATES], release: true, number: 5 }), /Changes the gates:\*\* `\.githooks\/pre-push`/);
  assert.match(prComment({ flags: [SPEC], release: true, number: 5 }), /A spec or plan:\*\* `docs\/specs\/x\.md`/);
});

test('a gates PR that also touches data: the approve before the merge, the backup before the release', () => {
  const comment = prComment({ flags: [...DATA, GATES], release: true, number: 5 });
  assert.match(
    comment,
    /before you merge: run `\/review 5` in a fresh session and wait for its approve\. Then test by hand and merge\. Before the release that ships it: take a backup of the database by hand, and run `\/review release`/,
  );
  const direct = prComment({ flags: [...DATA, GATES], release: false, number: 5 });
  assert.equal(direct.match(/\/review 5/g).length, 1, 'one review, not two');
  assert.match(direct, /before you merge \(a merge reaches users at once\): take a backup of the database by hand, and run `\/review 5`/);
});

test('a normal PR says so and what to do', () => {
  const comment = prComment({ flags: [], release: true, number: 5 });
  assert.ok(comment.startsWith(PR_MARKER));
  assert.match(comment, /\*\*Risk: normal\.\*\*/);
  assert.match(comment, /test by hand/);
  assert.doesNotMatch(comment, /backup/);
  assert.deepEqual(readFlags(comment), []);
});

const DATA = [
  { kind: 'database', files: [{ path: 'drizzle/0001_x.sql' }] },
  { kind: 'deletes', files: [{ path: 'src/a.ts', example: 'await db.delete(users)' }] },
];

test('a PR that touches data asks for a backup and a review before the release', () => {
  const comment = prComment({ flags: DATA, release: true, number: 5 });
  assert.match(comment, /\*\*Risk: user data\.\*\*/);
  assert.match(comment, /Changes the database:\*\* `drizzle\/0001_x\.sql`/);
  assert.match(comment, /Deletes data:\*\* `src\/a\.ts` \(`await db\.delete\(users\)`\)/);
  assert.match(comment, /Before the release that ships it: take a backup of the database by hand, and run `\/review release`/);
  assert.deepEqual(readFlags(comment).map((f) => f.kind), ['database', 'deletes']);
});

test('without a release workflow the same comes before the merge', () => {
  const comment = prComment({ flags: DATA, release: false, number: 5 });
  assert.match(comment, /before you merge \(a merge reaches users at once\): take a backup of the database by hand, and run `\/review 5`/);
  assert.doesNotMatch(comment, /\/review release/);
});

// AGENTS.md "Risky paths": a PR that changes a migration is risky, so it is reviewed too.
test('a database change alone asks for the backup and the review', () => {
  const comment = prComment({ flags: [DATA[0]], release: true, number: 5 });
  assert.match(comment, /Before the release that ships it: take a backup of the database by hand, and run `\/review release` in a fresh session\./);
  const direct = prComment({ flags: [DATA[0]], release: false, number: 5 });
  assert.match(
    direct,
    /before you merge \(a merge reaches users at once\): take a backup of the database by hand, and run `\/review 5` in a fresh session and wait for its approve\. Then/,
  );
  assert.doesNotMatch(direct, /\/review release/);
});

test('weakened tests quote the reason, or say pr-gates waits for one', () => {
  const flags = [{ kind: 'tests', files: [{ path: 'src/a.test.ts', example: '2 checks removed' }] }];
  const withReason = prComment({ flags, release: true, number: 5, testsReason: 'a.test.ts: the column is gone, cc @someone <img src=x>' });
  assert.match(withReason, /\*\*Risk: weakened tests\.\*\*/);
  assert.match(withReason, /The PR's reason: a\.test\.ts: the column is gone, cc @​someone img src=x/);
  assert.match(withReason, /ask the agent before merging/);
  assert.match(prComment({ flags, release: true, number: 5 }), /pr-gates stays red until it does/);
});

test('an untrusted path cannot close the comment or break out of its code span', () => {
  const evil = 'src/a`b-->c\n@x.ts';
  const comment = prComment({ flags: [{ kind: 'risky', files: [{ path: evil }] }], release: true, number: 5 });
  assert.equal(comment.indexOf('-->'), comment.indexOf('\n') - 3, 'the first `-->` is the end of the marker line');
  assert.match(comment, /`src\/a'b-->c @x\.ts`/);
  assert.deepEqual(readFlags(comment), [{ kind: 'risky', files: [evil] }]);
});

test('readFlags reads only a summary comment', () => {
  assert.equal(readFlags('LGTM'), null);
  assert.equal(readFlags(`${PR_MARKER}{not json} -->`), null);
  assert.equal(readFlags(`x ${PR_MARKER}{"flags":[]} -->`), null);
});

test('the release issue: nothing merged, nothing flagged, and what to do before a risky one', () => {
  assert.match(releaseIssueBody({ tag: 'v41', entries: [] }), /Nothing merged since `v41`/);
  const calm = releaseIssueBody({ tag: 'v41', entries: [{ number: 12, sha: 'a', title: 'docs: x', flags: [] }] });
  assert.match(calm, /1 PR merged since `v41`/);
  assert.match(calm, /Nothing flagged/);
  const risky = releaseIssueBody({
    tag: 'v41',
    entries: [
      { number: 14, sha: 'c', title: 'feat: auth', flags: [{ kind: 'risky', files: [] }] },
      { number: 13, sha: 'b', title: 'fix: data', flags: [{ kind: 'database', files: [] }, { kind: 'deletes', files: [] }] },
      { number: null, sha: 'c0ffee123', title: 'chore: pushed @someone', flags: null },
    ],
  });
  assert.match(risky, /Take a backup of the database by hand: #13 changes the database, deletes data\./);
  assert.match(risky, /Run `\/review release` in a fresh session: #14 touches a risky area; #13 changes the database, deletes data\./);
  const migration = releaseIssueBody({
    tag: 'v41',
    entries: [{ number: 15, sha: 'd', title: 'feat: a column', flags: [{ kind: 'database', files: [] }] }],
  });
  assert.match(migration, /Take a backup of the database by hand: #15 changes the database\./);
  assert.match(migration, /Run `\/review release` in a fresh session: #15 changes the database\./);
  assert.match(risky, /Could not read `c0ffee1`: run `\/review release` to be safe\./);
  assert.match(risky, /- #13 fix: data — \*\*changes the database, deletes data\*\*/);
  assert.match(risky, /- `c0ffee1` chore: pushed @​someone — not read/);
  assert.match(releaseIssueBody({ tag: null, entries: [{ number: 1, sha: 'a', title: 't', flags: [] }], limited: true }), /so far \(no release yet\)\*\*, the newest shown/);
});

const BOT = 'github-actions[bot]';

function fakeGithub(overrides = {}) {
  const calls = [];
  const github = {
    calls,
    comments: {},
    issues: [],
    prComments: (n) => github.comments[n] ?? [],
    addComment: (n, body) => calls.push(['addComment', n, body]),
    editComment: (id, body) => calls.push(['editComment', id, body]),
    state: () => ({ head: 'h1', tag: 'v1' }),
    commitsSince: () => ({ commits: [], limited: false }),
    commitFiles: () => [],
    labelledIssues: () => github.issues,
    ensureLabel: (label) => calls.push(['ensureLabel', label]),
    createIssue: (title, body) => (calls.push(['createIssue', title, body]), 77),
    editIssue: (n, body) => calls.push(['editIssue', n, body]),
    closeIssue: (n) => calls.push(['closeIssue', n]),
    pin: (n) => calls.push(['pin', n]),
    ...overrides,
  };
  return github;
}

test('the PR comment is created once, then rewritten in place; nobody else\'s is touched', () => {
  const github = fakeGithub();
  github.comments[5] = [{ id: 1, user: 'ref', body: `${PR_MARKER}{"flags":[]} -->` }];
  assert.equal(upsertPrComment({ github, number: 5, comment: 'new' }), 'created');
  assert.deepEqual(github.calls, [['addComment', 5, 'new']]);
  github.calls.length = 0;
  github.comments[5].push({ id: 2, user: BOT, body: `${PR_MARKER}{"flags":[]} --> old` });
  assert.equal(upsertPrComment({ github, number: 5, comment: `${PR_MARKER}{"flags":[]} --> new` }), 'updated');
  assert.deepEqual(github.calls, [['editComment', 2, `${PR_MARKER}{"flags":[]} --> new`]]);
  assert.equal(upsertPrComment({ github, number: 5, comment: `${PR_MARKER}{"flags":[]} --> old` }), 'unchanged');
});

test('the release issue reads the bot\'s summary of each merged PR, else the merged commit', () => {
  const github = fakeGithub({
    commitsSince: () => ({
      commits: [
        { sha: 'd', message: 'chore: pushed by hand' },
        { sha: 'c', message: 'fix: purge (#14)' },
        { sha: 'b', message: 'fix(enrich): drop stale credits (#13)\n\nbody' },
        { sha: 'a', message: 'docs: x (#12)' },
      ],
      limited: false,
    }),
    commitFiles: (sha) => {
      if (sha === 'd') throw new Error('HTTP 502');
      if (sha === 'c') return [{ filename: 'src/purge.ts', status: 'modified', patch: '@@ -1 +1,2 @@\n x\n+await db.delete(users)' }];
      if (sha === 'b') throw new Error('the summary comment is read first');
      return [{ filename: 'README.md', status: 'modified', patch: '@@ -1 +1 @@\n+DELETE FROM users' }];
    },
  });
  github.comments[13] = [
    { id: 1, user: BOT, body: prComment({ flags: DATA, release: true, number: 13 }) },
    { id: 2, user: 'ref', body: `${PR_MARKER}{"flags":[]} -->` },
  ];
  github.comments[14] = [{ id: 3, user: 'ref', body: `${PR_MARKER}{"flags":[]} -->` }];
  const body = buildReleaseIssue({ github, state: { head: 'h', tag: 'v1' } });
  assert.match(body, /- #13 fix\(enrich\): drop stale credits — \*\*changes the database, deletes data\*\*/);
  assert.match(body, /- #14 fix: purge — \*\*deletes data\*\*/);
  assert.match(body, /- #12 docs: x\n/);
  assert.match(body, /- `d` chore: pushed by hand — not read/);
});

test('a file from the commits API is a parsed file', () => {
  assert.deepEqual(
    filesFromApi([
      { filename: 'a.ts', status: 'added', patch: '@@ -0,0 +1 @@\n+x' },
      { filename: 'b.ts', previous_filename: 'old/b.ts', status: 'renamed', patch: '@@ -1 +1 @@\n-y\n+z' },
      { filename: 'c.ts', status: 'removed' },
      { filename: 'img.png', status: 'modified' },
    ]),
    [
      { path: 'a.ts', oldPath: null, added: ['x'] },
      { path: 'b.ts', oldPath: 'old/b.ts', added: ['z'] },
      { path: null, oldPath: 'c.ts', added: [] },
      { path: 'img.png', oldPath: 'img.png', added: [] },
    ],
  );
});

test('the first run creates and pins the issue; a failed pin only warns', async () => {
  const logs = [];
  const github = fakeGithub({ pin: () => { throw new Error('no permission'); } });
  assert.equal(await runRelease({ github, sleep: async () => {}, log: (m) => logs.push(m), branch: 'master' }), 0);
  assert.deepEqual(github.calls.map((c) => c[0]), ['ensureLabel', 'createIssue']);
  assert.ok(logs.some((m) => /pin it by hand once/.test(m)));
});

test('later runs rewrite the oldest issue, close a copy, and write again while the trunk moves', async () => {
  const states = [{ head: 'h1', tag: 'v1' }, { head: 'h2', tag: 'v1' }, { head: 'h2', tag: 'v1' }];
  const github = fakeGithub({ state: () => states.shift() });
  github.issues = [{ number: 9, body: 'old' }, { number: 4, body: 'old' }];
  await runRelease({ github, sleep: async () => {}, log: () => {}, branch: 'master' });
  assert.deepEqual(
    github.calls.map((c) => c.slice(0, 2)),
    [['editIssue', 4], ['closeIssue', 9], ['editIssue', 4], ['closeIssue', 9]],
  );
});

test('a release between the write and the read-back writes the issue again', async () => {
  const states = [{ head: 'h1', tag: 'v1' }, { head: 'h1', tag: 'v2' }, { head: 'h1', tag: 'v2' }];
  const github = fakeGithub({ state: () => states.shift() });
  github.issues = [{ number: 4, body: 'old' }];
  await runRelease({ github, sleep: async () => {}, log: () => {}, branch: 'master' });
  assert.deepEqual(github.calls.map((c) => c[0]), ['editIssue', 'editIssue']);
});

// The command line against a real repository: the diff, test-integrity and the comment.
const script = fileURLToPath(new URL('./summary.mjs', import.meta.url));

test('pr --print reads the repository in the working directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-summary-'));
  const git = (...args) => {
    const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  git('init', '-q', '-b', 'main');
  write('src/a.ts', 'export const a = 1\n');
  write('src/a.test.ts', 'expect(a).toBe(1)\nexpect(a).toBe(1)\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  git('switch', '-q', '-c', 'feat');
  write('src/a.ts', 'export const a = 1\nawait db.delete(users)\n');
  write('drizzle/0001_x.sql', 'ALTER TABLE users ADD COLUMN x text;\n');
  write('src/a.test.ts', 'expect(a).toBe(1)\n');
  git('add', '.');
  git('commit', '-q', '-m', 'change');
  write('body.md', '## Tests changed\n\n`src/a.test.ts`: one check repeated the other.\n');
  const res = spawnSync(process.execPath, [script, 'pr', '--base', 'main', '--head', 'HEAD', '--body-file', 'body.md', '--pr', '3', '--print'], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Changes the database:\*\* `drizzle\/0001_x\.sql`/);
  assert.match(res.stdout, /Deletes data:\*\* `src\/a\.ts`/);
  assert.match(res.stdout, /Weakens existing tests:\*\* `src\/a\.test\.ts` \(1 check removed\)/);
  assert.match(res.stdout, /The PR's reason: src\/a\.test\.ts: one check repeated the other\./);
  assert.match(res.stdout, /before you merge/, 'no release workflow given');
});

test('pr --print flags a gates change and a spec from the trunk\'s protected.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-summary-'));
  const git = (...args) => {
    const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const pkg = (scripts, deps) => JSON.stringify({ scripts, dependencies: deps });
  git('init', '-q', '-b', 'main');
  write('.githooks/pre-push', '#!/bin/sh\nexit 0\n');
  write('package.json', pkg({ test: 'vitest' }, { a: '1' }));
  write('body.md', '## What changed\n\nx\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const print = (...extra) => {
    const res = spawnSync(process.execPath, [script, 'pr', '--base', 'main', '--head', 'HEAD', '--body-file', 'body.md', '--pr', '3', '--print', ...extra], { cwd: dir, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout;
  };

  git('switch', '-q', '-c', 'deps');
  write('package.json', pkg({ test: 'vitest' }, { a: '2' }));
  git('commit', '-q', '-am', 'deps');
  assert.match(print(), /\*\*Risk: normal\.\*\*/, 'a dependency bump is not a gate');

  // gates-changed exempts Dependabot's action bumps, and the summary reads the same rule.
  git('switch', '-q', '-c', 'bump', 'main');
  write('.github/workflows/ci.yml', 'uses: x@v2\n');
  git('add', '.');
  git('commit', '-q', '-m', 'bump');
  assert.match(print('--author', 'dependabot[bot]'), /\*\*Risk: normal\.\*\*/, 'a Dependabot action bump');
  assert.match(print('--author', 'someone'), /Changes the gates:\*\* `\.github\/workflows\/ci\.yml`/, 'anyone else');

  git('switch', '-q', '-c', 'gates', 'main');
  write('.githooks/pre-push', '#!/bin/sh\n');
  write('package.json', pkg({ test: 'true' }, { a: '1' }));
  write('docs/specs/x.md', '# x\n');
  git('add', '.');
  git('commit', '-q', '-m', 'gates');
  const out = print();
  assert.match(out, /Changes the gates:\*\* `\.githooks\/pre-push`, `package\.json \(scripts\)`/);
  assert.match(out, /A spec or plan:\*\* `docs\/specs\/x\.md`/);
  assert.match(out, /run `\/review 3` in a fresh session and wait for its approve/);
});

test('release without a release workflow does nothing', () => {
  const res = spawnSync(process.execPath, [script, 'release', '--branch', 'main', '--release-workflow', '/nonexistent/release.yml'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /No release workflow/);
});
