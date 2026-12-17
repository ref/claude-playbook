// A plain-words summary for the human, written by a script from the diff, without a model.
//
//   pr       In pr-gates: one comment on the PR, rewritten on every run. It says whether the
//            PR changes the database, deletes data, weakens an existing test, touches a
//            path `AGENTS.md` "Risky paths" lists, changes a gate (a protected path) or adds
//            a spec or plan, and what the human does about it. The last two need a
//            reviewer's approve before the merge, whatever else the PR is.
//   release  In feature-merge after a merge, and in release.yml after a release, where the
//            project has a release workflow: the open issue labelled `next-release` lists
//            the PRs merged since the last release with those flags (read back from each
//            PR's comment), and what to do before pressing Release.
//
// The flags come from the diff, not from a list someone keeps: a migration file, an added
// line that deletes rows (SQL, or an ORM call on a database handle), a test that
// test-integrity finds weakened. The project's own list in `AGENTS.md` "Risky paths" adds
// areas the diff cannot reveal (auth, payments, mail to real users).
//
// The diff, the title and the body are untrusted: they are only read, and anything quoted
// back is cut to one line and put in code spans, so it cannot ping anyone or inject markup.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { check as checkGates, diffInput } from '../gates-changed/gates.mjs';
import { analyze, isTestPath, testsChangedSection } from '../test-integrity/integrity.mjs';

export const PR_MARKER = '<!-- pr-summary ';
export const ISSUE_LABEL = 'next-release';
export const ISSUE_TITLE = 'Next release';
const ISSUE_MARKER = '<!-- next-release -->';
const BOT = 'github-actions[bot]';

// ── What the diff says ─────────────────────────────────────────────────────────────

// A migration, wherever the project's tool keeps them (drizzle/, prisma/migrations/,
// migrations/, db/migrate/, alembic/versions/), or any SQL file. Drizzle's `meta/`
// snapshots change with every migration and are not one themselves.
const MIGRATION_DIR_RE = /(^|\/)(migrations?|migrate|drizzle|alembic\/versions)\//i;
export const isMigration = (path) =>
  ((MIGRATION_DIR_RE.test(path) && !/(^|\/)meta\//.test(path)) || /\.sql$/i.test(path)) && !isTestPath(path);

// Files whose lines are never code that runs against a database.
const NOT_CODE_RE = /\.(mdx?|txt|json|lock|snap|svg|csv)$|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/i;

// SQL that removes rows or columns: upper case in code (a string with a query), any case in
// a `.sql` file. `TRUNCATE` needs a table after it, so the word "TRUNCATED" is not one.
const SQL_SOURCES = [
  String.raw`\bDELETE\s+FROM\b`,
  String.raw`\bTRUNCATE\s+(?:TABLE\s+)?["'\x60\w]`,
  String.raw`\bDROP\s+(?:TABLE|COLUMN|SCHEMA|DATABASE)\b`,
];
const SQL_DELETE = new RegExp(SQL_SOURCES.join('|'));
const SQL_DELETE_ANY_CASE = new RegExp(SQL_SOURCES.join('|'), 'i');
// An ORM delete: the bulk methods by name; `.delete(` only on a database handle (`db.`,
// `tx.`, `prisma.track.`, a repository), at the start of a line (drizzle's chained
// `.delete(table)`) or after a call (`.from('t').delete()`). `cache.delete(key)` on a Map
// is not one. Sequelize's `destroy` takes an options object; a stream's `destroy()` does not.
const ORM_DELETE =
  /\.(?:deleteMany|deleteOne|deleteFrom|bulkDelete|truncate)\s*\(|\.destroy\s*\(\s*\{|(?:^\s*|\)\s*|\b(?:db|tx|trx|database|prisma(?:\.\w+)?|knex|supabase|client|conn|connection|pool|em|manager|repo\w*|repository)\s*)\.delete\s*\(/;
const COMMENT_RE = /^\s*(?:\/\/|\/\*|\*|#|--)/;

export function deletesData(line, path) {
  if (COMMENT_RE.test(line)) return false;
  if (/\.sql$/i.test(path)) return SQL_DELETE_ANY_CASE.test(line);
  return SQL_DELETE.test(line) || ORM_DELETE.test(line);
}

function unquote(path) {
  if (!path.startsWith('"')) return path;
  try {
    return JSON.parse(path);
  } catch {
    return path.slice(1, -1);
  }
}

// `git diff` output → [{ path, oldPath, added: [line] }]. `path` is null for a deleted file,
// `oldPath` null for a new one.
export function parsePatch(text) {
  const files = [];
  let file = null;
  let inHunk = false;
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      file = { path: m ? m[2] : null, oldPath: m ? m[1] : null, added: [] };
      files.push(file);
      inHunk = false;
    } else if (!file) {
      continue;
    } else if (line.startsWith('@@')) {
      inHunk = true;
    } else if (inHunk) {
      if (line.startsWith('+')) file.added.push(line.slice(1));
    } else if (line.startsWith('--- ')) {
      const p = unquote(line.slice(4));
      file.oldPath = p === '/dev/null' ? null : p.replace(/^a\//, '');
    } else if (line.startsWith('+++ ')) {
      const p = unquote(line.slice(4));
      file.path = p === '/dev/null' ? null : p.replace(/^b\//, '');
    }
  }
  return files;
}

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A path without a wildcard names a file, or a directory and everything under it.
  return new RegExp(`^${re.replace(/\/$/, '')}${/[*?]/.test(glob) ? '' : '(?:/.*)?'}$`);
}

// The paths `AGENTS.md` "Risky paths" lists: the code spans on its bullet lines (and their
// indented continuations), as globs. The paragraph above the bullets is prose.
export function riskyPaths(agentsMd) {
  const lines = String(agentsMd ?? '').split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+risky paths\b/i.test(line));
  if (start === -1) return [];
  const globs = [];
  let inList = false;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (/^\s*[-*]\s/.test(line)) inList = true;
    else if (!/^\s{2,}\S/.test(line)) inList = false;
    if (!inList) continue;
    for (const [, token] of line.matchAll(/`([^`\s]+)`/g)) {
      if (!token.startsWith('/')) globs.push({ glob: token, re: globToRegExp(token) });
    }
  }
  return globs;
}

const ASSERT_WORDS = {
  'deleted-test-file': () => 'deleted',
  'skip-marker-added': () => 'a test switched off',
  'assertions-removed': (d) => `${d} check${d === '1' ? '' : 's'} removed`,
  'assertions-weakened': (d) => `${d} check${d === '1' ? '' : 's'} made weaker`,
};

// A spec or a plan: its PR is reviewed before the merge (`AGENTS.md` "Reviewer protocol").
const SPEC_RE = /^docs\/(specs|plans)\//;

// The flags: [{ kind, files: [{ path, example? }] }], in the order the summary shows them.
// `integrity` is test-integrity's result for the same diff, `globs` from riskyPaths(),
// `gates` the protected paths the diff touches (gates-changed's `touched`).
export function risks({ files, integrity, globs = [], gates = [] }) {
  const flags = [];
  const path = (f) => f.path ?? f.oldPath;
  const database = files.filter((f) => isMigration(path(f))).map((f) => ({ path: path(f) }));
  if (database.length) flags.push({ kind: 'database', files: database });

  const deletes = [];
  for (const f of files) {
    if (!f.path || isTestPath(f.path) || NOT_CODE_RE.test(f.path)) continue;
    const hit = f.added.find((line) => deletesData(line, f.path));
    if (hit !== undefined) deletes.push({ path: f.path, example: hit.trim() });
  }
  if (deletes.length) flags.push({ kind: 'deletes', files: deletes });

  // A test is not the risky code itself, and the migration folder is the database flag's.
  const risky = files
    .filter((f) => !isTestPath(path(f)) && !MIGRATION_DIR_RE.test(path(f)) && !isMigration(path(f)))
    .filter((f) => globs.some(({ re }) => re.test(path(f)) || (f.oldPath && re.test(f.oldPath))))
    .map((f) => ({ path: path(f) }));
  if (risky.length) flags.push({ kind: 'risky', files: risky });

  const tests = (integrity?.items ?? []).map((item) => ({
    path: item.path,
    example: (ASSERT_WORDS[item.kind] ?? (() => item.kind))(item.detail),
  }));
  if (tests.length) flags.push({ kind: 'tests', files: tests });

  if (gates.length) flags.push({ kind: 'gates', files: gates.map((p) => ({ path: p })) });
  const specs = files.filter((f) => SPEC_RE.test(path(f)) || (f.oldPath && SPEC_RE.test(f.oldPath))).map((f) => ({ path: path(f) }));
  if (specs.length) flags.push({ kind: 'spec', files: specs });
  return flags;
}

// ── Rendering ──────────────────────────────────────────────────────────────────────

const WHAT = {
  database: 'changes the database',
  deletes: 'deletes data',
  risky: 'touches a risky area',
  tests: 'weakens existing tests',
};

// Untrusted text as one code span: one line, no backticks, at most `max` characters.
function code(text, max = 100) {
  let s = String(text).replace(/[\r\n\t]+/g, ' ').replace(/`/g, "'").trim();
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  return `\`${s}\``;
}

// Untrusted prose: one line, no markup, no mentions.
function plain(text, max = 300) {
  let s = String(text)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[<>`*_[\]\\|]/g, '')
    .replace(/@/g, '@\u200b')
    .trim();
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  return s;
}

// `example`: 'code' shows each file's example as code, 'text' as it is (the script wrote it).
function fileList(files, example, max = 5) {
  const show = (f) => {
    if (!example || !f.example) return code(f.path);
    return `${code(f.path)} (${example === 'code' ? code(f.example, 80) : f.example})`;
  };
  const more = files.length - max;
  return files.slice(0, max).map(show).join(', ') + (more > 0 ? `, and ${more} more` : '');
}

// The JSON the release issue reads back, inside an HTML comment that nothing can close early.
const encode = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

export function prComment({ flags, release, number, testsReason = '' }) {
  const has = (kind) => flags.some((f) => f.kind === kind);
  const data = has('database') || has('deletes');
  const lines = [`${PR_MARKER}${encode({ v: 1, flags: flags.map((f) => ({ kind: f.kind, files: f.files.slice(0, 20).map((x) => x.path) })) })} -->`];

  if (flags.length === 0) {
    lines.push(
      '**Risk: normal.** Nothing here changes the database, deletes data, weakens a test, touches a risky area or a gate, or adds a spec or plan.',
      '',
      '**What you do:** test by hand (the PR\'s "How to test by hand"), then merge.',
    );
  } else {
    const approve = has('gates') || has('spec');
    const headline = data ? 'user data' : has('risky') || approve ? 'needs a review' : 'weakened tests';
    lines.push(`**Risk: ${headline}.**`, '');
    for (const flag of flags) {
      if (flag.kind === 'database') lines.push(`- **Changes the database:** ${fileList(flag.files)}.`);
      if (flag.kind === 'deletes') lines.push(`- **Deletes data:** ${fileList(flag.files, 'code')}.`);
      if (flag.kind === 'risky') lines.push(`- **Touches a risky area** (\`AGENTS.md\` "Risky paths"): ${fileList(flag.files)}.`);
      if (flag.kind === 'gates') lines.push(`- **Changes the gates:** ${fileList(flag.files)}.`);
      if (flag.kind === 'spec') lines.push(`- **A spec or plan:** ${fileList(flag.files)}.`);
      if (flag.kind === 'tests') {
        lines.push(`- **Weakens existing tests:** ${fileList(flag.files, 'text')}.`);
        lines.push(
          testsReason
            ? `  The PR's reason: ${plain(testsReason)}`
            : '  The PR gives no reason under "Tests changed": pr-gates stays red until it does.',
        );
      }
    }
    // With a release workflow, the data steps wait for the release; without one, a merge
    // reaches users at once, so they come before it. A gate or a spec waits for an approve
    // before the merge either way. A migration is risky (`AGENTS.md` "Risky paths"): it is
    // reviewed like a deletion.
    const review = data || has('risky');
    const reviewPr = `run \`/review ${number}\` in a fresh session and wait for its approve`;
    const beforeMerge = [];
    const beforeRelease = [];
    if (data) (release ? beforeRelease : beforeMerge).push('take a backup of the database by hand');
    if (review) (release ? beforeRelease : beforeMerge).push(release ? 'run `/review release` in a fresh session' : reviewPr);
    if (approve && !beforeMerge.includes(reviewPr)) beforeMerge.push(reviewPr);
    lines.push('');
    if (has('tests')) lines.push('**Read the reason above.** If it does not make sense to you, ask the agent before merging.', '');
    const shipsLater = beforeRelease.length ? ` Before the release that ships it: ${beforeRelease.join(', and ')}.` : '';
    if (beforeMerge.length) {
      const atOnce = !release && (data || review) ? ' (a merge reaches users at once)' : '';
      lines.push(`**What you do:** before you merge${atOnce}: ${beforeMerge.join(', and ')}. Then test by hand and merge.${shipsLater}`);
    } else if (beforeRelease.length) {
      lines.push(`**What you do:** test by hand and merge as usual.${shipsLater}`);
    } else {
      lines.push('**What you do:** test by hand (the PR\'s "How to test by hand"), then merge.');
    }
  }
  lines.push('', '<sub>Written by pr-gates from the diff, without a model. Rewritten on every push.</sub>');
  return lines.join('\n');
}

// The flags a PR comment carries, or null when it is not a summary.
export function readFlags(body) {
  const text = String(body ?? '');
  if (!text.startsWith(PR_MARKER)) return null;
  const end = text.indexOf(' -->');
  try {
    const parsed = JSON.parse(text.slice(PR_MARKER.length, end));
    return Array.isArray(parsed.flags) ? parsed.flags : null;
  } catch {
    return null;
  }
}

// `entries`: newest first, [{ number | null, sha, title, flags | null }]; `flags` null means
// neither the PR's summary comment nor its merged commit could be read. `tag`: the last release, or null before the first one.
export function releaseIssueBody({ tag, entries, limited = false }) {
  const lines = [ISSUE_MARKER];
  if (entries.length === 0) {
    lines.push(`**Nothing merged since ${code(tag ?? 'the start')}.** Nothing to release.`);
  } else {
    const since = tag ? `since ${code(tag)}` : 'so far (no release yet)';
    lines.push(`**${entries.length} PR${entries.length === 1 ? '' : 's'} merged ${since}**${limited ? ', the newest shown' : ''}, not released yet.`);
    const ref = (e) => (e.number ? `#${e.number}` : code(e.sha.slice(0, 7)));
    const why = (kinds) => (e) => {
      const hit = (e.flags ?? []).filter((f) => kinds.includes(f.kind)).map((f) => WHAT[f.kind]);
      return hit.length ? `${ref(e)} ${hit.join(', ')}` : null;
    };
    const backup = entries.map(why(['database', 'deletes'])).filter(Boolean);
    const review = entries.map(why(['database', 'deletes', 'risky'])).filter(Boolean);
    const unknown = entries.filter((e) => e.flags === null).map(ref);
    lines.push('');
    if (backup.length + review.length + unknown.length === 0) {
      lines.push('**Nothing flagged.** Release when your hand tests are done.');
    } else {
      lines.push('**Before you press Release:**');
      if (backup.length) lines.push(`- Take a backup of the database by hand: ${backup.join('; ')}.`);
      if (review.length) lines.push(`- Run \`/review release\` in a fresh session: ${review.join('; ')}.`);
      if (unknown.length) lines.push(`- Could not read ${unknown.join(', ')}: run \`/review release\` to be safe.`);
    }
    lines.push('', '**Merged:**');
    for (const e of entries) {
      const kinds = (e.flags ?? []).map((f) => WHAT[f.kind]).filter(Boolean);
      const note = e.flags === null ? ' — not read' : kinds.length ? ` — **${kinds.join(', ')}**` : '';
      lines.push(`- ${ref(e)} ${plain(e.title, 120)}${note}`);
    }
  }
  lines.push('', '<sub>A script rewrites this after every merge and every release, without a model. Do not edit it by hand.</sub>');
  return lines.join('\n');
}

// ── Writing to GitHub ──────────────────────────────────────────────────────────────

// Creates the PR's summary comment, or rewrites the one already there.
export function upsertPrComment({ github, number, comment }) {
  const mine = github.prComments(number).filter((c) => c.user === BOT && c.body.startsWith(PR_MARKER));
  const last = mine.at(-1);
  if (!last) return github.addComment(number, comment), 'created';
  if (last.body === comment) return 'unchanged';
  github.editComment(last.id, comment);
  return 'updated';
}

const prNumberOf = (message) => {
  const m = /\(#(\d+)\)\s*$/.exec(String(message).split('\n')[0]);
  return m ? Number(m[1]) : null;
};

// A merged commit as parsePatch() gives a file, from the commits API (whose `patch` holds
// the hunks only; a binary or huge file has none).
export function filesFromApi(apiFiles) {
  return apiFiles.map((f) => ({
    path: f.status === 'removed' ? null : f.filename,
    oldPath: f.status === 'added' ? null : (f.previous_filename ?? f.filename),
    added: String(f.patch ?? '')
      .split('\n')
      .filter((line) => line.startsWith('+'))
      .map((line) => line.slice(1)),
  }));
}

// Each merged PR's flags come from its summary comment, which also knows about weakened
// tests. A PR without one (merged before the adoption, or its check failed) and a commit
// pushed without a PR are read from the merged commit instead; null when even that fails.
export function buildReleaseIssue({ github, state, globs = [] }) {
  const { commits, limited } = github.commitsSince(state.tag, state.head);
  const entries = commits.map(({ sha, message }) => {
    const number = prNumberOf(message);
    const title = String(message).split('\n')[0].replace(/\s*\(#\d+\)\s*$/, '');
    let flags = null;
    if (number) {
      const summary = github.prComments(number).filter((c) => c.user === BOT && c.body.startsWith(PR_MARKER)).at(-1);
      flags = summary ? readFlags(summary.body) : null;
    }
    if (flags === null) {
      try {
        flags = risks({ files: filesFromApi(github.commitFiles(sha)), globs }).map((f) => ({ kind: f.kind, files: f.files.map((x) => x.path) }));
      } catch {
        flags = null;
      }
    }
    return { number, sha, title, flags };
  });
  return releaseIssueBody({ tag: state.tag, entries, limited });
}

function upsertIssue({ github, body, log }) {
  const open = github.labelledIssues(ISSUE_LABEL).sort((a, b) => a.number - b.number);
  if (open.length === 0) {
    github.ensureLabel(ISSUE_LABEL);
    const number = github.createIssue(ISSUE_TITLE, body, ISSUE_LABEL);
    log(`Created #${number}.`);
    try {
      github.pin(number);
    } catch (error) {
      log(`::warning::Could not pin #${number} (${error.message}); pin it by hand once.`);
    }
    return;
  }
  const [issue, ...extra] = open;
  if (issue.body !== body) github.editIssue(issue.number, body);
  log(`Rewrote #${issue.number}.`);
  // Two first runs at once can each create one: keep the oldest.
  for (const dup of extra) github.closeIssue(dup.number, `A copy of #${issue.number}.`);
}

// Rewrites the issue from scratch, then reads the trunk and the last release again after a
// pause: a run that started earlier may have written an older list over this one, and the
// run that sees the newer state writes again.
export async function runRelease({ github, sleep, log, branch, globs = [], attempts = 5, pauseMs = 10_000 }) {
  let state = github.state(branch);
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    upsertIssue({ github, body: buildReleaseIssue({ github, state, globs }), log });
    await sleep(pauseMs);
    const now = github.state(branch);
    if (now.head === state.head && now.tag === state.tag) return 0;
    state = now;
  }
  log('::warning::The trunk kept moving; the next merge rewrites the issue again.');
  return 0;
}

// ── The command line ───────────────────────────────────────────────────────────────

function run(cmd, args, input) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) {
    const error = new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed: ${res.stderr.trim()}`);
    error.stderr = res.stderr;
    throw error;
  }
  return res.stdout;
}

const jsonLines = (text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line));

function githubFor(repo) {
  const api = (args, input) => run('gh', ['api', ...args], input);
  return {
    prComments: (n) => jsonLines(api([`repos/${repo}/issues/${n}/comments`, '--paginate', '--jq', '.[] | {id, user: .user.login, body}'])),
    addComment: (n, body) => api(['-X', 'POST', `repos/${repo}/issues/${n}/comments`, '--input', '-'], JSON.stringify({ body })),
    editComment: (id, body) => api(['-X', 'PATCH', `repos/${repo}/issues/comments/${id}`, '--input', '-'], JSON.stringify({ body })),
    state: (branch) => {
      const head = api([`repos/${repo}/commits/${branch}`, '--jq', '.sha']).trim();
      let tag = null;
      try {
        tag = api([`repos/${repo}/releases/latest`, '--jq', '.tag_name']).trim() || null;
      } catch (error) {
        if (!/HTTP 404/.test(error.stderr ?? '')) throw error;
      }
      return { head, tag };
    },
    commitsSince: (tag, head) => {
      const jq = '.commits[] | {sha, message: .commit.message}';
      if (tag) return { commits: jsonLines(api([`repos/${repo}/compare/${tag}...${head}?per_page=100`, '--paginate', '--jq', jq])).reverse(), limited: false };
      const commits = jsonLines(api([`repos/${repo}/commits?sha=${head}&per_page=30`, '--jq', '.[] | {sha, message: .commit.message}']));
      return { commits, limited: commits.length === 30 };
    },
    commitFiles: (sha) => jsonLines(api([`repos/${repo}/commits/${sha}`, '--paginate', '--jq', '.files[] | {filename, previous_filename, status, patch}'])),
    labelledIssues: (label) => JSON.parse(run('gh', ['issue', 'list', '--repo', repo, '--label', label, '--state', 'open', '--json', 'number,body', '--limit', '10'])),
    ensureLabel: (label) => run('gh', ['label', 'create', label, '--repo', repo, '--color', '0E8A16', '--description', 'What the next release ships (written by a script)', '--force']),
    createIssue: (title, body, label) => Number(/\/issues\/(\d+)/.exec(run('gh', ['issue', 'create', '--repo', repo, '--title', title, '--label', label, '--body-file', '-'], body))[1]),
    editIssue: (n, body) => run('gh', ['issue', 'edit', String(n), '--repo', repo, '--body-file', '-'], body),
    closeIssue: (n, comment) => run('gh', ['issue', 'close', String(n), '--repo', repo, '--comment', comment]),
    pin: (n) => run('gh', ['issue', 'pin', String(n), '--repo', repo]),
  };
}

function parseArgs(argv) {
  const args = { mode: argv[0] };
  for (let i = 1; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    if (key === 'print') args.print = true;
    else args[key] = argv[(i += 1)];
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  const repo = process.env.GH_REPO;
  const release = Boolean(args['release-workflow']) && existsSync(args['release-workflow']);

  if (args.mode === 'pr') {
    if (!args.base || !args.head || !args['body-file'] || !args.pr) {
      console.error('usage: summary.mjs pr --base <ref> --head <ref> --body-file <file> --pr <n> [--author <login>] [--agents <AGENTS.md>] [--release-workflow <release.yml>] [--print]');
      return 1;
    }
    const body = readFileSync(args['body-file'], 'utf8');
    const mergeBase = run('git', ['merge-base', args.base, args.head]).trim();
    const patch = run('git', ['-c', 'core.quotepath=off', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-M', mergeBase, args.head]);
    const globs = args.agents && existsSync(args.agents) ? riskyPaths(readFileSync(args.agents, 'utf8')) : [];
    // The protected paths come from the protected.json next to gates.mjs: in pr-gates, the
    // trunk's copy, which the PR cannot edit.
    const gates = checkGates({ ...diffInput({ base: args.base, head: args.head }), body: '', author: args.author }).touched;
    const flags = risks({ files: parsePatch(patch), integrity: analyze({ base: args.base, head: args.head, body }), globs, gates });
    const comment = prComment({ flags, release, number: args.pr, testsReason: testsChangedSection(body) });
    console.log(comment);
    if (args.print) return 0;
    console.log(`\nComment ${upsertPrComment({ github: githubFor(repo), number: args.pr, comment })}.`);
    return 0;
  }

  if (args.mode === 'release') {
    if (!args.branch) {
      console.error('usage: summary.mjs release --branch <default branch> --release-workflow <release.yml> [--agents <AGENTS.md>] [--print]');
      return 1;
    }
    if (!release) {
      console.log('No release workflow: every merge reaches users at once, so there is no next release to list.');
      return 0;
    }
    const github = githubFor(repo);
    const globs = args.agents && existsSync(args.agents) ? riskyPaths(readFileSync(args.agents, 'utf8')) : [];
    if (args.print) {
      console.log(buildReleaseIssue({ github, state: github.state(args.branch), globs }));
      return 0;
    }
    return runRelease({
      github,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log: (message) => console.log(message),
      branch: args.branch,
      globs,
    });
  }

  console.error('usage: summary.mjs pr|release …');
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
