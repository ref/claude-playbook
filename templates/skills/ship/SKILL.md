---
name: ship
description: Take a finished task branch to a pull request: rebase onto the trunk, run the full gate, break the new logic to prove the tests catch it, run the pre-review, push, open the PR with the evidence sections filled, then wait for the checks, fix what goes red and tell the human when it is ready. Use when asked to ship, push or open a PR for the current branch.
---

You are shipping the current branch: the work is done and committed. A red step stops the
ship; it is never skipped. `<trunk>` is the trunk `AGENTS.md` names, the base of every PR.
GitHub reads go through `gh api` (REST); the PR is opened and edited with `gh pr create` and
`gh pr edit`. There are no draft PRs.

## 1. Refuse to ship the wrong thing

`git status -sb`. On the trunk, or a dirty tree → STOP.

## 2. Bring the branch up to date with the trunk

    git fetch origin --prune
    git rebase origin/<trunk>

A branch with an open PR runs `git merge origin/<trunk>` instead: a rebase would need a
force push. A lockfile conflict is never resolved by hand: resolve the manifest, reinstall,
and let the package manager rebuild the lockfile.

## 3. Run the full gate, then prove the tests

The gate is in `AGENTS.md` "Getting to the trunk". Red: fix the code, never the test
(`AGENTS.md` "Tests are the safety net").

Then break your own code: a code PR gets no reviewer. For every branch of logic the diff
adds or changes (a condition, a filter, an ordering, a fallback, a query clause), break it
the way a plausible bug would, see a covering test fail, and edit the code back (`git
restore` may stop on a permission prompt). Three ways where the diff touches error
handling, ordering or concurrency. A mutation that leaves every test green is a missing
test: write it. Docs, config and a pure deletion have nothing to break: say so in
`## Evidence`.

## 4. Pre-review, then push

`/code-review low` on your own diff, `/code-review medium` when it is risky (`AGENTS.md`
"Risky paths"). Fix what it finds; `## Evidence` carries its summary. Then
`git push -u origin <branch>`.

## 5. Open the PR

Write the body to a scratch file outside the repository, section by section after
`.github/pull_request_template.md`: the comment under each heading says what belongs there,
the issue link on its first line and the commented-out `## Gates changed` included. Then:

    gh pr create --base <trunk> --head <branch> --title '<title>' --body-file <scratch file>

The title is a conventional commit (`feat(feed): …`); it becomes the squash-commit title. A
PR that already exists for the branch was updated by the push: do not open a second one.
Where the diff touches what `AGENTS.md` keeps to one branch at a time (a schema, a
generated artifact), say so and confirm the generated artifact is in this PR.

## 6. Wait for the checks, then report

After every push to the PR, start the wait in the background (the Bash tool's
`run_in_background`, timeout 40 minutes), with the pushed sha (`git rev-parse HEAD`) written
out literally, so the command matches its allow rule:

    node .agents/scripts/pr-wait/wait.mjs --pr <n> --sha <pushed sha>

You are woken when it ends. Its last line is one JSON object; act on `outcome`:

- **`red`** with `trunk.state` `red` (the trunk's own latest run failed): call the human
  with `PR #<n> red because the trunk is red: <trunk.url>` and stop. Resumed after the trunk
  is green: `git merge origin/<trunk>`, gate, push, wait again. With `trunk.state`
  `pending`: start the wait again. Neither spends a fix round.
- **`red`** otherwise is a fix round. Each entry of `failed` has a `name`, a `kind`, a
  `description` and a `url`. Save the log to a scratch file
  (`gh api repos/{owner}/{repo}/actions/jobs/<job id>/logs --allow-escape-sequences > <scratch file>`,
  the job id is the last number of `url`) and read its `##[error]` lines and its end.
  - **`checks`**: fix the code. `cancelled` means the job ran out of time, usually a test
    that never ends: find the hang, do not raise the limit.
  - **`pr-gates`** never runs your code: it checks the title, the body's sections, the issue
    link, an AI attribution line, the tests the PR weakens and the gates it changes. A
    title or body problem is fixed on the PR: note the time
    (`date -u +%Y-%m-%dT%H:%M:%SZ`), run
    `gh pr edit <n> --title '<title>' --body-file <scratch file>`, and start the wait with
    `--since <that time>` added (the edit re-runs `pr-gates` on the same head, with no
    push). A test or gate change it flags is declared in the body when it is meant
    (`## Tests changed`, `## Gates changed`) and undone in the code when it is not. Never
    edit a gate to pass it.
  - `kind: status`, or a check that failed before running your code (checkout, setup): not
    yours to fix. Call the human.

  After a code fix: gate, commit, push, wait again. After the third fix round (a PR edit
  counts), a further `red` is not fixed: call the human with what is still red. A fix that
  needs an answer only the human can give is not attempted either.
- **`merged`**: report `PR #<n> merged`.
- **`green`**: call the human with `PR #<n> ready to merge`, or `PR #<n> merged` when
  `gh api repos/{owner}/{repo}/pulls/<n> --jq .merged` prints `true` (the human enabled
  auto-merge). On a PR a reviewer reads before the merge (`AGENTS.md` "Reviewer protocol":
  a changed file under `docs/specs/` or `docs/plans/`, a `## Gates changed` section, risky
  code where "Risky paths" says), nothing starts that reviewer automatically: say `PR #<n>
  green, needs your review before the merge: /review <n> in a fresh session`. A blocker the
  human passes back is a fix round. Add what the PR lists under "Decided without asking".
  The report never says "deployed".
- **`timeout`**, **`moved`**, **`closed`**, **`error`**: call the human with the JSON line.

**Calling the human** is one line in your session: the PR number, the outcome, what they
need to do. A worker started by `do` puts that line in its report, its final message.
