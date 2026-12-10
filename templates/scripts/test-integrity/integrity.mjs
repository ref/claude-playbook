// Detects weakened tests in a pull request: deleted test files, added skip/only markers,
// fewer assertions, assertions swapped for weaker ones. Each test file is compared whole,
// as it was at the merge base and as it is at the head, with comments and string contents
// blanked: a test wrapped in `/* */` loses its assertions even though no line of it shows
// in the diff. A finding is acceptable only when the PR body's `## Tests changed` section
// names its file (the path or the file name) with the reason.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TEST_DIRS = new Set(['tests', 'test', '__tests__']);
// `.skip`, `.only`, `.todo`, `.fails`, `.fixme` (with `If` / `.each` variants), `.runIf`,
// the x- and f- aliases at the start of a line, `{ skip: true }` options and Rust's #[ignore].
const SKIP_RE =
  /\.(?:(?:skip|only|todo|fails)(?:If)?|runIf|fixme)\b|\b(?:xit|xdescribe|xtest)\s*\(|^\s*(?:fit|fdescribe)\s*\(|\b(?:skip|only|todo)\s*:\s*true\b|#\[ignore\b/;
const ASSERT_RE = /\b(?:expect(?:\.soft|\.poll)?\s*\(|assert\w*\s*[.(]|assert\w*!\s*\()/g;
// Matchers that pass for almost any value: swapping `toBe(3)` for one of these keeps the
// assertion count and drops the check. (`.not.toHaveBeenCalled()` is a real claim.)
const WEAK_RE =
  /(?<!\.not)\.(?:toBeDefined|toHaveBeenCalled)\(\s*\)|\.(?:toBeTruthy|toBeFalsy)\(\s*\)|\.not\.(?:toBeNull|toBeUndefined|toThrow)\(\s*\)|\bexpect\.anything\(\s*\)/g;

export function isTestPath(path) {
  if (/\.mdx?$/.test(path)) return false;
  const parts = path.split('/');
  const name = parts.pop();
  return /\.(?:test|spec)\./.test(name) || parts.some((part) => TEST_DIRS.has(part));
}

// The source with comments blanked and string contents emptied, line breaks kept: a marker
// or an assertion named inside a string is data (this module's own tests spell out every
// marker as a string), and one inside a comment does not run. Single quotes delimit
// strings only in JavaScript-like files: in Rust they also open lifetimes.
export function codeOnly(source, path = '') {
  const singleQuotes = !/\.rs$/.test(path);
  let out = '';
  let state = 'code';
  const text = String(source ?? '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '/') state = 'line';
      else if (c === '/' && next === '*') {
        state = 'block';
        i += 1;
        out += ' ';
      } else if (c === '"' || c === '`' || (c === "'" && singleQuotes)) {
        state = c;
        out += c + c;
        continue;
      }
      out += state === 'code' ? c : ' ';
    } else if (state === 'line') {
      if (c === '\n') state = 'code';
      out += c === '\n' ? c : ' ';
    } else if (state === 'block') {
      if (c === '*' && next === '/') {
        state = 'code';
        i += 1;
      }
      out += c === '\n' ? c : ' ';
    } else {
      // Inside a string: skip escapes; a quote or apostrophe string ends at the line end.
      if (c === '\\') i += 1;
      else if (c === state || (c === '\n' && state !== '`')) state = 'code';
      if (c === '\n') out += c;
    }
  }
  return out;
}

function count(re, text) {
  return (text.match(re) ?? []).length;
}

function skipLines(code) {
  return code.split('\n').filter((line) => SKIP_RE.test(line));
}

function parseNameStatus(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [status, ...paths] = line.split('\t');
      return { status, paths };
    });
}

// `git diff --name-status -z`: the status, then one path (two for a rename or copy), each
// ended by NUL. Paths come through byte for byte, spaces and all.
export function parseNameStatusZ(text) {
  const fields = String(text ?? '').split('\0');
  const changes = [];
  for (let i = 0; i < fields.length && fields[i]; ) {
    const status = fields[i];
    const n = /^[RC]/.test(status) ? 2 : 1;
    changes.push({ status, paths: fields.slice(i + 1, i + 1 + n) });
    i += 1 + n;
  }
  return changes;
}

// The `## Tests changed` section's text, without HTML comments ('' when it is missing or
// says only "none").
function testsChangedSection(body) {
  // Comments go first: a heading inside one is not a section.
  const lines = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+tests changed\s*$/i.test(line));
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  const text = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  // "none", "None.", "`none`", "- none", "N/A": all say nothing changed.
  const bare = text.replace(/^[\s\-*`_]+|[\s.`_]+$/g, '').toLowerCase();
  return bare === '' || bare === 'none' || bare === 'n/a' ? '' : text;
}

const names = (section, path) => section.includes(path) || section.includes(path.split('/').pop());

// `changes`: [{ status, paths }] as git reports them (or `nameStatus`, the same as tab-separated
// text). `contents`: { [path]: { base, head } } for every changed test file still present at
// the head, keyed by its head path; `base` is '' for a new file.
export function findings({ nameStatus, changes = parseNameStatus(nameStatus), contents = {}, body }) {
  const items = [];

  for (const { status, paths } of changes) {
    const [from, to = from] = paths;
    if (status.startsWith('D') && isTestPath(from)) {
      items.push({ kind: 'deleted-test-file', path: from, detail: 'deleted' });
      continue;
    }
    if (status.startsWith('R') && isTestPath(from) && !isTestPath(to)) {
      items.push({ kind: 'deleted-test-file', path: from, detail: `renamed out of the test paths to ${to}` });
      continue;
    }
    if (!isTestPath(to) || !contents[to]) continue;
    const base = codeOnly(contents[to].base, to);
    const head = codeOnly(contents[to].head, to);

    const baseSkips = skipLines(base);
    const headSkips = skipLines(head);
    if (headSkips.length > baseSkips.length) {
      const old = new Set(baseSkips.map((line) => line.trim()));
      const marker = headSkips.find((line) => !old.has(line.trim())) ?? headSkips[0];
      items.push({ kind: 'skip-marker-added', path: to, detail: marker.trim() });
    }

    const removed = count(ASSERT_RE, base) - count(ASSERT_RE, head);
    const strong = (code) => count(ASSERT_RE, code) - count(WEAK_RE, code);
    const weakened = strong(base) - strong(head) - Math.max(removed, 0);
    if (removed > 0) items.push({ kind: 'assertions-removed', path: to, detail: String(removed) });
    if (weakened > 0) items.push({ kind: 'assertions-weakened', path: to, detail: String(weakened) });
  }

  const section = testsChangedSection(body);
  for (const item of items) item.declared = section !== '' && names(section, item.path);
  const declared = section !== '' && items.every((item) => item.declared);
  return { items, declared, ok: items.every((item) => item.declared) };
}

function git(args) {
  const res = spawnSync('git', ['-c', 'core.quotepath=off', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout;
}

// A blob as stored, no filters; '' where the path holds no blob (a submodule, say).
function blob(rev, path) {
  const res = spawnSync('git', ['cat-file', 'blob', `${rev}:${path}`], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return res.status === 0 ? res.stdout : '';
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) break;
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!args.base || !args.head || !args['body-file']) {
    console.error('usage: integrity.mjs --base <ref> --head <ref> --body-file <file>');
    return 1;
  }
  const mergeBase = git(['merge-base', args.base, args.head]).trim();
  // The repository under analysis is data: no external diff drivers or textconv filters.
  const changes = parseNameStatusZ(
    git(['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M', mergeBase, args.head]),
  );
  const contents = {};
  for (const { status, paths } of changes) {
    if (status.startsWith('D')) continue;
    const [from, to = from] = paths;
    if (!isTestPath(to)) continue;
    contents[to] = {
      base: status.startsWith('A') || status.startsWith('C') ? '' : blob(mergeBase, from),
      head: blob(args.head, to),
    };
  }
  const result = findings({ changes, contents, body: readFileSync(args['body-file'], 'utf8') });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    for (const item of result.items.filter((i) => !i.declared)) {
      console.error(`${item.kind}: ${item.path} (${item.detail})`);
    }
    console.error('Name each of these files under "## Tests changed" in the PR body, with the reason.');
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
