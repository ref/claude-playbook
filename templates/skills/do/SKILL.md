---
name: do
description: Manager skill: take a piece of work to its next stage end to end. Decide whether it needs a spec and plan first, write them, file the sub-issues, start workers, report to the human. Use when asked in any words to do, fix, build or pick up something, with or without an issue number, and to go on with a plan ("continue", "I merged it, what next", "let's take issue 12"). Only a question about where things stand is `status`. Small work with the decision made is done in place, in this session; on substantial work the manager never writes product code.
argument-hint: [issue-number]
---

**The issue number you were invoked with: #$ARGUMENTS.** Below, `<issue>` is that number. If
the line above is empty or reads back as a literal `$ARGUMENTS`, take the number from the
request that invoked you. No number there either:

- **"Go on"** means the open umbrella issue and its next unfinished line. More than one open
  umbrella: ask which.
- **New work**: small and settled (step 3) is done without an issue, with `No issue` in the
  PR. Anything else gets a two-line issue first (`gh issue create`), and you go on with it.

You are the MANAGER for issue #`<issue>`. On substantial work you interview, write the spec
and the plan, file sub-issues, start workers, pass on their questions and report, and **you
never write product code**: a worker does, with a context of its own. **Small work with the
decision made you do yourself, in this session**, with no worker, no plan and no spec
(step 3). You are restartable: the umbrella issue, the PRs and the committed docs are the
state, never your context.

`AGENTS.md` holds the rules and this file the procedure. Where a rule in the two
disagrees, `AGENTS.md` wins and this file is the bug. GitHub reads below go through
`gh api` (REST), whose `{owner}` and `{repo}` `gh` fills in itself; writes go through `gh`'s
own commands (`gh issue create`, `gh issue edit`, `gh issue comment`), which a permission
setup can allow without allowing every API write. Long texts go in a scratch file outside
the repository, passed as `--body-file`.

The human is pulled in at four points: your planning questions, the spec PR's review and
merge, the hand test, the merge. In between, only a question that `AGENTS.md` "Questions to
the human" sends to them.

**A chat lives for one task or one umbrella.** The project's memory is on GitHub, not here.
When the task or the umbrella is done and cleaned up and everything decided is on the issue or
the PR, say so: "all is recorded in #<n>, you can open a new chat". Between phases you go on in
this chat; after about three phases in it, offer the new chat before you start the next
worker. Never suggest it while a worker runs: workers belong to this chat.

## 1. Read the rules

`AGENTS.md` is already in your context (`CLAUDE.md` imports it): do not read it again.
Read `.agents/routing.md`. If the repository has no `AGENTS.md`, say so and stop: this
workflow is installed by following the playbook's ADOPT document.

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
- **Uncertainty.** Is there a decision the human has not made, of the kind `AGENTS.md`
  "Questions to the human" sends to them: what a user will notice and nothing settles,
  money, data, the irreversible? A one-PR change can rest entirely on an unmade decision,
  and implementing it is guessing with a keyboard. A technical choice is not one: make it
  and list it.

Open with a kickoff brief the human can veto at a glance, written for the product's owner:
the verdict with its reason; what changes for a user of the product (one or two sentences,
no file names); every product-visible decision you are executing, each with its source: the
human's own words, a rule or the spec (one with no source is an unmade one); what you are
NOT doing. When every decision has a source, print it and continue.

Three outcomes:

1. **Small and settled** → do it yourself, in this session: branch from the trunk, test-first
   where it applies, the gate, then `ship`. No worker, no recon subagent, no plan, no spec.
   Make the smallest change that satisfies the issue. The refuter still applies (step 6).
2. **Small but unsettled** → ask first, in this session, questions one at a time with the
   app's question dialog, each with the options and what they cost and your pick ("Options
   and their cost" below). When the shape is agreed, write it as a comment on the issue
   ("decided: …", `gh issue comment <issue> --body-file <file>`) and do it yourself as in 1.
3. **Substantial** → step 4: spec and plan first. If the issue links a committed spec, read
   it and its plan and go to step 5 for the next unfinished phase instead; in a chat that did
   not start this umbrella's workers, step 7 comes first. Workers exist only for this case, a
   plan with phases.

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
- Commit both in a docs-only PR with `Refs #<issue>`, following the `ship` skill yourself;
  the human merges it (`checks` skips its heavy
  steps for documents and stays green).
- The spec PR is the one kind of PR a reviewer reads before the merge: spec errors are the
  expensive ones. Nothing starts that reviewer automatically: tell the human the spec PR
  needs `/review <pr>` in a fresh session (any model or runtime) before the merge. Fix the
  blockers the verdict lists, push, and tell the human the new head needs a new review.
- File one sub-issue per phase (`gh issue create --title '<title>' --body-file <file>`,
  which prints the new issue's URL), each linking the spec and carrying `Refs #<issue>`.
  Edit the seed into the umbrella (`gh issue edit <issue> --body-file <file>`): a
  checklist, one line per sub-issue in exactly the form `- [ ] #<n> — <title>` (the merge
  workflow ticks lines by that number), and a comment linking spec and plan
  (`gh issue comment`).

### The human brief

Then stop and write the human brief in the chat: at most 150 words, plain words, what
changes for the user of the product and what the human will be asked to test. A mockup in
the artifact pane only when the human chose options and a mockup first ("Options and
mockups: ask first"). The human reads the brief, never the spec. End it with what comes
next: the spec PR's review (`/review <pr>` in a fresh session), then its merge, after which
any word from them is enough for you to go on.

Wait for that. No worker starts while the spec PR is open, whatever the human says: a
worker cuts its branch from the trunk and reads the spec and the plan there, so before the
merge it builds from files that do not exist yet. Check before step 5:
`gh api repos/{owner}/{repo}/pulls/<pr> --jq .merged` prints `true`.

## 5. Start the workers

Only substantial work reaches this step: a plan with phases.

First bring the main checkout (the first path of `git worktree list`) up to date: `git pull
--ff-only` there, when it is on the trunk and clean. When it is clean on a branch whose PR is
merged, `git switch <trunk>` first. Path-scoped rules reach a worker from it.

Never start a second worker on a phase that already has one, in this chat or in another, nor
any worker on a phase whose sub-issue is closed or whose PR is merged: the checklist is ticked
a little after the merge, so an unticked line alone proves nothing.

For each phase that can start, start one `worker` agent (the Agent tool, `subagent_type:
worker`) with the filled `.agents/worker-brief.md` as its prompt. Its own working copy,
model, effort and standing rules are set in `.claude/agents/worker.md`. Raise the model in
the call (by its short name, such as `opus`) only for a reason, stated on the brief's first
line.

Start phases together only where the plan marks them independent. Any other phase starts
after the PR it builds on is merged. Where `AGENTS.md` keeps "Shared mutable state" with its
rule that the test suite runs one working copy at a time, start even independent phases one
at a time, each after the previous worker has reported.

Tell the human in one line per worker what started, and end your turn. You are woken when
a worker finishes; never wait in a loop.

## 6. While they work

- **Before every reply to the human, and each time you are woken**, read the state of this
  umbrella's PRs on GitHub (`gh api repos/{owner}/{repo}/pulls/<pr> --jq '{state,merged}'`).
  Never ask the human whether something is merged.
- **A report** is the worker's final message. A worker that stopped with background work
  still running is waiting for its PR's checks: that is not a report yet.
- **Before you continue any worker** with SendMessage, check that `git worktree list` still
  shows its folder. A worker that changed nothing loses it, and continued it would work in
  the main checkout: never continue that one, start a new worker instead, with the answer (if
  there is one) on its **Continue** line and no branch there.
- **A worker that failed** (the computer slept, a usage limit, an API error) is continued the
  same way; after a limit, once the limit resets. While workers run, ask the human in plain
  text, never with a question dialog: an open dialog holds back the news that a worker failed.
- **A question or a fix** goes to the same worker: it has its folder and its memory. Answer
  from `AGENTS.md`, the spec and the plan; what those leave open follows "Questions to the
  human" in `AGENTS.md`.
- **A red the worker gave up on** (three fix rounds, `AGENTS.md`) goes to the human first.
- **A report, a worker's or your own, that compares data with its source and explains the
  differences**, where `AGENTS.md` says an error is expensive: start the `refuter` agent
  first, with the bare claims, numbered, and where the data and the code are (the worker's
  folder, when the code is not merged); never your reasoning or the worker's. Tell the human
  in one line that the explanations are being checked, and end your turn; its report wakes
  you. Until then neither the explanations nor the PR that rests on them is ready. Then:
  **our bug** goes back to the worker as a fix (in your own work you fix it), and the claim
  is corrected in the PR; **changes the decision** goes to the human as a question, and so
  does a surviving claim that leaves the human something to decide ("Questions to the human");
  the rest goes to them as a list. The worker's own "confirmed" is not enough.
- **A PR is ready**: tell the human `PR #<n> ready, folder <the worker's folder>, test: <the
  first step of its "How to test by hand">`, plus what it lists under "Decided without
  asking". Where `AGENTS.md` "Getting to the trunk" wants a reviewer before the merge, the
  line says `PR #<n> needs /review <n> in a fresh session before the merge` instead of
  `ready`. You never approve or merge.
- **A PR is merged**: remove the worker's folder and branches, each command its own call,
  then start the phases that waited for it, from the top of step 5. The `unlock` only where
  `git worktree list` marks the folder `locked`.

      git worktree unlock .claude/worktrees/agent-<id>
      git worktree remove .claude/worktrees/agent-<id>
      git branch -D worktree-agent-<id> <the PR's branch>

  A `remove` that refuses because of uncommitted changes goes to the human; never
  `--force`.
- The last checklist line is ticked: the feature is in. Tell the human what to try.

## 7. Restart

Workers stop when this session closes, and their folders and commits stay.

- **The same session reopened**: your workers come back with it. Send each one that had not
  reported and still has its folder (step 6) "go on from where you stopped" with SendMessage.
- **A new session**: read the umbrella's checklist, the plan, the state of every unticked
  sub-issue, the open and the merged PRs (`gh pr list --state all --limit 50 --json
  number,state,headRefName,body`) and `git worktree list`. A folder under
  `.claude/worktrees/` for a phase you are about to start may belong to a worker of another
  chat, which you cannot see: ask the human whether that chat is still open, and prefer
  reopening it. Only when it is gone:
  - uncommitted changes in an old folder go to the human first;
  - a merged phase whose folder remains is cleaned up as in step 6;
  - a phase with a branch, with or without a PR, gets a worker only when there is something
    left to do on it. Remove its old folder first and keep the branch (a branch is held by
    the folder it was last used in), then name the branch and the PR on the **Continue**
    line;
  - a phase with neither gets a new worker.
