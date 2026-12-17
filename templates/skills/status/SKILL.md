---
name: status
description: Where are we, what is the plan, where did we stop: umbrella issues with their checklists, open PRs by stage with their checks, what merged since the last release with the risky PRs flagged, open issues, answered in the chat in at most twenty lines. Use when asked for status, progress, what is open, what is new or what the plan is. A request to go on with it is `do`.
---

It only reads: `gh pr list`, `gh issue list`, `gh api` for the latest release, and `git fetch` plus `git log` for what merged since. It writes nothing to GitHub or the working tree.

Read live, no page, no loop:

    gh issue list --state open --json number,title,body,labels
    gh pr list --state open --json number,title,body,headRefName,headRefOid,baseRefName,statusCheckRollup,author,comments,files
    gh pr list --state merged --limit 10 --json number,title,baseRefName,mergedAt

Then:

- **Umbrellas.** An open issue whose body carries a checklist of `- [ ] #<n>` and
  `- [x] #<n>` lines is an umbrella: count the ticked lines against the unticked.
- **PRs by stage.** For each open PR, in this order: waiting for checks (`checks` or
  `pr-gates` pending or red: name it); on a spec PR (any path in its `files` under
  `docs/specs/` or `docs/plans/`), a gates PR (its body has a `## Gates changed` section)
  or, where `.github/workflows/release.yml` does not exist, a risky PR (`AGENTS.md` "Risky
  paths"; the `pr-gates` comment opening `<!-- pr-summary` says what it found in the diff,
  a data deletion included, which the file names alone do not show), waiting for your review
  (no verdict for its head: suggest `/review <n>` in a fresh session) or blocked (that
  verdict is a blocker); ready for you
  (the checks green, and on a PR that needs a reviewer the approve), with the first line of its
  "How to test by hand". A verdict for the head is a comment opening `Reviewed-by:` whose
  first line ends `head <its head sha>`, or whose second line is `Same patch at head <its
  head sha>.` (the reviewer carries a verdict to a head with the same patch); the newest
  such comment counts.
- **Since the last release.** Where the open issue labelled `next-release` exists (`gh issue
  list --label next-release --json number,body`), it is this block: report its count and
  its "Before you press Release" lines, and skip the rest of this block. Otherwise: the last release: `gh api repos/{owner}/{repo}/releases/latest
  --jq .tag_name` (none: the newest tag; none either: skip this block). The PRs merged
  after it: `git fetch origin` then `git log --first-parent --format='%h %s'
  <tag>..origin/<trunk>`. A PR is risky as `AGENTS.md` "Risky paths" defines it: its files
  (`git show --name-only --format= <sha>`) and its `<!-- pr-summary` comment (`gh pr view <n>
  --json comments`). Report the count and each risky PR with what made it risky; any risky
  PR → suggest `/review release` in a fresh session before the release.
- **Open issues.** The ones no umbrella or open PR covers.

Answer in the chat in at most twenty lines: one line per umbrella (`#<n> <title>: 3 of
5 done`), one per PR (`#<n> <stage> — <what is next>`), the release block (`since v12: 7
PRs, risky: #41 migration, #44 auth`), then the uncovered issues as a single line. Say what you could not read rather than guessing.
