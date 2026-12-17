---
name: ship
description: Take a finished task branch to a pull request: rebase onto the trunk, run the full gate, break the new logic to prove the tests catch it, run the pre-review, push, open the PR with the evidence sections filled, then wait for the checks, fix what goes red and tell the human when it is ready. Use when asked to ship, push or open a PR for the current branch.
---

You are shipping the current branch: bring it up to date with the trunk, run the gate,
prove the tests, run the pre-review, push, open the PR, then wait for the checks and act on
the outcome. Run this when the work is done and committed.

**This file is the procedure and holds the rules of its own steps; `AGENTS.md` "Getting to
the trunk" holds the ones every session needs.** A red step stops the ship; it is never
skipped. GitHub reads go through `gh api` (REST); the PR is opened and edited with
`gh pr create` and `gh pr edit`, which a permission setup can allow without allowing every
API write. There are no draft PRs.

Find the trunk, the base of every PR:

    gh api repos/{owner}/{repo} --jq .default_branch

## 1. Refuse to ship the wrong thing

    git status -sb

- On the trunk → STOP. Agents never push to it.
- Dirty tree → STOP. Commit first, or say what the stray files are.

## 2. Bring the branch up to date with the trunk

A branch with no PR yet rebases:

    git fetch origin --prune
    git rebase origin/<trunk>

A branch that is already pushed with an open PR
(`gh api "repos/{owner}/{repo}/pulls?head=<owner>:<branch>"`) merges the trunk in instead (a
rebase would need a force push, which is forbidden to you):

    git fetch origin --prune
    git merge origin/<trunk>

Resolve conflicts honestly, per file, and never commit over an unresolved one. A lockfile is
never resolved by hand: resolve the manifest, then reinstall and let the package manager
rebuild the lockfile.

## 3. Run the full gate, then prove the tests

Exactly as `AGENTS.md` "Getting to the trunk" defines it. Red is a stop: fix the code, never
the test (`AGENTS.md` "Tests are the safety net").

Then break your own code. A code PR gets no reviewer, and a test that stays green when the
new logic is broken pins nothing. For every branch of logic the diff adds or changes (a
condition, a filter, an ordering, a fallback, a query clause), break it the way a plausible
bug would, run the tests that cover it and see one fail, then revert at once by editing
the code back (not `git restore` or `git checkout --`, which may stop on a permission
prompt). Break it
three ways where the diff touches error handling, ordering or concurrency. A mutation that
leaves every test green is a missing test: write it, see it fail on the mutation, keep it.
`git status` must be as clean afterwards as before. Not for docs, config or a pure
deletion: say so in `## Evidence` instead.

## 4. Pre-review, then push

Run `/code-review low` on your own diff, or `/code-review medium` when the diff is risky
(`AGENTS.md` "Risky paths": its paths, a migration, deleting data), and fix what it finds; the PR body's `## Evidence`
carries its summary. Then:

    git push -u origin <branch>

## 5. Open the PR

Write the body to a scratch file outside the repository, following
`.github/pull_request_template.md` section by section, then:

    gh pr create --base <trunk> --head <branch> --title '<title>' --body-file <scratch file>

It prints the new PR's URL; the number is its last part.

If a PR already exists for this branch, the push updated it: do not open a second one.

**Title:** a conventional commit (`feat(feed): …`); it becomes the squash-commit title and
`pr-gates` fails anything else.

**Body:** write the sections, do not just fill them. The template's comment under each
heading says what belongs there, the issue link on its first line and the commented-out
`## Gates changed` included. `pr-gates` tests the sections for presence; the human and any
reviewer read them for truth.

If the diff touches something `AGENTS.md` flags as one-branch-at-a-time (a schema, a
generated artifact), say so and confirm the generated artifact is in this PR.

## 6. Wait for the checks, then report

After every push to the PR (the one that opened it, and every fix push after it), start the
wait in the background (the Bash tool's `run_in_background`, timeout 40 minutes, longer than
the wait's own 30), with the sha you just pushed (`git rev-parse HEAD`) written out
literally, so the command matches its allow rule and never stalls on a permission prompt:

    node .agents/scripts/pr-wait/wait.mjs --pr <n> --sha <pushed sha>

**A PR that a reviewer reads before the merge** (`AGENTS.md` "Reviewer protocol" says which;
a spec or plan PR is one with a changed file under `docs/specs/` or `docs/plans/`, a gates
PR one with a `## Gates changed` section): nothing starts that reviewer automatically, so on
`green` the report to the human says it is due (below). A blocker the human passes back is
fixed like a failed check, and counts as a fix round.

You are woken when it ends. Its last line is one JSON object; act on `outcome`:

- **`red`**: before any fix, check the trunk, with the trunk's name you resolved at the top
  in place of `<trunk>`:

      gh api "repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=<trunk>&event=push&per_page=10" --jq '[.workflow_runs[] | select(.conclusion != "cancelled")][0] | "\(.id) \(.status) \(.conclusion // "") \(.html_url)"'

  (`null` printed or a jq error: no finished run exists; go on with the fix rounds below.)

  Cancelled runs are skipped: the `concurrency` group cancels a trunk run when the next
  merge lands. A status other than `completed` (`queued`, `in_progress`, `waiting`,
  `pending`): wait for that run in the background (`gh run watch <id> --interval 30 >
  /dev/null`, the Bash tool's `run_in_background`; never `sleep`), then run the query
  again. `completed failure`: the trunk is
  red, so call the human with `PR #<n> red because the trunk is red: <run url>` and stop;
  no fix round is spent. Resumed after the trunk is green: `git merge origin/<trunk>`,
  gate, push, wait again, still no fix round. `completed success`: the fix rounds below.
  The open `master-red` issue is not the signal; it can outlive its red.

  Each entry of `failed` has a `name`, a `kind`, a `description` (the conclusion) and a
  `url`. Save a failed check's log to a scratch file outside the repository
  (`gh api repos/{owner}/{repo}/actions/jobs/<job id>/logs --allow-escape-sequences > <scratch file>`,
  the job id is the last number of `url`; a log runs to hundreds of KB) and read its
  `##[error]` lines and its end.
  - **`checks`**: fix the code. `cancelled` there means the job ran out of time, usually
    a test that never ends: find the hang, do not raise the limit.
  - **`pr-gates`** never runs your code: it checks the PR's title, its body sections, its
    issue link, the tests it weakens and the gates it changes. A title, a section or a link
    is fixed on the PR itself: write the corrected body to the scratch file, note the time
    (`date -u +%Y-%m-%dT%H:%M:%SZ`), then `gh pr edit <n> --title '<title>' --body-file
    <scratch file>`. The edit re-runs `pr-gates` on the same head with no push: start the
    wait with `--since <that time>` added, which ignores the `pr-gates` failure from before it (any
    other check's failure still counts). A
    test or gate change it flags is declared in the body when it is meant (`## Tests
    changed`, `## Gates changed`) and undone in the code when it is not. Never edit a gate
    to pass it.
  - `kind: status`, or a check that failed before running any of your code (checkout,
    setup): not yours to fix. Call the human.

  Then gate (step 3), commit, push (a PR edit alone needs none of the three), and start
  the wait again. Count the rounds, a PR edit included: after the third fix, a further
  `red` is not fixed; call the human with what is still red. A fix that needs an answer only
  the human can give is not attempted either: call the human.
- **`merged`**: the human merged it, or auto-merge did. Report `PR #<n> merged`.
- **`green`**: call the human. Report `PR #<n> merged` when the human enabled auto-merge and
  the PR is merged (`gh api repos/{owner}/{repo}/pulls/<n> --jq .merged` prints `true`), else
  `PR #<n> ready to merge`; on a PR a reviewer reads (above), `PR #<n> green, needs your
  review before the merge: /review <n> in a fresh session`. Add what the PR lists under
  "Decided without asking". A merge deploys nothing where the project releases by hand, so the
  report never says "deployed". You never merge, never approve, never enable
  auto-merge: that is the human's optional click.
- **`timeout`**, **`moved`**, **`closed`**, **`error`**: call the human with the JSON line.
  `closed` means closed without a merge, `timeout` means nothing decided in 30 minutes;
  `pending` names what never came.

**Calling the human**: one line in your session (the PR number, the outcome, what they
need to do).

When you are a worker started by a manager (`do`), that line goes into your report: your
final message, sent when the wait ends green or needs the human.
