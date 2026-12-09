---
name: playbook-compact
description: Mercilessly compact this repository's accumulated agent memory (CLAUDE.md, AGENTS.md, docs/RUNBOOK.md and the spent specs and plans) without losing a single live rule. Use when asked to compact, clean, slim or prune the project docs.
---

You are compacting this repository's accumulated memory. The auto-loaded files (`CLAUDE.md`,
`AGENTS.md` and whatever they `@`-include) are paid for by EVERY session before it reads a
line of code, and lean context measurably improves the agent. These files grow by design (a
rule per incident) and nothing ever removes; this skill is the forgetting. The measure of
success is **nothing lost**, not a line count hit: there are deliberately no numeric
targets, because a hard cap makes an agent cut arbitrarily to fit.

**Own branch, own PR, never mixed with a playbook sync.** A sync changes mechanism; this
changes the project's memory. Ship by this repository's own rules; the normal independent
review applies, and the reviewer's question is "which live rule was lost?". The PR body
must answer it explicitly: `Live rules lost: none`, or list each loss with the human's
recorded yes. Everything deleted stays in git history; that, plus the review, is what makes
merciless safe.

## The knife: derivability

For every paragraph ask: could a fresh session derive this from the repository alone? Yes →
delete. No → keep, compressed to its facts. Three classes are non-derivable and stay:

- **Facts that live outside the repository**: server topology, hosting-panel configuration,
  the env-var inventory, external services. No session can read the human's server.
- **Knowledge bought by an incident**: the trap that cost a real bug. The lesson stays (one
  or two sentences); the story of discovering it goes.
- **Time-critical recovery paths**: the recipes needed the day production is down, when
  re-deriving costs the hour nobody has.

Prose that restates what a script or the code already says is the named example of
derivable: delete it and let the reader read the script.

**Touch only what you change.** Never re-wrap or re-flow a paragraph you are not otherwise
editing: a diff inflated by cosmetic re-wrapping buries the real deletions the reviewer
exists to interrogate.

## Per file

- **`CLAUDE.md` / `AGENTS.md`** (auto-loaded, the expensive ones). Rules stay, reasoning
  goes. A decision record shrinks to verdict plus unblock condition (plus date and issue
  ref); a superseded record shrinks to one line saying what superseded it. Narrative
  history becomes present-tense facts: what IS, not how it got here. A paragraph another
  loaded file already carries becomes a pointer.
- **Project rules leave `AGENTS.md` for `docs/rules/<topic>.md`.** `AGENTS.md` keeps the
  workflow (how work moves: branches, PRs, gates, review, routing) and a pointer map; a
  section of rules about one area of the product (the database, the frontend, email, a
  worker) moves whole into `docs/rules/<topic>.md`, read on demand by the task that touches
  that area, with one line in the map saying when to read it. The file opens with `paths:`
  frontmatter listing its area's globs (`---`, `paths:`, `  - "src/db/**"`, `---`), and
  gets a relative symlink `.claude/rules/<topic>.md` → `../../docs/rules/<topic>.md`, so
  Claude Code loads it when a session reads a matching file. Moving is not losing: the
  reviewer reads the rules file the map names for what the diff touches. A rule that every
  session needs before it reads a line of code (a Never line, a gate) stays.
- **`docs/RUNBOOK.md`.** Recipes only, and only non-derivable ones (the knife above).
- **`docs/specs/`: keep.** They are the repository's decision record and cost no context
  (read on demand). The hazard is a stale spec read as truth: where later work replaced a
  spec's design, add a superseded banner at its top naming what replaced it. Never delete.
- **`docs/plans/`: delete the spent ones.** A plan is construction scaffolding; once its
  umbrella issue is CLOSED it is spent. Verify closure with
  `gh api repos/{owner}/{repo}/issues/<n> --jq .state`, never guess; plans of open umbrellas
  stay.

## Protected: the human's explicit yes, item by item

Never compacted, moved or deleted on your own authority:

- Live rules: anything that changes how a session behaves today.
- The verdict and unblock condition of any decision record.
- Verified data-mapping references (field maps checked against a live system): re-deriving
  one costs live-system verification, not a file read.

## Procedure

1. **Measure**: `wc -w` per target file; note the totals.
2. **Report BEFORE writing**, per file: current size, what class of content goes (derivable
   prose, superseded records, narrative), what stays, and every protected item you propose
   to touch (each needs its own yes). Writing first makes the review theatre.
3. On the human's yes: apply, then re-measure the FINAL tree (the same `wc -w`, run after
   your last edit, so the numbers land in the same commit as the text they measure) and
   record the new baselines in `.agents/playbook.lock` as `docs <file> <words>` lines (create
   the file with only a header and `docs` lines if it does not exist yet; `playbook-update`
   fills the `commit` line at the next sync). `playbook-update` reads these to report growth.
4. One PR, before and after word counts in the body, `Live rules lost:` answered.
