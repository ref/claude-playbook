import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from './guard.mjs';

// The ratchet: every command any version of the guard refused, and every bypass ever
// reported. Never delete a case. A command unblocked on purpose moves to
// UNBLOCKED_ON_PURPOSE with the reason, where the next test holds it to that.
const BLOCKED = [
  // The plain spellings.
  'git push --force origin feat/x',
  'git push -f',
  'git push -uf origin x',
  'git push --force-with-lease',
  'git push origin +feat/x',
  'git push --no-verify',
  // A mirror push force-updates and deletes every remote branch the clone lacks; a prune
  // push deletes them too. git takes any unambiguous prefix (`--m`, `--pru`).
  'git push --mirror',
  'git push --mirror origin',
  'git push --m origin',
  'git push --prune origin refs/heads/*:refs/heads/*',
  'git push origin --pru "refs/heads/*:refs/heads/*"',
  'SKIP_PUSH_GATE=1 git push',
  'ALLOW_DIRECT_PUSH=1 git push origin master',
  'gh pr merge 12 --squash',
  'gh pr merge --auto 12',
  'bash -c "gh pr merge"',
  'gh pr merge',
  'gh pr review 12 --approve',
  'gh pr review 12 -a',
  // The flag right after `review`, before the number or with no number at all.
  'gh pr review --approve',
  'gh pr review -a',
  'gh pr review --approve 12',
  'gh pr review -a 12',
  'gh pr review --approve --body ok',
  'gh pr review --approve=true',
  'gh api -X PUT repos/o/r/pulls/12/merge',
  'gh api -X POST repos/o/r/pulls/12/reviews -f event=APPROVE',
  "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'",
  'gh workflow run release.yml',
  'gh api -X POST repos/o/r/actions/workflows/release.yml/dispatches -f ref=master',
  'git status && git push --force',
  // Disarming the pre-push hook, and the project's own overrides.
  'git -c core.hooksPath=/dev/null push',
  'git -c core.hooksPath= push origin feat/x',
  'git --config-env=core.hooksPath=X push',
  'git config core.hooksPath /tmp/none',
  'git config core.hooksPath "/tmp/none"',
  'git config --unset core.hooksPath',
  'git config unset core.hooksPath',
  'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push',
  'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push',
  'ALLOW_SCHEMA_CONFLICT=1 git push',
  'export ALLOW_SCHEMA_CONFLICT=1; git push origin feat/x',
  'env SKIP_E2E=1 git push',
  'env -u X SKIP_E2E=1 git push',
  'export SKIP_E2E=1 && git push',
  'SKIP_E2E=1; git push',
  'env SKIP_PUSH_GATE=1 make push',
  // Other spellings of the same options.
  'git push --force-w origin x',
  'git push --forc origin x',
  'git push --no-verif',
  'git push --no-veri origin x',
  'gh pr review 12 --approve=true',
  'gh pr review 12 -ab ok',
  'gh -R o/r pr merge 12',
  'gh --repo o/r pr merge 12',
  'gh --repo=o/r pr merge 12',
  'gh pr -R o/r merge 12',
  'gh -R o/r workflow run release.yml',
  '/opt/homebrew/bin/gh pr merge 1',
  'git -C ../x push -f',
  'git -c alias.p="push --force" p',
  // Wrappers, runners, keywords and grouping.
  'cd sub && gh pr merge 12',
  'GH_TOKEN=x gh pr merge 1',
  '(cd x && gh pr merge 1)',
  '(git push --force)',
  'echo 12 | xargs gh pr merge',
  'env -u GH_TOKEN gh pr merge 12',
  'nice -n 5 git push --force',
  'xargs -n 1 gh pr merge',
  'timeout -s KILL 60 git push -f',
  'pnpm exec gh pr merge 1',
  'caffeinate git push -f',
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
  'watch -n 5 "gh pr merge 12"',
  'git rebase -x "git push -f" origin/master',
  // Substitutions, shells and code runners fed the command as text.
  'echo "$(gh pr merge 12)"',
  'echo `gh pr merge 12`',
  "bash -c 'gh pr merge 12'",
  'sh -c "git push --force"',
  'bash -lc "gh pr merge 12"',
  'zsh -lc "git push --force"',
  'tcsh -c "git push --force"',
  'bash -e -c "gh pr merge 12"',
  'bash -O extglob -c "git push --force"',
  'bash --rcfile f -c "git push --force"',
  'bash <<< "git push --force"',
  'echo "gh pr merge 12" | bash',
  'echo "git push --force" | cat | bash',
  '(echo "git push --force") | bash',
  '{ echo "git push --force"; } | bash',
  "printf 'git push -f' | sh",
  'bash <<EOF\ngh pr merge 12\nEOF',
  "cat <<'EOF' | bash\ngh pr merge 12\nEOF",
  'eval "gh pr merge 12"',
  "eval 'git push --force'",
  `${'eval '.repeat(30)}ls; gh pr merge 1`,
  'env -S "git push --force"',
  `node -e "require('child_process').execSync('git push --force')"`,
  `python3 -c "import os; os.system('gh pr merge 12')"`,
  'echo $(( $(git push -f >/dev/null; echo 1) + 1 ))',
  'echo $((git push --force) )',
  'x=1\n(( x = x << 2 ))\ngit push --force',
  'echo "$(case x in x) git push --force;; esac)"',
  'cat <<EOF\n$(gh pr merge 12)\nEOF',
  'cat <<EOF\nmerged: `gh pr merge 12`\nEOF',
  // A request body on the lines after the command.
  "gh api graphql --input - <<'EOF'\n{\"query\":\"mutation { mergePullRequest(input:{}) { clientMutationId } }\"}\nEOF",
  'gh api repos/o/r/pulls/12/reviews --input - <<EOF\n{"event":"APPROVE"}\nEOF',
];

// A command the guard used to refuse and now lets through on purpose: [command, why].
const UNBLOCKED_ON_PURPOSE = [];

const ALLOWED = [
  'git push -u origin feat/x',
  'git push',
  'git push --follow-tags',
  'git push --no-force-with-lease',
  'git fetch origin --prune',
  'git fetch --prune origin && git push -u origin feat/x',
  'git push --progress -u origin feat/x',
  'git commit -m "fix: force the layout"',
  'git commit -F tmp/msg.txt',
  'gh api repos/o/r/pulls/12',
  'gh api repos/o/r/pulls/12/reviews',
  'gh pr review 12 --comment -b ok',
  'gh pr review 12 --request-changes -b "fix the test"',
  'gh pr review --request-changes 12 -b x',
  'gh pr review --comment -b ok',
  'gh pr view 12 --json mergeable,mergeStateStatus,mergedAt',
  'gh pr list --state merged',
  'gh pr create --base master --head feat/x --title "feat: x" --body-file tmp/body.md',
  'gh pr checks 12 || echo "not yet"',
  'gh workflow view release.yml',
  'gh run rerun 123',
  'git log --format=%h | head -1',
  'node .agents/scripts/pr-wait/wait.mjs --pr 12 --sha abc',
  'git config core.hooksPath',
  'git config --get core.hooksPath',
  'git config core.hooksPath .githooks',
  'SKIP_ENV_VALIDATION=1 pnpm run build',
  'cat notes.txt | bash -n',
];

// Text that only names a forbidden command is refused as well: the cost of telling it
// from a command is a guard that misses commands. Text goes through a file instead.
const REFUSED_TEXT = [
  'git commit -m "docs: agents never run gh pr merge"',
  'gh issue comment 3 --body "SKIP_PUSH_GATE=1 git push is for humans"',
  "echo 'git push --force'",
];

test('blocks every command on the ratchet list', () => {
  for (const cmd of BLOCKED) assert.ok(check(cmd), cmd);
});

test('a command unblocked on purpose is let through and says why', () => {
  for (const [cmd, why] of UNBLOCKED_ON_PURPOSE) {
    assert.ok(why, cmd);
    assert.equal(check(cmd), null, cmd);
    assert.ok(!BLOCKED.includes(cmd), cmd);
  }
});

test('lets ordinary work through', () => {
  for (const cmd of ALLOWED) assert.equal(check(cmd), null, cmd);
});

test('text naming a forbidden command is refused too', () => {
  for (const cmd of REFUSED_TEXT) assert.ok(check(cmd), cmd);
});

test('a long command is checked well inside the hook timeout', () => {
  const start = performance.now();
  check(`${'eval '.repeat(2000)}git ${'x '.repeat(2000)}push ${'-y '.repeat(2000)}`);
  assert.ok(performance.now() - start < 2000);
});

const script = fileURLToPath(new URL('./guard.mjs', import.meta.url));
const run = (input) => spawnSync(process.execPath, [script], { input, encoding: 'utf8' });

test('the hook exits 2 with a reason on a blocked Bash call, 0 otherwise', () => {
  const blocked = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 1' } }));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /human's action/);
  assert.match(blocked.stderr, /--body-file/);
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } })).status, 0);
  assert.equal(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'x' } })).status, 0);
  assert.equal(run('not json').status, 0);
});
