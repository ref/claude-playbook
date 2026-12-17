---
name: playbook-update
description: Sync this repository against the current claude-playbook: read the lock, fetch the playbook, diff its templates against the installed files, show the differences, write on a yes and bump the lock. Use when asked to update, sync or check the playbook.
---

You are syncing this repository against the claude-playbook it was adopted from. The sync
touches protected paths (workflows, `.githooks`, `.agents`, `.claude`, `AGENTS.md`,
`CLAUDE.md`): run it only when the human asks for it, and expect them to review
the PR with particular care.

**Rule 0 of the playbook's ADOPT document holds here too**: never overwrite a file without
showing its exact diff and getting a yes, one file at a time. One exception, below: files
nobody changed in this project take a single yes together.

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
compare the kept-identical files byte for byte (step 5; a hand edit there is drift), give
the doc-size report (step 6), check the GitHub settings (step 7), write nothing the human
did not say yes to, stop. The project-owned files have no upstream change to offer.

## 4. The delta

    git -C <tmpdir> fetch --unshallow
    git -C <tmpdir> log --oneline --name-only <lock commit>..HEAD

Report this first: which template files moved and why (the commit messages). If the lock's
commit is not in the history, say so: every project-owned file then gets the full
comparison of step 5.

When the delta touches the ADOPT document (`ADOPT.md` in the clone's `docs` directory),
read what changed there (`git -C <tmpdir>/docs diff <lock commit> HEAD -- ADOPT.md`): a new
install step or a new check under "Verify the installation" was never run in this project.
Name each, and run it on the human's yes, the way ADOPT says.

## 5. Compare and sync

**Work in flight keeps the rules it started with.** Before the first write, look for it
(`git worktree list`, the open PRs): folders of workers under `.claude/worktrees/` mean a
manager may be in the middle of a phase. Name them and ask the human whether to wait. When
the delta adds a section the PR body must have (`.agents/scripts/pr-hygiene/`), an open PR
without it turns red at its next `pr-gates` run: say which PRs, and that adding the section
to the body is enough.

The mapping from template to installed path is the install table in the playbook's ADOPT
document (`ADOPT.md` in the clone's `docs` directory; read it there); the only value rendered
is the default branch name (`gh api repos/{owner}/{repo} --jq .default_branch`), which
replaces the template's one double-brace placeholder. For every template file, render it and
compare it with the installed file. Two classes:

- **Owned by the project, merged hunk by hunk**: `AGENTS.md`, `CLAUDE.md`,
  `docs/RUNBOOK.md`, `.worktreeinclude` and `.github/workflows/ci.yml` (they grow with the
  repository, and `ci.yml` has its steps trimmed to the project's scripts),
  `.github/workflows/release.yml` where it is installed (its `ADAPT` blocks are the
  project's), `.agents/scripts/gates-changed/protected.json` (the project adds its own gate
  files), `.claude/settings.json`, `.github/dependabot.yml` (it may carry extra
  ecosystems). These are never overwritten. **Offer only what changed in the playbook since
  the lock**, merged into the project's version: a difference from the current template
  that the playbook did not make is the project's own (a section it rewrote, a step it
  trimmed, a hunk it declined before) and is never offered for removal. Per file, render the
  template at the lock commit (`git -C <tmpdir> show <lock commit>:templates/<path>`) and at
  HEAD, both into scratch files, then:

      git merge-file -p -L installed -L lock -L playbook <installed file> <template at the lock> <template at HEAD> > <merged scratch file>

  The template unchanged between the two: nothing to offer, say so. Otherwise show
  `diff -u <installed file> <merged scratch file>` hunk by hunk, say for each what it is and
  why (the upstream commit message), and apply a hunk only on the human's yes for that
  hunk. A conflict block (the exit code counts them) is where the playbook and the project
  changed the same lines: show both sides and let the human pick or merge; a section the
  project moved elsewhere (`playbook-compact` moves sections of `AGENTS.md` into
  `docs/rules/`) is offered at its new place. The merge of `.claude/settings.json` is by
  key: the template owns the `attribution` keys, its own `permissions.allow` entries (an
  installed entry that an upstream commit replaced, such as an old wildcard rule, is
  offered for replacement) and its own hook entries; every other key, allow rule and hook
  of the project stays.

  **No template at the lock** (the lock's commit is not in the history, or the file is new
  upstream): compare the installed file with the current template instead, hunk by hunk,
  and name each hunk that is the project's own adaptation (an extra ecosystem, a trimmed
  step, a service the project starts, a path added to `protected.json`) rather than offer
  it for removal. When most lines differ, list the adaptations you found and offer
  whole-file replacement on a yes, re-applying each adaptation on top and showing the result
  once as one diff; an adaptation with no place in the new shape is named, not silently
  lost. The human may also ask for this full comparison on any file, to find a hunk that
  never reached the project.
  **A section with a value per project** (the two lines of `AGENTS.md` "Questions to the
  human") arrives with the template's defaults: when it is new here, ask the human for each
  value, as ADOPT describes them, and write the answers. Where "An error is expensive" is `yes`,
  set now or earlier, and "Risky paths" names no code that computes figures, ask ADOPT's
  question about those paths too.
- **Kept identical to the playbook**: everything else adoption installed: the skills, the
  script modules with their tests, the other workflows, the PR template, the pre-push
  hook, the worker brief and routing files, `.claude/agents/worker.md` and
  `.claude/agents/refuter.md`. Compare byte for byte; a difference is drift to
  sync. Sort the files that differ by comparing the installed one with the template at the
  lock commit. **The same** (nobody changed it here), and new upstream files whose path is
  still free in this project: show one list, a line per file saying what changed and why,
  offer the full diff, and write them all on one yes. **Different** (somebody changed it
  here), or a file that exists here with no template at the lock: show that file's diff and
  ask for it alone.

**An action pin that is newer in the project is not drift**, in either class. Dependabot
bumps the `uses:` lines of the installed workflows on its own schedule (the commit sha and
the version in the comment after it), and the playbook's templates lag behind. Where the
only difference on a `uses:` line is a higher version in the project, keep the installed
line, do not offer the template's, and name the action and both versions in the report. A
pin that is older in the project is synced like any other difference.

Also report: template files that are new upstream and not installed (kept-identical ones are
in the list above, offer the others here), and installed files whose template was removed
upstream (offer to delete). A removed file is shown and confirmed, never deleted silently. A skill comes with its symlink:
installing one also creates `.claude/skills/<name>` → `../../.agents/skills/<name>`
(Claude Code finds skills only there), and deleting one deletes its symlink.

## 6. The doc-size report (every run, the fast path included)

`wc -w` over `CLAUDE.md`, `AGENTS.md`, any file they `@`-include, and `docs/RUNBOOK.md`.
Where the lock carries `docs` baselines, report growth since the last compaction. Noticeable
growth: suggest `/playbook-compact`. A signal, never a gate.

## 7. The GitHub settings (every run, the fast path included)

Read the live settings with `gh api` and compare them with what the playbook's
SETUP page (`SETUP.md` in the clone's `docs` directory), section 3, requires now: `repos/{owner}/{repo}` (merge methods, delete
branch on merge, auto-merge allowed), `repos/{owner}/{repo}/rulesets` and each ruleset's
dump (`protect-default` active, the required checks exactly as SETUP lists them, "up to
date" off), `repos/{owner}/{repo}/actions/variables` and the `master-red` label. A variable
is left over only when the playbook itself once used it (`REVIEWER_LOGINS`); any other
variable belongs to the project and is not mentioned. List each difference with the exact
command that fixes it. A ruleset is changed whole: read it
(`gh api repos/{owner}/{repo}/rulesets/<id>`), change the one field in a scratch copy and
send the whole copy back (`gh api -X PUT repos/{owner}/{repo}/rulesets/<id> --input <file>`):
a `PUT` replaces the ruleset, so a body with only the changed part drops every other rule. Run a fix only on the human's yes to that command,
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
- per project-owned file: no playbook change since the lock, or the hunks applied and the
  hunks **declined**. A run that found a difference in a project-owned file and applied nothing
  still says so: file name and the declined hunks, never silence and never "nothing to do";
- new and removed upstream files and what was decided;
- that the new rules reach only sessions started after the merge: open a new chat, and let
  workers that are still running finish first;
- the doc-size report;
- the GitHub settings: matching, or each difference and whether it was fixed.

Checklist before reporting: every project-owned file listed in step 5 (`release.yml` only
where it is installed) was merged against the playbook's change since the lock, or given
the full comparison where no template at the lock exists (a missing file is named, not
skipped).
