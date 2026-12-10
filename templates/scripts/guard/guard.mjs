#!/usr/bin/env node
// A PreToolUse hook (`.claude/settings.json`): refuses the Bash commands that AGENTS.md
// leaves to the human, so the rule holds even when a session forgets it. Claude Code sends
// the tool call as JSON on stdin; exit 2 blocks the call and shows stderr to the agent.
// Anything it cannot parse is let through: a broken hook must not wedge every session.
//
// The command line is split into simple commands the way a shell does it (quotes, `$(...)`,
// heredocs), and a rule looks at whole words only: any word naming git, gh or a shell starts
// a command to check. A commit message, a PR body or a `grep` that names a forbidden command
// in quotes is one word of text, not the command; a substitution inside double quotes or an
// unquoted heredoc still runs, so it is checked as a command of its own.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Splits `src` from `start` into simple commands, appended to `out` as { words, heredoc }.
// Stops after `closer` (`)` of a `$(`, or a backtick) and returns the index past it.
function parseInto(src, start, closer, out) {
  let i = start;
  let cmd = { words: [], heredoc: '' };
  let word = null;
  let depth = 0;
  const pending = [];
  const add = (s) => {
    word = (word ?? '') + s;
  };
  const endWord = () => {
    if (word !== null) cmd.words.push(word);
    word = null;
  };
  const endCmd = () => {
    endWord();
    if (cmd.words.length) out.push(cmd);
    cmd = { words: [], heredoc: '' };
  };
  const substitution = (from, end) => {
    const inner = [];
    const next = parseInto(src, from, end, inner);
    out.push(...inner);
    return next;
  };
  const readDouble = (from) => {
    let s = '';
    let j = from;
    while (j < src.length && src[j] !== '"') {
      if (src[j] === '\\' && '"\\$`\n'.includes(src[j + 1])) {
        if (src[j + 1] !== '\n') s += src[j + 1];
        j += 2;
      } else if (src[j] === '$' && src[j + 1] === '(' && src[j + 2] !== '(') {
        j = substitution(j + 2, ')');
        s += '$(...)';
      } else if (src[j] === '`') {
        j = substitution(j + 1, '`');
        s += '`...`';
      } else {
        s += src[j];
        j += 1;
      }
    }
    add(s);
    return j + 1;
  };
  const bodySubstitutions = (body) => {
    let j = 0;
    while (j < body.length) {
      if (body[j] === '\\') j += 2;
      else if (body[j] === '$' && body[j + 1] === '(' && body[j + 2] !== '(') j = parseInto(body, j + 2, ')', out);
      else if (body[j] === '`') j = parseInto(body, j + 1, '`', out);
      else j += 1;
    }
  };
  const readHeredocs = (from) => {
    let j = from;
    while (pending.length) {
      const { delim, strip, quoted, target } = pending.shift();
      const lines = [];
      while (j < src.length) {
        const nl = src.indexOf('\n', j);
        const line = src.slice(j, nl === -1 ? src.length : nl);
        j = nl === -1 ? src.length : nl + 1;
        if ((strip ? line.replace(/^\t+/, '') : line) === delim) break;
        lines.push(line);
      }
      const body = `${lines.join('\n')}\n`;
      target.heredoc += body;
      // An unquoted delimiter: bash runs the body's `$(...)` and backticks.
      if (!quoted) bodySubstitutions(body);
    }
    return j;
  };

  while (i < src.length) {
    const c = src[i];
    if (c === closer && depth === 0) {
      endCmd();
      return i + 1;
    }
    if (c === '\\') {
      if (src[i + 1] !== '\n') add(src[i + 1] ?? '');
      i += 2;
    } else if (c === "'") {
      const j = src.indexOf("'", i + 1);
      const end = j === -1 ? src.length : j;
      add(src.slice(i + 1, end));
      i = end + 1;
    } else if (c === '$' && src[i + 1] === "'") {
      let j = i + 2;
      let s = '';
      while (j < src.length && src[j] !== "'") {
        if (src[j] === '\\') {
          s += src[j + 1] ?? '';
          j += 2;
        } else {
          s += src[j];
          j += 1;
        }
      }
      add(s);
      i = j + 1;
    } else if (c === '"') {
      i = readDouble(i + 1);
    } else if (c === '$' && src[i + 1] === '(' && src[i + 2] === '(') {
      // Arithmetic: copied through to the matching `))`.
      let j = i + 3;
      let open = 2;
      while (j < src.length && open > 0) {
        if (src[j] === '(') open += 1;
        else if (src[j] === ')') open -= 1;
        j += 1;
      }
      add(src.slice(i, j));
      i = j;
    } else if (c === '$' && src[i + 1] === '(') {
      i = substitution(i + 2, ')');
      add('$(...)');
    } else if (c === '`') {
      i = substitution(i + 1, '`');
      add('`...`');
    } else if (c === '#' && word === null) {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (c === '\n') {
      endCmd();
      i = readHeredocs(i + 1);
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
      i += 1;
    } else if (c === '&' && (src[i - 1] === '>' || src[i - 1] === '<' || src[i + 1] === '>')) {
      // `2>&1`, `>&2`, `&>`: a redirection, not a separator.
      add(c);
      i += 1;
    } else if (c === '(' || c === ')') {
      depth += c === '(' ? 1 : -1;
      endCmd();
      i += 1;
    } else if (c === '|' && src[i + 1] !== '|' && src[i - 1] !== '|') {
      // A pipe: the next command reads this one's output (`echo ... | bash`).
      cmd.pipe = true;
      endCmd();
      i += 1;
    } else if (c === ';' || c === '&' || c === '|') {
      endCmd();
      i += 1;
    } else if (c === '<' && src[i + 1] === '<' && src[i + 2] === '<') {
      endWord();
      i += 3;
    } else if (c === '<' && src[i + 1] === '<') {
      endWord();
      i += 2;
      const strip = src[i] === '-';
      if (strip) i += 1;
      while (src[i] === ' ' || src[i] === '\t') i += 1;
      let delim = '';
      let quoted = false;
      while (i < src.length && !/[\s;&|()<>]/.test(src[i])) {
        if (src[i] === "'" || src[i] === '"') {
          quoted = true;
          const j = src.indexOf(src[i], i + 1);
          const end = j === -1 ? src.length : j;
          delim += src.slice(i + 1, end);
          i = end + 1;
        } else if (src[i] === '\\') {
          quoted = true;
          delim += src[i + 1] ?? '';
          i += 2;
        } else {
          delim += src[i];
          i += 1;
        }
      }
      pending.push({ delim, strip, quoted, target: cmd });
    } else {
      add(c);
      i += 1;
    }
  }
  endCmd();
  return i;
}

export function parse(line) {
  const out = [];
  parseInto(String(line), 0, null, out);
  return out;
}

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const EXPORTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const base = (word) => word.split('/').pop();

// The command's leading assignments and the rest of its words.
function program(words) {
  let k = 0;
  while (k < words.length && ASSIGN.test(words[k])) k += 1;
  return { assigns: words.slice(0, k), argv: words.slice(k) };
}

// What a shell runs, as script text: the word after a `-c` (alone or in `-lc`, `-ec`), or,
// with no script operand at all, what it reads on stdin (its heredoc, or the command piped
// into it). Null when it runs a script file.
function shellScripts(args, heredoc, piped) {
  const scripts = [];
  let k = 0;
  let runsC = false;
  while (k < args.length && /^[-+]/.test(args[k]) && args[k] !== '-' && args[k] !== '--') {
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(args[k])) runsC = true;
    k += /^[-+]o$/.test(args[k]) ? 2 : 1;
  }
  if (args[k] === '--') k += 1;
  if (runsC) return args.slice(k);
  if (k < args.length && args[k] !== '-' && args[k] !== '/dev/stdin') return scripts;
  if (heredoc) scripts.push(heredoc);
  if (piped) scripts.push(`${piped.words.slice(1).join(' ')}\n${piped.heredoc}`);
  return scripts;
}

const name = (assign) => assign.slice(0, assign.indexOf('='));
const HOOKS_KEY = /^core\.hookspath$/i;
const keepsHooks = (value) => /^["']?\.githooks["']?$/.test(value);

// git's options before the subcommand; the ones that take the next word as a value.
const GIT_VALUE_OPTS = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

function checkGit(args, assigns) {
  const configs = [];
  let k = 0;
  while (k < args.length && args[k].startsWith('-')) {
    const opt = args[k];
    if (opt === '-c' || opt === '--config-env') configs.push([opt, args[k + 1] ?? '']);
    else if (opt.startsWith('--config-env=')) configs.push(['--config-env', opt.slice('--config-env='.length)]);
    else if (/^-c./.test(opt)) configs.push(['-c', opt.slice(2)]);
    k += GIT_VALUE_OPTS.has(opt) ? 2 : 1;
  }
  for (const [opt, value] of configs) {
    const [key, ...rest] = value.split('=');
    if (!HOOKS_KEY.test(key)) continue;
    // `--config-env` names a variable: its value cannot be seen, so it never counts as safe.
    if (opt === '--config-env' || !keepsHooks(rest.join('='))) return 'disarming the pre-push hook (core.hooksPath)';
  }
  const sub = args[k];
  const rest = args.slice(k + 1);
  if (sub === 'push') {
    if (rest.some((a) => /^--force(-with-lease|-if-includes)?(=|$)/.test(a) || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || a.startsWith('+'))) {
      return 'force push';
    }
    if (rest.includes('--no-verify')) return 'bypassing the pre-push hook';
    // A project's own hook overrides follow the playbook's naming (`ALLOW_*`, `SKIP_*`):
    // any such variable set for this push, or exported earlier on the line, is an override.
    if (assigns.some((a) => /^(ALLOW|SKIP)_[A-Z0-9_]+$/.test(name(a)))) {
      return 'a pre-push override (an ALLOW_* or SKIP_* variable)';
    }
  }
  if (sub === 'config') {
    const at = rest.findIndex((a) => HOOKS_KEY.test(a));
    if (at !== -1) {
      if (rest.some((a) => a === '--unset' || a === '--unset-all' || a === 'unset')) {
        return 'disarming the pre-push hook (core.hooksPath)';
      }
      const value = rest[at + 1];
      if (value !== undefined && !value.startsWith('-') && !keepsHooks(value)) {
        return 'disarming the pre-push hook (core.hooksPath)';
      }
    }
  }
  return null;
}

function checkGh(args, heredoc) {
  // `-R owner/repo` / `--repo owner/repo` may stand anywhere, the subcommand included.
  const argv = [];
  for (let k = 0; k < args.length; k += 1) {
    if (args[k] === '-R' || args[k] === '--repo') k += 1;
    else if (!/^(-R.|--repo=)/.test(args[k])) argv.push(args[k]);
  }
  const [group, verb] = argv;
  const rest = argv.slice(2);
  if (group === 'pr' && verb === 'merge') return 'merging a PR or enabling auto-merge';
  if (group === 'pr' && verb === 'review' && rest.some((a) => a === '--approve' || a === '-a')) return 'approving a PR';
  if (group === 'workflow' && verb === 'run') return "starting a workflow by hand (a release is the human's click)";
  if (group === 'api') {
    const text = `${argv.join(' ')}\n${heredoc}`;
    if (/\bpulls\/\d+\/merge\b/.test(text)) return 'merging a PR';
    if (/\bpulls\/\d+\/reviews\b/.test(text) && /\bAPPROVE\b/.test(text)) return 'approving a PR';
    if (/\b(mergePullRequest|enablePullRequestAutoMerge)\b/.test(text)) return 'merging a PR or enabling auto-merge';
    if (/\/actions\/workflows\/[^/\s]+\/dispatches\b/.test(text)) {
      return "starting a workflow by hand (a release is the human's click)";
    }
  }
  return null;
}

// Every word that names git, gh or a shell is checked as the start of a command, wherever it
// stands: wrappers (`env -u X`, `nice -n 5`, `xargs -n 1`, `pnpm exec`, `caffeinate`),
// shell keywords (`then`, `do`, `{`, `!`) and option values cannot hide the program. An
// unquoted `echo gh pr merge 1` is caught too; quoted text is one word and stays text.
function checkArgv(argv, assigns, heredoc, piped, outer) {
  for (let j = 0; j < argv.length; j += 1) {
    const prog = base(argv[j]);
    const rest = argv.slice(j + 1);
    const before = [...assigns, ...argv.slice(0, j).filter((w) => ASSIGN.test(w))];
    let what = null;
    if (prog === 'git') what = checkGit(rest, before);
    else if (prog === 'gh') what = checkGh(rest, heredoc);
    else if (SHELLS.has(prog)) {
      for (const script of shellScripts(rest, heredoc, piped)) {
        what = what ?? checkCommands(parse(script), [...outer, ...before]);
      }
    } else if (prog === 'eval') what = checkCommands(parse(rest.join(' ')), [...outer, ...before]);
    if (what) return what;
  }
  return null;
}

function checkCommands(commands, outer = []) {
  // Assignments that outlive their command: `export X=1`, or a bare `X=1`.
  const lineAssigns = [...outer];
  for (const { words } of commands) {
    const { assigns, argv } = program(words);
    if (argv.length === 0) lineAssigns.push(...assigns);
    else if (EXPORTERS.has(argv[0])) lineAssigns.push(...argv.slice(1).filter((w) => ASSIGN.test(w)));
  }
  for (const [n, { words, heredoc }] of commands.entries()) {
    const { assigns, argv } = program(words);
    const all = [...lineAssigns, ...assigns];
    if (all.some((a) => /^(SKIP_PUSH_GATE|ALLOW_DIRECT_PUSH)$/.test(name(a)))) {
      return 'a pre-push override (SKIP_PUSH_GATE, ALLOW_DIRECT_PUSH)';
    }
    if (all.some((a) => /^GIT_CONFIG_(PARAMETERS|COUNT)$/.test(name(a)))) {
      return 'disarming the pre-push hook (git config from the environment)';
    }
    const piped = commands[n - 1]?.pipe ? commands[n - 1] : null;
    const what = checkArgv(argv, all, heredoc, piped, lineAssigns);
    if (what) return what;
  }
  return null;
}

export function check(command) {
  try {
    return checkCommands(parse(command));
  } catch {
    return null;
  }
}

function main() {
  let command;
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (input.tool_name !== 'Bash') return;
    command = String(input.tool_input?.command ?? '');
  } catch {
    return;
  }
  const what = check(command);
  if (!what) return;
  process.stderr.write(
    `Blocked: ${what} is the human's action (AGENTS.md, its opening rules). Do not work around it: ` +
      `tell the human, who can run it with \`!\` if they want it.\n`,
  );
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
