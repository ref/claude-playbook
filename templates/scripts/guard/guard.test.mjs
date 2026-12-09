import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from './guard.mjs';

test('blocks the human-only commands', () => {
  for (const cmd of [
    'git push --force origin feat/x',
    'git push -f',
    'git push -uf origin x',
    'git push --force-with-lease',
    'git push origin +feat/x',
    'git push --no-verify',
    'SKIP_PUSH_GATE=1 git push',
    'ALLOW_DIRECT_PUSH=1 git push origin master',
    'gh pr merge 12 --squash',
    'gh pr merge --auto 12',
    'gh pr review 12 --approve',
    'gh pr review 12 -a',
    'gh api -X PUT repos/o/r/pulls/12/merge',
    "gh api -X POST repos/o/r/pulls/12/reviews -f event=APPROVE",
    "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'",
    'gh workflow run release.yml',
    'gh api -X POST repos/o/r/actions/workflows/release.yml/dispatches -f ref=master',
    'git status && git push --force',
    'git -c core.hooksPath=/dev/null push',
    'git -c core.hooksPath= push origin feat/x',
    'git --config-env=core.hooksPath=X push',
    'git config core.hooksPath /tmp/none',
    'git config --unset core.hooksPath',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push',
    'ALLOW_SCHEMA_CONFLICT=1 git push',
    'export ALLOW_SCHEMA_CONFLICT=1; git push origin feat/x',
    'env SKIP_E2E=1 git push',
  ]) {
    assert.ok(check(cmd), cmd);
  }
});

test('lets ordinary work through', () => {
  for (const cmd of [
    'git push -u origin feat/x',
    'git push',
    'git fetch origin --prune',
    'git commit -m "fix: force the layout"',
    'gh api repos/o/r/pulls/12',
    'gh api repos/o/r/pulls/12/reviews',
    'gh pr review 12 --comment -b ok',
    'gh run rerun 123',
    'git log --format=%h | head -1',
    'node .agents/scripts/pr-wait/wait.mjs --pr 12 --sha abc',
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'git config core.hooksPath .githooks',
    'SKIP_ENV_VALIDATION=1 pnpm run build',
  ]) {
    assert.equal(check(cmd), null, cmd);
  }
});

const script = fileURLToPath(new URL('./guard.mjs', import.meta.url));
const run = (input) => spawnSync(process.execPath, [script], { input, encoding: 'utf8' });

test('the hook exits 2 with a reason on a blocked Bash call, 0 otherwise', () => {
  const blocked = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 1' } }));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /human's action/);
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } })).status, 0);
  assert.equal(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'x' } })).status, 0);
  assert.equal(run('not json').status, 0);
});
