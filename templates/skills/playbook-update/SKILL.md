---
name: playbook-update
description: Sync this repository against the current claude-playbook: read the lock, fetch the playbook, diff its templates against the installed files, show the differences, write on a yes and bump the lock. Use when asked to update, sync or check the playbook.
---

You are syncing this repository against the claude-playbook it was adopted from. The sync
touches protected paths (workflows, `.githooks`, `.agents`, `AGENTS.md`, `CLAUDE.md`,
`.claude/settings.json`): run it only when the human asks for it, and expect them to review
the PR with particular care.

**Rule 0 of the playbook's ADOPT document holds here too**: never overwrite a file without
showing its exact diff and getting a yes, one file at a time.

## 1. Read the lock

    cat .agents/playbook.lock

Lines: `commit <sha>` (the playbook commit last synced to), `synced <date>`,
`source <git url>` (where the playbook was cloned from), and optional `docs <file> <words>`
baselines written by `playbook-compact`. No lock: the repository was not adopted; stop and
say so.

## 2. Fetch the playbook

    git clone --depth 1 <source> <tmpdir>

A fresh clone every time, never a stale copy. Delete the temporary directory when done.

**Then check this file against the clone's copy of itself**
(`<tmpdir>/templates/skills/playbook-update/SKILL.md`). The file you are reading is the
installed copy, as old as the last sync, and the rules of the sync move too: a file changes
class, a new project-owned file appears. An old copy would offer to overwrite a file the
project now owns. If the two differ, read the clone's copy and follow it from step 3 on, in
place of this file, and say in the report that you did. The installed copy is then synced
like every other kept-identical file.

## 3. Fast path

If `git -C <tmpdir> rev-parse HEAD` equals the lock's `commit`: report `up to date at <sha>`,
still run step 5's diff of the project-owned files against the current templates (the lock
can say `up to date` while a hunk never reached them), give the doc-size report (step 6),
check the GitHub settings (step 7), write nothing the human did not say yes to, stop.

## 4. The delta

    git -C <tmpdir> fetch --unshallow
    git -C <tmpdir> log --oneline --name-only <lock commit>..HEAD

Report this first: which template files moved and why (the commit messages). If the lock's
commit is not in the history, say so and run the full comparison anyway.

## 5. Compare and sync

The mapping from template to installed path is the install table in the playbook's ADOPT
document (`ADOPT.md` in the clone's `docs` directory; read it there); the only value rendered
is the default branch name (`gh api repos/{owner}/{repo} --jq .default_branch`), which
replaces the template's one double-brace placeholder. For every template file, render it and
compare it with the installed file. Two classes:

- **Owned by the project, merged hunk by hunk**: `AGENTS.md`, `docs/RUNBOOK.md` and
  `.github/workflows/ci.yml` (they grow with the repository, and `ci.yml` has its steps
  trimmed to the project's scripts), `.github/workflows/release.yml` where it is installed
  (its `ADAPT` blocks are the project's), `.agents/scripts/gates-changed/protected.json`
  (the project adds its own gate files), `.claude/settings.json`,
  `.github/dependabot.yml` (it may carry extra ecosystems). These are never overwritten and never skipped:
  **on every run, the fast path included, diff the installed file against the CURRENT
  rendered template**, not against the delta between the two lock commits. A hunk that
  landed upstream long ago and never reached the project is exactly what this catches.
  Show the diff hunk by hunk, say for each what it is and why (the upstream commit message
  where there is one), and offer to apply it; apply a hunk only on the human's yes for
  that hunk. Merge, never overwrite: a hunk that is the project's own adaptation (an extra
  ecosystem, a trimmed step, a service the project starts, a path added to
  `protected.json`) is shown as such and not offered for removal. The merge of
  `.claude/settings.json` is by key: the template owns the `attribution` keys, its own
  `permissions.allow` entries (an installed entry that an upstream commit replaced, such
  as an old wildcard rule, is offered for replacement) and its own hook entries; every
  other key, allow rule and hook of the project stays.

  **When the diff is near-total** (most of the installed file's lines differ from the
  template, as when upstream rewrote `ci.yml`), hunk-by-hunk questions are noise: say so,
  list the project's own adaptations you found in the installed file (the extra services,
  the trimmed or added steps, the changed commands, the values in `ADAPT` blocks), and
  offer **whole-file replacement**: write the rendered template on the human's yes, then
  re-apply each listed adaptation on top of it, showing the result once as one diff
  against the fresh template. An adaptation that no longer has a place in the new shape
  (a step the template dropped) is named, not silently lost.
- **Kept identical to the playbook**: everything else adoption installed: the skills, the
  script modules with their tests, the other workflows, the PR template, the pre-push
  hook, the worker brief and routing files. Compare byte for byte; a difference is drift to
  sync. Show the diff, write on the human's yes.

**An action pin that is newer in the project is not drift**, in either class. Dependabot
bumps the `uses:` lines of the installed workflows on its own schedule (the commit sha and
the version in the comment after it), and the playbook's templates lag behind. Where the
only difference on a `uses:` line is a higher version in the project, keep the installed
line, do not offer the template's, and name the action and both versions in the report. A
pin that is older in the project is synced like any other difference.

Also report: template files that are new upstream and not installed (offer to install),
and installed files whose template was removed upstream (offer to delete). A removed
file is shown and confirmed, never deleted silently.

## 6. The doc-size report (every run, the fast path included)

`wc -w` over `CLAUDE.md`, `AGENTS.md`, any file they `@`-include, and `docs/RUNBOOK.md`.
Where the lock carries `docs` baselines, report growth since the last compaction. Noticeable
growth: suggest `/playbook-compact`. A signal, never a gate.

## 7. The GitHub settings (every run, the fast path included)

Read the live settings with `gh api` and compare them with what the playbook's
SETUP page (`SETUP.md` in the clone's `docs` directory), section 3, requires now: `repos/{owner}/{repo}` (merge methods, delete
branch on merge, auto-merge allowed), `repos/{owner}/{repo}/rulesets` and each ruleset's
dump (`protect-default` active, the required checks exactly as SETUP lists them, "up to
date" off), `repos/{owner}/{repo}/actions/variables` (a variable SETUP no longer names,
such as `REVIEWER_LOGINS`, is left over) and the `master-red` label. List each difference
with the exact command that fixes it. Run a fix only on the human's yes to that command,
one command per Bash call; never one the human did not see. A setting you cannot read (no
admin rights) is named, not guessed. Outside GitHub's reach, say it in one line when the
project used the automatic reviewer before (its lock predates its removal, or the removed
`review-verdict` files were installed): the claude.ai reviewer routine and its cloud
environment are deleted by hand.

## 8. Land it

One branch, one PR, `chore: sync playbook files`, with the lock rewritten in the same PR:

    commit <new playbook HEAD sha>
    synced <YYYY-MM-DD>
    source <git url>

Keep the existing `docs` lines. The PR body lists, per file, what changed and why (the
upstream commit messages). The PR touches the gates, so the human reviews it with
particular care.

## 9. The report (every run)

End with a report that a reader can check against this list:

- the lock commit and the playbook HEAD;
- per kept-identical file: synced, already identical, or declined;
- per project-owned file: identical to the template, or the hunks applied and the hunks
  **declined**. A run that found a difference in a project-owned file and applied nothing
  still says so: file name and the declined hunks, never silence and never "nothing to do";
- new and removed upstream files and what was decided;
- the doc-size report;
- the GitHub settings: matching, or each difference and whether it was fixed.

Checklist before reporting: every project-owned file listed in step 5 (`release.yml` only
where it is installed) was diffed against the current template (a missing one is named,
not skipped), and none was diffed only against the lock delta.
