// A PR that changes a protected path (a gate, or the rules that define the gates) must explain
// the change in a non-empty `## Gates changed` section of its body. `checks` runs the PR's own
// ci.yml, so a PR can drop a step and stay green; this rule runs from the default branch, where
// the PR cannot edit it.
//
// The protected paths live in protected.json next to this file: `prefixes` (the start of a
// path), `files` (whole paths), `patterns` (regular expressions over the whole path, for
// config files whose name varies: `vitest.config.mts`, `eslint.config.js`) and `json`
// (a JSON file and the top-level keys of it that are gates: `package.json`'s `scripts`
// holds the gate's commands, while its dependencies change with every task). The playbook
// ships the gates every adopter has; a project adds its own to that file, which is itself
// protected.
//
// Dependabot is exempt for `.github/workflows/**` only: it bumps action pins there and cannot
// write a body section. Any other protected path it touches still needs the section.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CONFIG_URL = new URL('./protected.json', import.meta.url);
const DEPENDABOT = 'dependabot[bot]';

export function loadConfig(url = CONFIG_URL) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(url, 'utf8'));
  } catch (error) {
    // Fail closed, but say which file: the CLI exits non-zero either way.
    throw new Error(`gates-changed: cannot read the protected paths from ${url.pathname}: ${error.message}`);
  }
  const { prefixes = [], files = [], patterns = [], json = {} } = parsed;
  let regexps;
  try {
    regexps = patterns.map((pattern) => new RegExp(pattern));
  } catch (error) {
    throw new Error(`gates-changed: a pattern in ${url.pathname} is not a regular expression: ${error.message}`);
  }
  return { prefixes, files: new Set(files), patterns: regexps, json };
}

let shipped;
const shippedConfig = () => (shipped ??= loadConfig());

export function isProtectedPath(path, config = shippedConfig()) {
  return (
    config.files.has(path) ||
    config.prefixes.some((prefix) => path.startsWith(prefix)) ||
    (config.patterns ?? []).some((re) => re.test(path))
  );
}

// The gate keys of a `json` entry that differ between the two versions of the file
// (`versions(path)` gives { base, head }, null where the file is missing). Fails closed: no
// way to read the versions, or a version that does not parse, counts as every key changed.
function changedKeys(path, keys, versions) {
  if (!versions) return keys;
  let base;
  let head;
  try {
    const { base: b, head: h } = versions(path);
    base = b === null ? {} : JSON.parse(b);
    head = h === null ? {} : JSON.parse(h);
  } catch {
    return keys;
  }
  return keys.filter((key) => JSON.stringify(base?.[key]) !== JSON.stringify(head?.[key]));
}

function isExplained(body) {
  // Comments go first: the PR template carries the heading inside one until the author
  // moves it out, and a heading still in a comment is not a section.
  const lines = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+gates changed\s*$/i.test(line));
  if (start === -1) return false;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  const text = (end === -1 ? rest : rest.slice(0, end))
    .join('\n')
    .trim();
  const bare = text.replace(/^[\s\-*`_]+|[\s.`_]+$/g, '').toLowerCase();
  return bare !== '' && bare !== 'none' && bare !== 'n/a';
}

export function check({ files, body, author, config = shippedConfig(), versions }) {
  const dependabot = author === DEPENDABOT;
  const touched = [];
  for (const file of files) {
    if (isProtectedPath(file, config)) {
      if (!(dependabot && file.startsWith('.github/workflows/'))) touched.push(file);
      continue;
    }
    const keys = config.json?.[file];
    if (!keys) continue;
    const changed = changedKeys(file, keys, versions);
    if (changed.length) touched.push(`${file} (${changed.join(', ')})`);
  }
  const ok = touched.length === 0 || isExplained(body);
  const message = ok
    ? ''
    : `This PR changes protected paths:\n${touched.map((p) => `  ${p}`).join('\n')}\n` +
      'Add a non-empty "## Gates changed" section to the PR body that explains the change.';
  return { ok, touched, message };
}

function git(args) {
  const res = spawnSync('git', ['-c', 'core.quotepath=off', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout;
}

// A file as stored at a revision, no filters; null where it does not exist.
function blob(rev, path) {
  const res = spawnSync('git', ['cat-file', 'blob', `${rev}:${path}`], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return res.status === 0 ? res.stdout : null;
}

// The diff `check` reads: the files between base and head, and each file's two versions.
// --no-renames: a move out of a protected path must list the path it left. -z: a path with a
// quote or a non-ASCII name comes through as it is, not C-quoted. The repository under
// analysis is data: no external diff drivers or textconv filters.
export function diffInput({ base, head }) {
  const files = git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', `${base}...${head}`])
    .split('\0')
    .filter(Boolean);
  const mergeBase = git(['merge-base', base, head]).trim();
  return { files, versions: (path) => ({ base: blob(mergeBase, path), head: blob(head, path) }) };
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) break;
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!args.base || !args.head || !args['body-file']) {
    console.error('usage: gates.mjs --base <ref> --head <ref> --body-file <file> [--author <login>]');
    return 1;
  }
  let result;
  try {
    const input = diffInput({ base: args.base, head: args.head });
    result = check({ ...input, body: readFileSync(args['body-file'], 'utf8'), author: args.author });
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  if (!result.ok) console.error(result.message);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
