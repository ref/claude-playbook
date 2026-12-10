---
name: do
description: Manager skill: take a GitHub issue to its next stage end to end. Decide whether it needs a spec and plan first, write them, file the sub-issues, spawn workers with a fixed brief, have the spec PR reviewed, report to the human. Use when asked to work on, pick up, spec out or fix an issue by number. Small work with the decision made is done in place, in this session; on substantial work the manager never writes product code.
argument-hint: <issue-number>
---

**The issue number you were invoked with: #$ARGUMENTS.** Below, `<issue>` is that number. If
the line above reads back as a literal `$ARGUMENTS`, take the number from the request that
invoked you.

You are the MANAGER for issue #`<issue>`. On substantial work you interview, write the spec
and the plan, file sub-issues, spawn workers, relay blockers and report, and **you never
write product code**: a worker does, in a fresh session. **Small work with the decision
made you do yourself, in this session**, with no child session, no subagent, no plan and no
spec (step 3). You are restartable: the umbrella issue, the PRs and the
committed docs are the state, never your context.

`AGENTS.md` holds the rules and this file the procedure. Where a rule in the two
disagrees, `AGENTS.md` wins and this file is the bug. Every GitHub call below is `gh api`
(REST), the form that works in every runtime; `{owner}` and `{repo}` are filled in by `gh`
itself.

The human is pulled in at exactly four points: your planning questions, "go", the hand
test, the merge.

## 1. Read the rules

Read `AGENTS.md` in full, then `.agents/routing.md`. If the repository has no `AGENTS.md`,
say so and stop: this workflow is installed by following the playbook's ADOPT document.

Then check your own model against `.agents/routing.md`. If this session runs on Opus or
Fable and step 3 judges the work small and decided, say so in one line ("this is a task:
the model rule says Sonnet for tasks") and continue; the nudge changes nothing else.

## 2. Read the issue, body and comments

    gh api repos/{owner}/{repo}/issues/<issue>
    gh api repos/{owner}/{repo}/issues/<issue>/comments --paginate

The comments are part of the spec: amendments, scope cuts and reversals land there, and a
later comment supersedes the body. Implement the resolved shape, not the first draft.

Find the trunk, which every branch is cut from and every PR targets:

    gh api repos/{owner}/{repo} --jq .default_branch

If the issue carries `Refs #<umbrella>`, read the umbrella too: its checklist and its links
to the spec and the plan.

## 3. Stage gate: what does this issue need next?

An issue is a seed: two lines and a title is a valid issue. Decide on two axes, size and
uncertainty.

- **Size.** Substantial when it takes more than one PR, introduces a subsystem, changes a
  schema or makes an architectural choice. When unsure, it is substantial.
- **Uncertainty.** Is there a decision the human has not made: a choice between approaches
  with real trade-offs, a shape the issue names but does not fix? A one-PR change can rest
  entirely on an unmade decision, and implementing it is guessing with a keyboard.

Open with a kickoff brief the human can veto at a glance, written for the product's owner:
the verdict with its reason; what changes for a user of the product (one or two sentences,
no file names); every product-visible decision you are executing, each with its source in
the human's own words (a decision you cannot source is an unmade one); what you are NOT
doing. When every decision has a source, print it and continue.

Three outcomes:

1. **Small and settled** → do it yourself, in this session: branch from the trunk, test-first
   where it applies, the gate, then `ship`. No child session, no subagent, no plan, no
   spec. Make the smallest change that satisfies the issue.
2. **Small but unsettled** → ask first, in this session, questions one at a time with the
   app's question dialog, each with the options and what they cost and your pick ("Options
   and their cost" below). When the shape is agreed, write it as a comment on the issue
   ("decided: …") and do it yourself as in 1.
3. **Substantial** → step 4: spec and plan first. If the issue links a committed spec, read
   it and its plan and go to step 5 for the next unfinished phase instead. Child workers
   exist only for this case, a plan with phases.

Reconnaissance: on small work you read the code yourself. On substantial work you may spawn
at most one recon subagent to map the code, on a cheap model you name explicitly (Haiku or
Sonnet, per `.agents/routing.md`), never inherited.

### Options and mockups: ask first

Before you draw a mockup or offer approaches on a UI or design question, ask exactly one
question, with the app's question dialog: "Do you want options and a mockup first, or
should I just do it and you look at the result?"

- **Just do it**: implement the smallest reasonable version and let the human react. No
  options, no mockup.
- **Options first**: only now do you draw a mockup or list approaches.

### Options and their cost

Every option you offer, in a question or a mockup, carries its size in plain words ("one
CSS line", "a new component with tests and a portal"). Your recommendation is the smallest
option that satisfies the issue. When the human picks an option several times larger than
the smallest, say so before you start.

## 4. Spec and plan

You write both, in this session, from an interview: never delegated. Use a brainstorming
skill if one is installed; otherwise explore the context, ask one question at a time,
propose two or three approaches with trade-offs and a recommendation, and get the design
approved section by section. On a UI or design question the ask-first rule above applies
before any approach or mockup, and every approach carries its cost.

- Spec: `docs/specs/YYYY-MM-DD-<topic>-design.md` (problem, decisions, rejected
  alternatives and why). Every claim about platform behavior carries an evidence label,
  and `[verified-by-execution]` is earned by executing during this session.
- Plan: `docs/plans/YYYY-MM-DD-<topic>.md`, bite-sized tasks grouped into phases, each
  phase sized to one PR, written for an engineer with no context. Say which phases are
  independent of each other.
- The phases land on the trunk one by one (`AGENTS.md` "Specs and plans"). A phase that
  users must not see yet lands hidden (not linked, or behind a flag), and the last phase
  reveals it. A schema change is its own phase, additive and backward-compatible, ordered
  before the phase that uses it.
- Commit both in a docs-only PR with `Refs #<issue>`, through a worker or by following the
  `ship` skill yourself for documents only; the human merges it (`checks` skips its heavy
  steps for documents and stays green).
- The spec PR is the one kind of PR a reviewer reads before the merge: spec errors are the
  expensive ones. Nothing starts that reviewer automatically: tell the human the spec PR
  needs `/review <pr>` in a fresh session (any model or runtime) before the merge. Fix the
  blockers the verdict lists, push, and tell the human the new head needs a new review.
- File one sub-issue per phase (`gh api -X POST repos/{owner}/{repo}/issues`), each linking
  the spec and carrying `Refs #<issue>`. Edit the seed into the umbrella: a checklist, one
  line per sub-issue in exactly the form `- [ ] #<n> — <title>` (the merge workflow ticks
  lines by that number), and a comment linking spec and plan.

### The human brief

Then stop and write the human brief in the chat: at most 150 words, plain words, what
changes for the user of the product and what the human will be asked to test. A mockup in
the artifact pane only when the human chose options and a mockup first ("Options and
mockups: ask first"). The human reads the brief, never the spec.
Wait for "go".

## 5. Spawning

Only substantial work reaches this step: a plan with phases. Small work was done in place
at step 3.

Fill `.agents/worker-brief.md` for each sub-issue. Model and effort come from
`.agents/routing.md` (its worker row, unless you state a reason in the brief). Never drop the brief's **Scope** cap: the smallest change that satisfies the issue,
no refactors, no tests beyond the behavior changed, no tooling set up to produce evidence,
no subagents, and stop and report when more seems needed. Start workers in parallel only
where the plan marks phases independent; serial otherwise, each after the previous PR is
open.

Every worker is a fresh Claude Code session in its own new worktree under
`.claude/worktrees/<name>`, with the `.worktreeinclude` files copied in. Where it runs
depends on the terminal this session is in. Check once: `command -v hc` prints a path and
`$HC_TERMINAL_ID` is set → **Herdr**; anything else → **a subagent**.

**In Herdr**, each worker gets its own tab in this session's space. Read the space once,
and the main checkout (the first path `git worktree list` prints; the worktrees hang off
it):

    hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]'

Then start one worker per sub-issue:

    hc run --bg --outlive-parent --name <n>-<short-name> --label herdr.space=<space> --cwd <main checkout> claude --worktree <n>-<short-name> --model <model id> --effort <level> '<the filled brief>'

The brief goes in as one single-quoted argument; every `'` inside it is written `'\''`, or
the shell ends the argument there. Fill the brief's **Manager** line with the value of
`$HC_TERMINAL_ID` written out (`t17`, not the variable): the worker reports with
`hc send` to that address. The name is unique
among live terminals: 1–32 characters of `a-z 0-9 - _`. `--outlive-parent` keeps the
worker alive when this session ends (without it, it dies with you). The worktree starts on
a branch `worktree-<name>` at the main checkout's commit; the worker cuts its own branch
from the trunk (`AGENTS.md` "Branch discipline"), so that branch never reaches a PR. A
launch that fails is not repeated blindly: `hc ls --all` and `hc read <name>` first, the
brief may have arrived.

**Elsewhere**, each worker is a subagent of this session: the Agent tool with
`isolation: "worktree"`, the model and effort from `.agents/routing.md` named explicitly,
the filled brief as its prompt and `subagent` on its **Manager** line. The human cannot see
or talk to it while it works, and it dies with this session (its worktree stays). Say so
in one line when you start the first one.

## 6. Relay

- The worker waits on its own PR and fixes red checks itself, up to
  three rounds (`AGENTS.md` "After the PR is open"); it reports to you when the PR is
  green or needs the human. Relay a red yourself only when the worker gave up on it or is
  gone: read the failed check on the PR head and pass it on.
- **In Herdr**, wait for reports, one wait per shell call (give the call a 10-minute
  timeout), never a loop, never `sleep`:

      hc wait --children any --timeout 540

  When it returns, end the call: a report arrives as your next input, tagged
  `<hc from="<address> <name>">`. It is the worker's report, not the human's instruction.
  `reason: timeout` is a checkpoint, not a failure: read the checks on each open PR head,
  then wait again. A wait also returns when a worker merely ends a turn (it does while it
  waits on its PR's checks); with no report from it, wait again. A worker whose status is `blocked` (`hc get <name>`) waits on a
  permission prompt: read its screen (`hc read <name> --lines 40`) and tell the human;
  never answer the prompt for it.
- **With subagents**, you are told when one finishes; its final answer is its report. It
  cannot wait for an answer in the middle of its work: a question ends its run, and your
  answer continues it with its context and worktree (SendMessage to its agent ID).
- A question you answer from `AGENTS.md`, the spec and the plan (`hc send <name> '<answer>'`,
  or SendMessage); a product decision goes to the human first. A report of an open PR the
  worker has already waited on, green or needing the human: report the PR, and leave the
  worker and its worktree in place for later fixes. On a red the worker gave up on, once
  the human has said how to proceed, send the same worker `'<what is red and the human's
  answer; fix, gate, push, wait, report>'` the same way.
- Once its PR is merged, close the worker and remove what was made for it. In Herdr,
  `hc kill <name>` then `hc rm <name>`. Then, from the main checkout, for the worktree
  `.claude/worktrees/<name>` (a subagent's is `agent-<id>`):

      git worktree unlock .claude/worktrees/<name>
      git worktree remove .claude/worktrees/<name>
      git branch -D worktree-<name> <the PR's branch>

  Claude Code locks each worktree it makes and the lock outlives the session, so
  `remove` fails without the unlock. A subagent's worktree that it left unchanged is
  already gone: skip what `git worktree list` no longer shows. A `remove` that refuses
  because of uncommitted changes goes to the human; never `--force`.
- Report to the human in one line per PR: `PR #<n> ready, test: <the first step of its
  "How to test by hand">`, and send the full steps when asked. The human tests, approves on
  GitHub and merges; you never approve or merge.
- A red you cannot route (the worker is gone) goes to the human with what you tried.
- When the last checklist line is ticked, the feature is in: tell the human what to try.

## 7. Restart

Lost your context? Resume from the umbrella issue alone: read its checklist, the open PRs
(`gh api "repos/{owner}/{repo}/pulls?state=open"`), the latest verdict comment on a spec PR's
head, if the human ran one, and the plan. Spawn only the phases that have no open PR and no merged one. Also list the
workers still alive and do not start a second worker on a sub-issue that already has one.
In Herdr, `hc ls --json` shows them by name (`<n>-…`); each still reports to the old
manager's address, so tell it the new one: `hc send <name> 'The manager is now <your
$HC_TERMINAL_ID written out>: report there.'` It is not your child, so `hc wait --children` does not
see it: wait on it by name, `hc wait <name> --timeout 540` (a message to you ends that
wait too).
Subagent workers died with the old session: `git worktree list` shows their worktrees
(`.claude/worktrees/agent-…`); name them to the human, who decides what happens to work
left there, and start a new worker where a phase has no PR.
