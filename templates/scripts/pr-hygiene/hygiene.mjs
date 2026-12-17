// PR shape: a conventional title (it becomes the squash-commit title), exactly one kind of
// issue link, the template's headings, filled sections, and no AI attribution line.
// Dependabot PRs are checked for the title only. The commit-msg hook runs the attribution
// check on every commit message (`--commit-msg-file`).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TITLE_RE = /^(feat|fix|chore|docs|refactor|perf|test|ci|build|revert)(\([a-z0-9._/-]+\))?!?: \S.*$/;
const HEADINGS = [
  'What changed',
  'Decided without asking',
  'How to test by hand',
  'Evidence',
  'Tests changed',
  'Docs',
  'Risk nearby',
];
const MUST_BE_FILLED = ['Decided without asking', 'How to test by hand', 'Evidence', 'Tests changed', 'Docs'];
const CLOSES_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) +#\d+/i;
const REFS_RE = /\brefs? +#\d+/i;
const NO_ISSUE_RE = /^\s*no[ -]issue\s*\.?\s*$/im;
// A list marker alone on a line is a template stub, not content.
const MARKER_ONLY_RE = /^\s*(?:[-*]|\d+\.)?\s*$/;
const DEPENDABOT_BODY_RE = /^\s*(?:Bumps |Updates the requirements on )/m;
// A tool's signature on the human's work: the trailers and footers a harness adds to a commit
// or a PR. Named lines only, so prose about a model ("the Claude API client") passes, and
// never inside code, so a PR may still quote one. A co-author is refused by the tool's name
// or address; `cursoragent` and `devin ai` rather than the bare words, which are people's
// names too.
const ATTRIBUTION_RES = [
  /^[ \t]*co-authored-by:.*\b(?:claude|anthropic|copilot|openai|chatgpt|codex|gemini|aider|cursoragent|devin[- ]ai)\b.*$/im,
  /^[ \t]*claude-session:.*$/im,
  /^.*(?<![a-z])generated (?:with|by) \[?claude code\b.*$/im,
  /^.*\u{1F916}.*$/mu,
  /^.*\bclaude\.ai\/code\/session_.*$/im,
  /^[ \t]*requested[- ]by:.*$/im,
];

// Fenced code blocks and inline code spans: a pasted log that says "resolves #9" is not
// the PR's issue link (GitHub ignores keywords in code too).
export function withoutCode(text) {
  return String(text ?? '')
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '')
    .replace(/(`+)[^`\n][\s\S]*?\1/g, '');
}

// The first AI attribution line of a text, or null.
export function attributionLine(text) {
  const clean = withoutCode(String(text ?? '').replace(/\r\n?/g, '\n'));
  for (const re of ATTRIBUTION_RES) {
    const found = re.exec(clean);
    if (found) return found[0].trim();
  }
  return null;
}

// A commit message as git will store it: an editor's comment lines and, under
// `git commit -v`, the diff below the scissors line are not part of it.
export function commitMessage(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n');
  const scissors = text.search(/^# -{10,} >8 -{10,}$/m);
  return (scissors === -1 ? text : text.slice(0, scissors))
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n');
}

// Section name (lower case: `## What Changed` is the same section) -> trimmed content;
// headings inside fenced code blocks do not count.
function parseSections(body) {
  const sections = new Map();
  let current = null;
  let fenced = false;
  const preamble = [];
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1].toLowerCase();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    (current === null ? preamble : sections.get(current)).push(line);
  }
  const trimmed = new Map();
  for (const [name, lines] of sections) trimmed.set(name, lines.join('\n').trim());
  return { sections: trimmed, preamble: preamble.join('\n') };
}

export function check({ title, body, author }) {
  const problems = [];
  const titleText = String(title ?? '').trim();
  if (!TITLE_RE.test(titleText)) {
    problems.push(
      `PR title must be a conventional commit (it becomes the squash-commit title), e.g. "feat(feed): ..." — got "${titleText}"`,
    );
  }

  const text = String(body ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '');
  // The exemption is keyed on the PR author too: a title and body are anyone's to imitate.
  if (
    author === 'dependabot[bot]' &&
    DEPENDABOT_BODY_RE.test(text) &&
    /^(?:chore|build)\(deps(?:-dev)?\)/.test(titleText)
  ) {
    return { ok: problems.length === 0, problems };
  }

  // Read with the HTML comments opened up: a signature hidden in one is still a signature.
  const signed = attributionLine(titleText) ?? attributionLine(String(body ?? '').replace(/<!--|-->/g, '\n'));
  if (signed) {
    problems.push(`PR carries an AI attribution line ("${signed}"): remove it, a PR never names the tool that wrote it`);
  }

  const { sections } = parseSections(text);

  const linkText = withoutCode(text);
  const kinds = [CLOSES_RE, REFS_RE, NO_ISSUE_RE].filter((re) => re.test(linkText)).length;
  if (kinds === 0) {
    problems.push('PR body must link its issue: "Closes #<n>", "Refs #<n>" or "No issue"');
  } else if (kinds > 1) {
    problems.push(
      'PR body must carry exactly one kind of issue link: "Closes #<n>", "Refs #<n>" or "No issue"',
    );
  }

  const section = (heading) => sections.get(heading.toLowerCase());
  for (const heading of HEADINGS) {
    if (section(heading) === undefined) problems.push(`PR body is missing the section "## ${heading}"`);
  }
  for (const heading of MUST_BE_FILLED) {
    if (section(heading) !== undefined && section(heading).split('\n').every((line) => MARKER_ONLY_RE.test(line))) {
      problems.push(`PR body section "## ${heading}" is empty`);
    }
  }

  const docs = section('Docs');
  if (docs) {
    const first = docs.split('\n').find((line) => line.trim() !== '').trim();
    const bullets = /^[*-] \S/.test(first);
    const none = /^docs:\s*none\s*[—–-]+\s*\S.{2,}$/i.test(first);
    if (!bullets && !none) {
      problems.push(
        'PR body section "## Docs" must be "* <file> — <what changed>" bullets ("-" works too) or "Docs: none — <reason>"',
      );
    }
  }

  return { ok: problems.length === 0, problems };
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) break;
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (args['commit-msg-file']) {
    const signed = attributionLine(commitMessage(readFileSync(args['commit-msg-file'], 'utf8')));
    if (!signed) return 0;
    console.error(`commit-msg: the message carries an AI attribution line ("${signed}").`);
    console.error('commit-msg: remove it and commit again: a commit never names the tool that wrote it.');
    return 1;
  }
  if (!args['title-file'] || !args['body-file']) {
    console.error('usage: hygiene.mjs --title-file <file> --body-file <file> [--author <login>]');
    console.error('       hygiene.mjs --commit-msg-file <file>');
    return 1;
  }
  const result = check({
    title: readFileSync(args['title-file'], 'utf8'),
    body: readFileSync(args['body-file'], 'utf8'),
    author: args.author,
  });
  for (const problem of result.problems) console.error(`::error::${problem}`);
  if (result.ok) console.log('PR title and body are well-formed.');
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
