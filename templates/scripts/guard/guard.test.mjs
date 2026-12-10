import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, parse } from './guard.mjs';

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

test('a forbidden command named in text is not the command', () => {
  for (const cmd of [
    'git commit -m "docs: agents never run gh pr merge"',
    'git commit -m "a; gh pr merge 1 && git push --force"',
    "git commit -m \"$(cat <<'EOF'\nfix: the guard\n\nIt blocks gh pr merge and git push --force; it's the human's.\nEOF\n)\"",
    "git commit -F - <<'EOF'\ngh workflow run release.yml\nEOF",
    'gh pr create --title "chore: x" --body "After the merge, gh workflow run release.yml"',
    'gh issue comment 3 --body "SKIP_PUSH_GATE=1 git push is for humans"',
    'grep -rn "gh pr merge" templates',
    "echo 'git push --force'",
    'rg "core.hooksPath=/dev/null" .githooks',
    'ls # never; git push --force',
    "cat <<'EOF'\n$(gh pr merge 12)\nEOF",
    'cat <<\\EOF\n`git push --force`\nEOF',
    'gh pr checks 12 || echo "not yet"',
    'cat notes.txt | bash -n',
    'bash scripts/build.sh "gh pr merge"',
  ]) {
    assert.equal(check(cmd), null, cmd);
  }
});

test('an unrelated SKIP_ variable on another command does not block a push', () => {
  for (const cmd of [
    'SKIP_ENV_VALIDATION=1 pnpm run build && git push -u origin feat/x',
    'SKIP_ENV_VALIDATION=1 pnpm run build; git push',
  ]) {
    assert.equal(check(cmd), null, cmd);
  }
  assert.ok(check('export SKIP_E2E=1 && git push'));
  assert.ok(check('SKIP_E2E=1; git push'));
});

test('commands hidden in substitutions, shells and other spellings are still seen', () => {
  for (const cmd of [
    'gh -R o/r pr merge 12',
    'gh --repo o/r pr merge 12',
    'gh --repo=o/r pr merge 12',
    'gh pr -R o/r merge 12',
    'echo "$(gh pr merge 12)"',
    'echo `gh pr merge 12`',
    "bash -c 'gh pr merge 12'",
    'sh -c "git push --force"',
    'cd sub && gh pr merge 12',
    '/opt/homebrew/bin/gh pr merge 1',
    'echo 12 | xargs gh pr merge',
    'git commit -m "x" && git push --force',
    "gh api graphql --input - <<'EOF'\n{\"query\":\"mutation { mergePullRequest(input:{}) { clientMutationId } }\"}\nEOF",
    'git -C ../x push -f',
    'git config core.hooksPath "/tmp/none"',
    'git config unset core.hooksPath',
    '(git push --force)',
    'cd x && gh pr merge 1',
    'GH_TOKEN=x gh pr merge 1',
    '(cd x && gh pr merge 1)',
    // A wrapper option that takes a value, or a wrapper the guard does not know.
    'env -u GH_TOKEN gh pr merge 12',
    'nice -n 5 git push --force',
    'xargs -n 1 gh pr merge',
    'timeout -s KILL 60 git push -f',
    'pnpm exec gh pr merge 1',
    'caffeinate git push -f',
    'env -u X SKIP_E2E=1 git push',
    // Shell keywords and grouping.
    'for p in 1 2; do gh pr merge $p; done',
    'if true; then git push --force; fi',
    'if gh pr checks 951; then gh pr merge 951 --squash; fi',
    'if gh pr checks 951; then echo ok; else gh pr merge 951; fi',
    'while true; do gh pr merge 951; done',
    'until gh pr checks 951; do sleep 5; done; gh pr merge 951',
    '{ gh pr merge 12; }',
    '! git push --force',
    'f() { gh pr merge 12; }; f',
    'function f { git push --force; }',
    // A shell running script text.
    'bash -lc "gh pr merge 12"',
    'zsh -lc "git push --force"',
    'bash -e -c "gh pr merge 12"',
    'echo "gh pr merge 12" | bash',
    "printf 'git push -f' | sh",
    'bash <<EOF\ngh pr merge 12\nEOF',
    "cat <<'EOF' | bash\ngh pr merge 12\nEOF",
    'eval "gh pr merge 12"',
    "eval 'git push --force'",
    // An unquoted heredoc runs its substitutions.
    'cat <<EOF\n$(gh pr merge 12)\nEOF',
    'cat <<EOF\nmerged: `gh pr merge 12`\nEOF',
  ]) {
    assert.ok(check(cmd), cmd);
  }
});

test('parse splits on separators outside quotes and keeps heredocs with their command', () => {
  assert.deepEqual(
    parse('a "b; c" && d \'e|f\' 2>&1 | g\nh <<X\nbody; x\nX\ni').map((c) => c.words),
    [['a', 'b; c'], ['d', 'e|f', '2>&1'], ['g'], ['h'], ['i']],
  );
  assert.equal(parse('h <<-"X"\n\tbody\n\tX\n')[0].heredoc, '\tbody\n');
});
