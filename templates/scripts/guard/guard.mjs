#!/usr/bin/env node
// A PreToolUse hook (`.claude/settings.json`): refuses the Bash commands that AGENTS.md
// leaves to the human, so the rule holds even when a session forgets it. Claude Code sends
// the tool call as JSON on stdin; exit 2 blocks the call and shows stderr to the agent.
// Anything it cannot parse is let through: a broken hook must not wedge every session.
// A push to the trunk is not its job: a bare `git push` names no branch, so the text cannot
// tell; the pre-push hook and the branch ruleset stop that push.
//
// The rules match the command's text, not a parse of it. Wherever a forbidden command
// appears (a `bash -c` string, a here-string, a pipe into a shell, `node -e`, a heredoc), it
// is refused. Text that only names one, such as a commit message, is refused too: a false
// block costs one question to the human, a miss is invisible. Text goes through a file
// (`git commit -F`, `gh ... --body-file`), which the guard does not read.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Rules matched against one part of the command line (split on `;`, `&&`, `||`, `|` and
// newlines). git takes any unambiguous prefix of a long option, so `--for…` and
// `--no-veri…` stand for the whole option.
const PART_RULES = [
  [/\bgit\b.*\bpush\b.*(\s--for[\w-]*|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s\+\S)/, 'force push'],
  // `--m…` is `--mirror`, `--pru…` is `--prune`: both force-update or delete remote
  // branches beyond the one being pushed.
  [/\bgit\b.*\bpush\b.*\s--(m|pru)[\w-]*/, 'a mirror or prune push (rewrites or deletes other branches)'],
  [/\bgit\b.*\bpush\b.*\s--no-veri\w*/, 'bypassing the pre-push hook'],
  // Pointing git at other hooks disarms the pre-push hook as surely as --no-verify. Reading
  // the setting, and setting it to `.githooks` (the adoption does), stay allowed.
  [/core\.hookspath\s*=\s*(?!["']?\.githooks["']?(\s|$))/i, 'disarming the pre-push hook (core.hooksPath)'],
  [/\bgit\b.*\bconfig\b.*\s(--unset(-all)?|unset)\s+core\.hookspath\b/i, 'disarming the pre-push hook (core.hooksPath)'],
  [/\bgit\b.*\bconfig\b.*\score\.hookspath\s+(?!["']?\.githooks["']?(\s|$))[^\s-]/i, 'disarming the pre-push hook (core.hooksPath)'],
  // `gh` takes `-R o/r` before or after `pr`, so words may sit between the parts.
  [/\bgh\b.*\spr\s(.*\s)?merge\b/, 'merging a PR or enabling auto-merge'],
  // The flag may come right after `review`, before the number or with none.
  [/\bgh\b.*\spr\s(.*\s)?review\s(.*\s)?(--approve\b|-[a-zA-Z]*a[a-zA-Z]*\b)/, 'approving a PR'],
  [/\bgh\b.*\sapi\s.*\bpulls\/\d+\/merge\b/, 'merging a PR'],
  [/\bgh\b.*\sworkflow\s(.*\s)?run\b/, 'starting a workflow by hand (a release is the human\'s click)'],
  [/\bgh\b.*\sapi\s.*\/actions\/workflows\/[^/\s]+\/dispatches\b/, 'starting a workflow by hand (a release is the human\'s click)'],
];

// Rules matched against the whole command: a request body may come on later lines (a
// heredoc into `gh api --input -`), and an environment override may sit in front of
// any program, not only git.
const WHOLE_RULES = [
  [/\b(SKIP_PUSH_GATE|ALLOW_DIRECT_PUSH)=/, 'a pre-push override (SKIP_PUSH_GATE, ALLOW_DIRECT_PUSH)'],
  [/\bGIT_CONFIG_(PARAMETERS|COUNT)=/, 'disarming the pre-push hook (git config from the environment)'],
  [/\b(mergePullRequest|enablePullRequestAutoMerge)\b/, 'merging a PR or enabling auto-merge'],
  [/\bpulls\/\d+\/reviews\b[\s\S]*\bAPPROVE\b|\bAPPROVE\b[\s\S]*\bpulls\/\d+\/reviews\b/, 'approving a PR'],
];

// A project's own hook overrides follow the playbook's naming (`ALLOW_*`, `SKIP_*`): any
// such variable set in a command that pushes is an override.
const PUSH = /\bgit\b.*\bpush\b/;
const OVERRIDE = /\b(ALLOW|SKIP)_[A-Z0-9_]+=/;

export function check(command) {
  if (PUSH.test(command) && OVERRIDE.test(command)) return 'a pre-push override (an ALLOW_* or SKIP_* variable)';
  for (const [pattern, what] of WHOLE_RULES) if (pattern.test(command)) return what;
  for (const part of command.split(/\n|;|&&|\|\||\|/)) {
    for (const [pattern, what] of PART_RULES) if (pattern.test(part)) return what;
  }
  return null;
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
      `tell the human, who can run it with \`!\` if they want it. If the command only names it in ` +
      `text (a commit message, a PR body), write the text to a file and pass the file ` +
      `(\`git commit -F\`, \`--body-file\`).\n`,
  );
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
