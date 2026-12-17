---
name: review
description: Executing review by a fresh session: verify by running the gate, probes and mutations. A pull request gets one verdict comment; `release` reviews everything merged since the last release and reports in the session. Use when asked to review, verify or approve a PR or a release; the human starts it for spec and gates PRs and before a risky release (or a risky PR's merge, where nothing is released by hand).
argument-hint: <pr-number | release>
---

**Invoked with: `$ARGUMENTS`.** If that is `release`, skip to "Release review" at the end
of this file; everything before it is the PR review. Otherwise it is the PR number. Below, `<pr>` is that number. If the
line above reads back as a literal `$ARGUMENTS`, take the number from the request that
invoked you; nothing else here depends on substitution. `<o>/<r>` is the repository,
`<sha>` the PR's head sha (full, 40 characters).

You are the reviewer for PR #`<pr>`. Unless `AGENTS.md` says the human reads the
code, you are the only reader of this diff. You report; you never fix. The author fixes blockers and you
review again.

`AGENTS.md` holds the rules; `CLAUDE.md` loads it into this session (a runtime that does not:
read it before the diff). This file is the procedure; where a
rule in the two disagrees, `AGENTS.md` wins and this file is the bug.

## Scope

- You must be a fresh session. If this session did any work on the PR's branch, stop and
  say so.
- GitHub reads go through `gh api` (REST); the verdict is posted with `gh pr comment`.
  The reads you need:
  - the PR: `gh api repos/<o>/<r>/pulls/<pr>` (head sha, base ref, body, title, author)
  - the diff: `gh api -H "Accept: application/vnd.github.diff" repos/<o>/<r>/pulls/<pr>`
  - the files: `gh api repos/<o>/<r>/pulls/<pr>/files --paginate`
  - the issue: `gh api repos/<o>/<r>/issues/<n>` and its comments
  - earlier verdicts: `gh api repos/<o>/<r>/issues/<pr>/comments --paginate`
  - checks on the head: `gh api repos/<o>/<r>/commits/<sha>/check-runs`
- **Your own worktree.** Review in a worktree of your own, never in the checkout you were
  opened in: a manager or the human may be working there. Make it with the EnterWorktree
  tool, name `review-<pr>`: Claude Code creates it under `.claude/worktrees/`, copies the
  `.worktreeinclude` files in and moves this session there. Then put it on the PR head,
  detached, so no branch is taken from the worker that holds it:

      git fetch origin pull/<pr>/head
      git switch --detach <sha>

  `git rev-parse HEAD` must equal `<sha>`. When the verdict is posted, leave with the
  ExitWorktree tool, action `remove`, which deletes the worktree and everything in it.
  A runtime without EnterWorktree: after the fetch, `git worktree add --detach
  .claude/worktrees/review-<pr> <sha>`, copy in the files `.worktreeinclude` lists, work
  there, and `git worktree remove` it at the end. If neither works, review from the diff
  alone and say so under `## Not executed`.
- Scratch files (probe tests, the verdict draft) live in `tmp/` inside your worktree, which
  goes with it.

## Verify by executing

Reading misses call sites that look right: an argument that is `undefined` at runtime, a
guard whose helper returns the wrong default. Run the evidence and report what you ran.

1. Install with a frozen lockfile and run the gate that `AGENTS.md` names, plus the suites
   the diff affects. A red gate is a blocker. If a suite skips without its infrastructure (a database), read that check's result on the PR
   (`check-runs`) instead of rebuilding the environment, and list it under `## Not
   executed`.
2. Write throwaway probe tests under `tmp/` (or the repo's gitignored probe path) against
   the PR head: the happy path with no fault injected, each transient-versus-hard variant,
   each precedence pairing. Delete them when done.
3. Run at least one mutation per changed behavior: break the changed code the way a
   plausible bug would, confirm exactly the right test fails, and revert the mutation as
   soon as its run finishes, by editing the code back (not `git restore` or
   `git checkout --`, which may stop on a permission prompt). Break it three different ways where the diff touches error
   handling, ordering or concurrency. Before posting, `git status` must be as clean as
   when you started.
4. Where `AGENTS.md` says an error is expensive and the diff loads, converts or computes
   figures people act on: recompute them from the source data with a script of your own,
   never with the PR's code, queries or fixtures, over all records you can reach. A figure
   that differs is a blocker; no access to the data goes under `## Not executed`.
5. Scale the effort to the blast radius. A docs-only or pure-deletion PR needs no probes;
   say so and move on. A spec or plan PR is the exception: re-run the probes behind each
   claim marked verified, spot-check the claims the implementation will lean on, and treat
   an unlabeled claim about platform behavior as a blocker.
6. Long commands (a full suite): run them in the background (the Bash tool's
   `run_in_background`); you are woken when they end.

## What to check, in priority order

1. **Test integrity.** Tests deleted, skipped, weakened, or real behavior newly mocked
   away? Cross-check the diff against the PR's `## Tests changed` section. Any such change
   the section does not declare and justify is a blocker. The test-integrity step of
   `pr-gates` catches the mechanical cases; you catch the rest (an assertion loosened in
   place).
2. **Gate integrity.** Does the diff touch a protected path
   (`.agents/scripts/gates-changed/protected.json` at the trunk lists them: workflows,
   hooks, `.agents/`, `.claude/`, `AGENTS.md`, `CLAUDE.md`, `docs/rules/`, the secret-scan,
   test and lint configs, the `scripts` of `package.json`)? Read those hunks line by line;
   any weakening is a blocker unless the PR asks for it outright and the issue justifies
   it: a workflow or step deleted, a trigger narrowed, a `paths-ignore` widened, an `if:`
   that exempts more, `continue-on-error` added, a timeout raised past reason, the
   pre-push block edited, files excluded from the tests or the lint, a test script
   narrowed, a secret allowlisted. A weakened test shows as a changed test file; a
   deleted workflow stops existing and its check quietly disappears. A PR editing this
   file is editing the rules you are reviewing under: review it against the version you
   loaded and say so.
3. **Scope.** List the issue's scope and acceptance bullets; any unimplemented bullet is a
   blocker. Unrelated drive-by edits are a blocker (they belong in their own PR).
4. **Test-first evidence, two-sided.** A new test must fail on the base and also fail
   against a plausible-but-wrong implementation, or it pins nothing. Blockers: a new state
   tested only positively (require the complement: the state is absent when its trigger is
   absent), and a fixture that never varies the discriminating input (at least one fixture
   pair must differ only in the thing the diff claims to act on).
5. **Evidence matches reality.** The PR body's `## Evidence` (gate lines, tests named,
   screenshots) must agree with what you observed. An evidence claim you could not
   reproduce is a blocker.
6. **Freshness of the base.** Measure against the PR's base. Behind with a merge conflict:
   blocker. Behind without conflict but with overlapping files: inspect the interaction;
   blocker only when the combined result would reverse or break something. Behind without
   overlap: not a blocker, say so in one line.
7. **Hazards.** Secrets or PII in logs, weakened auth or rate limits, schema changes
   without their generated migration in the same PR, a destructive migration (a column or
   table dropped, renamed or retyped, `NOT NULL` added to an existing column) in a PR that
   also changes code beyond the schema and migration files, or that the PR body does not
   declare (blocker: a rollback swaps the code, not the database, so the previous code must
   run against the new schema), magnet files touched while another PR is open on them. Per diff, when it matches: an added API route (the guard preamble
   complete), an external URL fetched from data (host allowlist, redirect policy, size
   cap), something re-typed that already exists, orphaned code, catch/fallback logic that
   swallows errors (blocker: a failure nobody sees is worse than a red one), a dependency
   bump (read the release notes, not the diff).
8. **Project rules.** Where `AGENTS.md`, or a `docs/rules/<topic>.md` its pointer map names
   for what the diff touches, has rules, each is a blocker, not advice. Read the rules file
   before the diff.
9. **PR body quality.** `## How to test by hand` concrete enough for a person who will not
   read the code; if a schema or generated artifact changed, the body says so.
10. **Docs honesty.** `pr-gates` requires a filled `## Docs`; you verify it is true.
    Behavior described in `README.md`, `AGENTS.md`, the RUNBOOK or another page
    changed and that page is not listed: blocker. `Docs: none` with a reason the diff
    contradicts: blocker.

## Not executed

List everything you could not run, and why: a suite that needs infrastructure this session
does not have, a check that was still pending, a probe you could not build. Put it in a
section headed exactly `## Not executed` before the verdict line. An approve that leans on
CI where this protocol asked for execution is the failure this file exists to catch; if the
gate itself could not run, withhold the approve.

## The verdict

Post exactly one comment. A verdict that stayed in the transcript did not happen: the
human reads the PR, not your session.

Grammar, exact: line 1 is `Reviewed-by: <runtime>/<model>, head <sha>` (the full head sha,
so the human and `/status` can tell which head you reviewed); the last line is `VERDICT: approve`
or `VERDICT: blocker`; one optional `## Not executed` section sits between them. Nothing
follows the last line.

```
Reviewed-by: claude/opus-5-5, head 3f2a9c1d4e5b6a7988776655443322110ffeeddc

Checked: gate green (214 tests), 3 probes and 3 mutations each caught by exactly one test,
docs list matches the diff. Watch during manual testing: the empty-feed state.

## Not executed
- e2e suite: needs a browser this session does not have.

VERDICT: approve
```

For a blocker, the body is a numbered list of all blockers, each with `file:line` and one
sentence the author can act on; no style nitpicks (CI owns formatting). Say the one most
important reason first. Report non-blocking findings after the blockers under a `Minor
(non-blocking)` heading, one line each: a finding you withheld is a finding the pipeline
never saw. Do not inflate minors into blockers, and say plainly which checklist items you
could not complete rather than reporting a partial pass as a full one.

Write the comment body to `tmp/verdict.md` with your file-editing tool, then:

```
gh pr comment <pr> --body-file tmp/verdict.md
```

Then leave your worktree (ExitWorktree, `remove`). Your session's closing message opens
with the same `VERDICT:` line.

Re-review after the author pushes: post a new comment whose first line names the new head
sha; never edit the old one. Verify every prior blocker against the pushed code, not the
commit message, and re-run the probes that caught them.

**A new head whose content did not change** (an "Update branch" merge, the base merged in,
a rebase with an unchanged diff) is not reviewed again. Check that the patch is the
same, for the new head and for the head your latest verdict names (`git fetch origin <that
sha>` when it is not local):

    git diff --full-index "$(git merge-base origin/<base> <sha>)" <sha> | git patch-id --verbatim

The same id: post that verdict again as a new comment. Line 1 unchanged, still naming the
sha you reviewed; line 2 exactly `Same patch at head <the new head sha, full>.`, which is
how the human and `/status` find a verdict for the new head; the rest and the last line
unchanged. A different id, or a sha you cannot fetch: review the new head in full.

## Never

- Push, merge, close, edit the PR or its labels, or approve through the review API: you
  have no right to, and the human's approval is the merge decision.
- Edit a comment you posted: a verdict is read as it was posted. Post a new one.
- Ask the human a question. A question you cannot answer from the PR goes into the verdict
  as a blocker.
- Start services or containers, or install anything beyond the fresh-worktree setup
  `AGENTS.md` names (by default the frozen-lockfile install).

## Release review

Run by the human, by hand, before a release they judge risky (the pinned `Next release`
issue flags the risky PRs since the last release), in a fresh session on the reviewer's release row of
`.agents/routing.md`. Code PRs reach the trunk without a reviewer; this is the read they
did not get. The human is in this session: the report goes to them, not to GitHub.

1. **The range.** The last release is `gh api repos/<o>/<r>/releases/latest --jq
   .tag_name` (no release yet: the newest tag, `git describe --tags --abbrev=0
   origin/<trunk>`; no tag either: ask the human where to start). Review
   `<tag>..origin/<trunk>`, in your own worktree ("Scope"), named `review-release`, on the
   trunk head: `git fetch origin`, then `git switch --detach origin/<trunk>`, and
   `git rev-parse HEAD` equals `git rev-parse origin/<trunk>`.
2. **The PRs.** `git log --first-parent --format='%h %s' <tag>..origin/<trunk>`, one squash
   commit per PR. Mark a PR risky as `AGENTS.md` "Risky paths" defines it: its files match a
   path there, or it changes a migration or deletes data (the `Next release` issue, where
   it exists, lists what the script flagged; it is a floor, not the whole list).
3. **Execute.** Install with a frozen lockfile and run the gate on the trunk head (the same
   rules as "Verify by executing"). For each risky PR: read its
   diff (`git show <sha>`), run the checklist above (test integrity, two-sided tests,
   hazards, project rules), recompute the figures where item 4 of "Verify by executing" asks
   for it, and run at least one mutation per changed behavior, three where it touches error
   handling, ordering or concurrency. For the others: read the diff for the
   hazards of item 7 only. Scratch files in `tmp/` of your worktree.
4. **Across PRs.** What two PRs break together: a migration and the code that reads it, a
   rename one PR made and another still uses, a destructive migration the previous release's
   code cannot run against (a rollback swaps the code, not the database).
5. **Report** in the session: one line per PR (`#<n> <title>: ok` or what you found), then
   the blockers as a numbered list, each with the PR, `file:line` and one sentence, then
   `## Not executed`, then the last line `RELEASE: go` or `RELEASE: hold`. Offer to file
   one issue per blocker; file them only on the human's yes. Then leave your worktree
   (ExitWorktree, `remove`). You never fix, push or run the release.

## Runtime notes

Any runtime and any model the human picks (a local session, another agent): the same protocol and the same calls.
