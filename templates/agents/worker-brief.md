# Worker brief

The manager fills this template and starts a worker with it (`do` step 5): a Claude Code
session in its own Herdr tab, or a subagent outside Herdr. Model and effort are launch
settings taken from `.agents/routing.md`: the worker row, unless the manager states a
reason for more on the brief's first line.

```
<only when raising the worker row: "Raised because: <reason>">

**Repository:** <owner>/<repo>
**Base branch:** <trunk>
**Issue:** #<n>
**Spec:** <path under docs/specs/, or "none">
**Plan:** <path under docs/plans/, or "none">
**Phase:** <the plan's phase for this issue, or "whole issue">
**Manager:** <the manager's Herdr address, e.g. t17; or "subagent">
**Continue:** <"none"; or the branch (and PR #n) a previous worker left, its last report,
and the manager's answer or the red to fix>. With a branch here, `git fetch origin` and
`git switch <branch>` instead of cutting a new one, then go on from where that report
stopped.
**Definition of done:** the PR is open against the base branch; the full gate is green; the
pre-review (`/code-review` on your own diff) is done and its findings fixed; the PR body
sections are filled with real evidence; the wait after the PR (`ship` step 6) ended green
or needs the human; you have reported.
**Rules:** `AGENTS.md` is already loaded (`CLAUDE.md` imports it); read the spec, the plan
and the issue (body and
comments). Your worktree is new: set it up first the way `AGENTS.md` says a fresh worktree
is set up; where it says nothing, install the dependencies (`pnpm install
--frozen-lockfile`). Follow `.agents/skills/ship/SKILL.md` to open the PR.
**Scope:** the smallest change that satisfies the issue. No refactors. No tests beyond the
behavior you change. No tooling set up to produce evidence (no browser, no screenshot or
measurement pipeline). No subagents. If more seems needed, stop and report to the manager
instead of widening.
**Out of scope:** <the nearest thing someone might assume is included>
**Report:** one line to the manager: PR number, state, blocking item. A question for the
manager goes the same way. With an address on the Manager line, send it with
`hc send <address> '<line>'` and end your turn: a reply arrives as your next message. Send
only to a Claude session: `hc get <address> --json | jq -r .status.app` prints
`claude-code`. When it does not, or `hc send` refuses because the manager waits on a
dialog, end your turn with the line as your last message: the manager reads it from your
screen. With "subagent", the line is your final answer and ends your run for good: first
commit everything you changed (a work-in-progress commit is fine, no push needed) and name
your branch in the line, so the next worker can continue it.
```
