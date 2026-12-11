// Detects weakened tests in a pull request: deleted test files, added skip/only markers,
// fewer assertions, assertions swapped for weaker ones. Each test file is compared whole,
// as it was at the merge base and as it is at the head, with comments and string contents
// blanked: a test wrapped in `/* */` loses its assertions even though no line of it shows
// in the diff. A finding is acceptable only when the PR body's `## Tests changed` section
// names its file (the path, or its tail down to the file name, as a word of its own) with
// the reason.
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

// Whether a `/` after the code emitted so far starts a regex literal rather than a division:
// it does where an expression is expected (after an operator or an opening bracket, at the
// start, after an arrow `=>`, or after a keyword such as `return`). Not after `<`: that is
// a JSX closing tag. Not after a postfix `!` (TypeScript's non-null `total! / 2`), `++` or
// `--`: those end an operand, so the `/` divides.
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);
function regexAllowed(out) {
  let j = out.length - 1;
  while (j >= 0 && /\s/.test(out[j])) j -= 1;
  if (j < 0) return true;
  const operand = (k) => k >= 0 && /[\w$)\]]/.test(out[k]);
  if (out[j] === '!' && operand(j - 1)) return false;
  if ('+-'.includes(out[j]) && out[j - 1] === out[j] && operand(j - 2)) return false;
  if (out[j] === '>' && out[j - 1] === '=') return true;
  if ('(,=:[!&|?;{+-*%~^'.includes(out[j])) return true;
  let k = j;
  while (k >= 0 && /[\w$]/.test(out[k])) k -= 1;
  return REGEX_KEYWORDS.has(out.slice(k + 1, j + 1));
}

// The index of the `/` that closes the regex literal opening at `start`, or -1 when the
// line ends first (then it was not a regex). Escapes and `[...]` classes are skipped.
function regexEnd(text, start) {
  let inClass = false;
  for (let j = start + 1; j < text.length; j += 1) {
    const c = text[j];
    if (c === '\n') return -1;
    if (c === '\\') j += 1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return j;
  }
  return -1;
}

// The source with comments blanked and string contents emptied, line breaks kept: a marker
// or an assertion named inside a string is data (this module's own tests spell out every
// marker as a string), and one inside a comment does not run. Single quotes delimit
// strings only in JavaScript-like files: in Rust they also open lifetimes.
export function codeOnly(source, path = '') {
  const rust = path.endsWith('.rs');
  const singleQuotes = !rust;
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
      } else if (c === '/' && !rust && regexAllowed(out)) {
        // A regex literal: its quotes and backticks are not strings. Emptied like a string.
        const end = regexEnd(text, i);
        if (end !== -1) {
          out += '//';
          i = end;
          continue;
        }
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

// Each skip marker in the file as `{ key, line }`: the key is the marker with the test it
// sits on, its title: the first string after the marker on its line, or on the next line
// when a formatter moved the title there; failing both, the next line itself, as with
// Rust's `#[ignore]` above a `fn`. `code` is `codeOnly(source)`, whose lines match the source's.
const TITLE_RE = /(['"`])((?:\\.|(?!\1).)*)\1/;
function skipMarkers(code, source) {
  const lines = String(source ?? '').split('\n');
  const markers = [];
  code.split('\n').forEach((line, n) => {
    const m = line.match(SKIP_RE);
    if (!m) return;
    const src = lines[n] ?? line;
    const at = src.search(SKIP_RE);
    let title = src.slice(Math.max(at, 0)).match(TITLE_RE)?.[2];
    if (title === undefined) {
      const next = lines.slice(n + 1).find((l) => l.trim() && !/^\s*#\[/.test(l)) ?? '';
      title = next.match(TITLE_RE)?.[2] ?? next.trim();
    }
    markers.push({ key: `${m[0].replace(/\s+/g, '')}\u0000${title}`, line: src.trim() });
  });
  return markers;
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
export function testsChangedSection(body) {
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

// Whether the section names `path`: the whole path, or its tail from a `/` (the file name at
// least), standing as a word of its own. A leading `./` and a GitHub link's
// `…/blob/<ref>/` are not part of the path. `data.test.ts` inside `src/lib/data.test.ts` names
// no other `data.test.ts`, and `a.test.ts` inside `data.test.ts` names nothing.
function names(text, path) {
  const section = text
    .replace(/https?:\/\/\S*?\/blob\/[^/\s]+\//g, ' ')
    .replace(/(^|[^\w./@-])\.\//g, '$1');
  const parts = path.split('/');
  for (let k = 0; k < parts.length; k += 1) {
    const tail = parts.slice(k).join('/');
    for (let at = section.indexOf(tail); at !== -1; at = section.indexOf(tail, at + 1)) {
      const before = section[at - 1] ?? '';
      const after = section.slice(at + tail.length, at + tail.length + 2);
      if (!/[\w./@-]/.test(before) && !/^(?:[\w/@-]|\.\w)/.test(after)) return true;
    }
  }
  return false;
}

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

    // Compared per test, not by count: moving `.skip` to another test, or `.skip` turned
    // into `.only`, keeps the count and still changes what runs.
    const left = new Map();
    for (const { key } of skipMarkers(base, contents[to].base)) left.set(key, (left.get(key) ?? 0) + 1);
    const added = skipMarkers(head, contents[to].head).find(({ key }) => {
      if (!left.get(key)) return true;
      left.set(key, left.get(key) - 1);
      return false;
    });
    if (added) items.push({ kind: 'skip-marker-added', path: to, detail: added.line });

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

// The findings for the repository in the working directory, from the merge base of `base`
// and `head` to `head`. pr-summary reads them too.
export function analyze({ base, head, body }) {
  const mergeBase = git(['merge-base', base, head]).trim();
  // The repository under analysis is data: no external diff drivers or textconv filters.
  const changes = parseNameStatusZ(
    git(['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M', mergeBase, head]),
  );
  const contents = {};
  for (const { status, paths } of changes) {
    if (status.startsWith('D')) continue;
    const [from, to = from] = paths;
    if (!isTestPath(to)) continue;
    contents[to] = {
      base: status.startsWith('A') || status.startsWith('C') ? '' : blob(mergeBase, from),
      head: blob(head, to),
    };
  }
  return findings({ changes, contents, body });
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
  const result = analyze({ base: args.base, head: args.head, body: readFileSync(args['body-file'], 'utf8') });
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
