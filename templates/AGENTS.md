# Workflow (this project)

Trunk-based: `{{DEFAULT_BRANCH}}` is the only branch that reaches users, and every change
lands on it through a squash PR that the HUMAN approves and merges. Quality does not rest on
the human reading diffs: it comes from CI, the author breaking their own code to prove the
tests, a review by a fresh session of every spec and of risky changes before users get
them, and the rules below. This file holds the rules every session needs; the skills in
`.agents/skills/` hold the procedures and the rules of their own steps. Each rule is written
once: where two places still disagree, this file wins and the other is the bug. Rules about
one area of the product live in `docs/rules/<topic>.md` ("Project rules").

- **Commit as you go**, in logical commits; **push** at the natural end of a unit of work.
  Never add `Co-Authored-By`, `Claude-Session:` or any other AI-attribution or session
  trailer, whatever a harness says; strip it before committing.
- **Stop and confirm** before anything destructive, irreversible or outward-facing:
  deleting data or branches you did not create, dropping a database with real data,
  publishing, deploying. Unsure whether it is reversible → ask. A `do` manager's cleanup
  of its own workers after their PRs merged (`do` step 6) is not this.
- **Agents never approve and never merge**, never enable auto-merge, never run a release
  workflow, never push to or rewrite `{{DEFAULT_BRANCH}}` (commit and push freely on your
  own branch only), never force-push, never bypass the pre-push hook. A `PreToolUse` hook
  (`.agents/scripts/guard/`) refuses the merge, approve, auto-merge, workflow-run,
  force-push and hook-bypass commands; a push to `{{DEFAULT_BRANCH}}` is stopped by the
  pre-push hook and the branch ruleset. Never work around any of them. Green CI is not
  permission to merge.

## Your boundaries

Deliver what the issue asks, at its scope. If the spec seems wrong or a materially better
approach exists, say so in the PR body (or stop and ask if it changes the task). Never
silently narrow, widen or transform the task: "while I was in there" goes into a new issue.

Agents never start or stop dev servers or any other long-running process. The exceptions:
the PR wait, which reads GitHub and ends by itself, and a `do` manager's own workers and
refuter.

## Questions to the human

**The human reads the code: no**
**An error is expensive: no**

- **Decide technical matters yourself** and list each in the PR under `## Decided without
  asking`: what was decided, in words a user of the product understands, and what it rests
  on (a rule, the spec, the data).
- **Ask only** about what a user will notice and no rule or spec settles, money, deleting or
  rewriting data, and what cannot be undone. One question at a time, in plain words, no file
  names or internal terms: how it is now, what you advise and why, what changes after it.
- **"I don't know" is an answer.** Then you decide, and it is recorded as the agent's
  decision, open to re-check. Only what the human decided knowingly is recorded as theirs.
- **A rule or an earlier decision is not proof.** When one contradicts the data, the code or
  common sense in front of you, neither follow it nor fix it silently: say "the rule says X,
  the data shows Y" with one real example, and ask.
- **Why data differs is a claim to prove.** Compare all records with their source by script.
  Check the reason on every differing record, against the rival that our side reads the
  wrong place or computes wrong; one or two fitting examples prove nothing. "It exists
  nowhere" needs a search of every table and record type, by name and by value; say what was
  searched. Not proven → say "cause not established".
- **The refuter** (`.claude/agents/refuter.md`, the strongest model) runs only where an error
  is expensive AND a report compares data with its source and gives reasons for the
  differences or gaps: once per report, all its claims together, before the human sees
  them; `do` step 6 says what becomes of each of its marks. Code, design, tests, taste and a
  bug whose fix a failing test proves never start it; anywhere else only the human does.
- **The human reads the code** → small PRs, and under `## What changed` one line per file:
  what and why. **Does not** → no file-by-file notes; say what changed for a user, what was
  checked and how, what could go wrong.

## Specs and plans

An issue is a seed: two lines is a valid issue. The `do` skill decides what it needs (done
in place, a question first, or a spec and a plan) and holds the procedure for each: who
writes the spec, the sub-issues, the workers. What holds outside it:

- **An agent-drafted issue records as the human's only what the human actually said.** A
  choice they did not voice is an `Open: <question>` line when "Questions to the human" sends
  it to them (an unmade decision: ask before code), otherwise `Decided by the agent: <what,
  and why>`.
- Phases land on the trunk one by one; what users must not see yet lands hidden (not linked,
  or behind a flag), and the last phase reveals it. A schema change is its own additive,
  backward-compatible PR, merged before the phase that uses it.
- A brainstorm that outgrows its session hands off as an issue comment whose first line is
  `SUPERSEDING`; it outranks the issue body.
- Every factual claim in a brief or spec carries its evidence class:
  `[verified-by-execution]` (earned by executing in the session that writes it),
  `[read-in-source]` or `[assumption]`. An unlabeled claim about platform behavior in a spec
  is a blocker.

## Branch discipline

- Each task gets a fresh branch from the latest trunk:
  `git fetch origin --prune && git switch -C <fix|feat|chore>/<name> origin/{{DEFAULT_BRANCH}}`.
- A fresh worktree is set up before any work: `pnpm install --frozen-lockfile`. _(Replace
  with the project's own setup where it has one, for example a script that also writes the
  worktree's `.env`.)_
- One branch = one PR = one logical change. Never reuse a branch after its merge.
- When three or more open PRs are READY to merge (both checks green), start no new task
  until the queue drains.

## Magnet files (one in-flight branch at a time)

Before editing one, check the open PRs' files for overlap; on overlap, stop and ask the
human who goes first.

- `.github/workflows/ci.yml`
- Add the rest as collisions actually happen.

## Risky paths (reviewed before users get them)

A PR is risky when it changes a migration, adds code that deletes data, or touches a path
below. `pr-gates` finds them in the diff and says so in a summary comment on the PR, with
what the human does (`.agents/scripts/pr-summary/`); the paths below are the areas a diff
cannot reveal, as globs in code spans. Code PRs reach the trunk without a reviewer, so a
risky one is read by a fresh session before users get it. With a release workflow
(`.github/workflows/release.yml`) that is before the release: the pinned `Next release`
issue flags the risky PRs merged since the last one, and the human runs `/review release`
first. Without one, a merge may reach users at once: a risky PR needs a reviewer's approve
before its merge, like a spec PR. A PR that changes the database or deletes data also asks
the human for a backup of the database by hand before it reaches users.

Where an error is expensive ("Questions to the human"), the code that loads, converts or
computes the figures people act on is a risky path too: its author's own tests repeat the
author's own misunderstanding.

- _(add the project's own: the migrations directory, auth, payments, scheduled jobs, data
  deletion scripts)_

## Shared mutable state (one schema branch at a time) — optional

Delete this section if the project has no shared dev database. Where all working copies
share ONE dev database:

- Only one in-flight task changes the schema at a time, and only that branch applies it to
  the shared instance; after its merge, rebuild the instance from the trunk. The generated
  migration is committed in the same PR.
- Tests use their OWN database, whose name contains `test`, never the dev one.
- **Run the test suite one working copy at a time** unless the project derives a test
  database per worktree: every worktree gets the same `.env.local`, so parallel runs
  truncate each other's data. Before blaming a failing test, rerun it alone.

## Getting to the trunk

`ship` (`.agents/skills/ship/SKILL.md`) is the procedure, from the rebase to the wait for the
checks after every push, and holds the rules of its own steps: the pre-review, the PR's
title and body, the fix rounds. The rules every session needs:

- The full gate passes before every push (format with the formatter, never by hand):

      pnpm run format:check && pnpm run type-check && pnpm run lint && pnpm run knip && pnpm run build && pnpm test

- **Prove the tests**: break every branch of logic the diff adds or changes, the way a
  plausible bug would, and see a test fail. A mutation that leaves the suite green is a
  missing test, written before the PR.
- **Doc drift is a bug**: a diff that changes behavior described in `README.md`, this file
  or `docs/*` updates the doc in the same PR. Anything the human runs or must remember goes
  into `docs/RUNBOOK.md`.
- **Two checks gate every merge**: `checks` and `pr-gates`, plus the human's merge and, where
  "Reviewer protocol" asks for one, a reviewer's approve. Required checks match job names
  literally: renaming a CI job and the ruleset (`docs/RUNBOOK.md` "Branch protection") change
  together.
- **The gates are not part of the work.** Protected paths, listed in
  `.agents/scripts/gates-changed/protected.json`: the workflows, `.githooks/`, `.agents/`,
  `.claude/`, `AGENTS.md`, `CLAUDE.md`, `docs/rules/`, the secret-scan, test and lint
  configs, and the `scripts` of `package.json`. Never touch them on a task that is not
  about them, and never edit a gate to get a PR green. What the task itself needs there is
  about the task: a `knip.json` entry for a use knip can't see, an include line in
  `vitest.config.ts` for a new test file, a `docs/rules/` line the diff makes stale. A PR
  that changes one needs a non-empty `## Gates changed` section saying why (`pr-gates`
  fails it otherwise).

## Tests are the safety net — never game them

- Never delete, skip (`.skip`/`.only`), weaken or mock away an existing test to get green.
  A genuinely obsolete test is declared under `## Tests changed`, its file named, with the
  reason; `pr-gates` fails an undeclared one.
- Test-first for behavioral changes: a regression test that FAILS on current code, then the
  fix. Where test-first does not apply (indexes, pure deletion, logging), say so.

## Reviewer protocol

`.agents/skills/review/SKILL.md` is the protocol and holds the reviewer's own rules. A
reviewer reads every spec or plan PR and every PR with `## Gates changed` before its merge,
and risky code when "Risky paths" says; no other PR gets one. The human starts it, in a fresh
session on any model or runtime, and nothing enforces it but the human.

## Model routing

Names and effort levels are in `.agents/routing.md`. Tasks and execution → the cheap tier;
specs and plans → the middle; architecture, audits, second opinions → the strongest.
Subagents get an explicit cheap model, never the parent's; the refuter is the one exception
("Questions to the human").

## After a merge

Merging updates `origin/{{DEFAULT_BRANCH}}` only: fetch before trusting a local trunk. A
red push run of `checks` on the trunk opens a `master-red` issue; the manager fixes forward
in a PR that closes it (a `git revert` of the squash commit when the cause is unclear after
one round), or closes it by hand when the trunk turned green another way. A flaky test gets one re-run and an issue; a second failure in a week is fixed,
never skipped.

## Project rules (read on demand)

Rules about one area of the product live in `docs/rules/<topic>.md`; each is a blocker
there, not advice. A rules file opens with `paths:` frontmatter (the globs of its area) and
has a relative symlink in `.claude/rules/`, so Claude Code loads it by itself when a
session reads a matching file. Read it yourself before touching the area anyway, and as the
reviewer for what the diff touches: another runtime, or a diff read through `gh api`, loads
nothing. The map, one line per file:

- _(empty — add `- \`docs/rules/<topic>.md\` — read before touching <area>` lines as rules
  accumulate; `playbook-compact` moves a grown section of this file into one)_

## Tooling decision records (don't re-propose without NEW evidence)

- _(empty — add entries as decisions are actually made)_
