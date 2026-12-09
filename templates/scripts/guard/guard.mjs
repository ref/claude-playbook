#!/usr/bin/env node
// A PreToolUse hook (`.claude/settings.json`): refuses the Bash commands that AGENTS.md
// leaves to the human, so the rule holds even when a session forgets it. Claude Code sends
// the tool call as JSON on stdin; exit 2 blocks the call and shows stderr to the agent.
// Anything it cannot parse is let through: a broken hook must not wedge every session.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// One rule per human-only action. Each pattern is matched against one simple command
// (the command line split on `;`, `&&`, `||`, `|` and newlines).
const RULES = [
  [/\bgit\b.*\bpush\b.*(\s--force(-with-lease|-if-includes)?\b|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s\+\S)/, 'force push'],
  [/\bgit\b.*\bpush\b.*\s--no-verify\b/, 'bypassing the pre-push hook'],
  [/\b(SKIP_PUSH_GATE|ALLOW_DIRECT_PUSH)=/, 'a pre-push override (SKIP_PUSH_GATE, ALLOW_DIRECT_PUSH)'],
  [/\bgh\s+pr\s+merge\b/, 'merging a PR or enabling auto-merge'],
  [/\bgh\s+pr\s+review\b.*\s(--approve|-a)\b/, 'approving a PR'],
  [/\bgh\s+api\b.*\bpulls\/\d+\/merge\b/, 'merging a PR'],
  [/\bgh\s+api\b.*\bpulls\/\d+\/reviews\b.*\bAPPROVE\b/, 'approving a PR'],
  [/\bgh\s+api\b.*\b(mergePullRequest|enablePullRequestAutoMerge)\b/, 'merging a PR or enabling auto-merge'],
  [/\bgh\s+workflow\s+run\b/, 'starting a workflow by hand (a release is the human\'s click)'],
  [/\bgh\s+api\b.*\/actions\/workflows\/[^/\s]+\/dispatches\b/, 'starting a workflow by hand (a release is the human\'s click)'],
];

export function check(command) {
  for (const part of command.split(/\n|;|&&|\|\||\|/)) {
    for (const [pattern, what] of RULES) if (pattern.test(part)) return what;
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
      `tell the human, who can run it with \`!\` if they want it.\n`,
  );
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
