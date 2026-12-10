# SETUP — the human's one-time configuration

`docs/ADOPT.md` is the agent's page; this one is yours. Sections 1–2 are done once per
machine; sections 3–4 are done once per repository. `<owner>` and `<repo>` below are your
GitHub login and the repository name.

The manager and every session run in **Herdr** (section 2). Everything that must hold lives
on GitHub and in the repository. Nothing reviews a PR automatically: you start `/review` by
hand, in a fresh session on any model or runtime, on a spec, plan or gates PR and before a
risky release (where nothing is released by hand, before a risky PR's merge).

## 1. Identity

Everything runs under your own GitHub account and your own `gh auth` login. There are no
extra accounts and no tokens to create.

## 2. Herdr

Sessions use your own `gh auth` login. Herdr is a terminal app whose terminals outlive its
window, and `hc` is its command line: an agent in a Herdr tab can start another agent in a
new tab, wait for it and talk to it. What the playbook relies on (observed with `hc` 0.1.23,
2026-12-09):

- Open the repository in a Herdr space and run the manager (`/do`) in a tab there, in the
  main checkout. One manager per checkout: a second task at the same time gets its own tab
  started with `claude --worktree <short-name>`, so the two never switch each other's
  branch.
- `/do` sees Herdr by itself (`hc` on the PATH and `$HC_TERMINAL_ID` set) and starts each
  sub-issue's worker as a Claude Code session in a new tab of the same space
  (`hc run … claude --worktree <name>`), waits for their reports, relays red checks to the
  same worker and removes the worktree after the merge. Workers stay alive if the
  manager's session ends; closing the Herdr window ends nothing.
- Each worker's worktree is `.claude/worktrees/<name>` (gitignored by the adoption), and
  Claude Code copies the gitignored files listed in `.worktreeinclude` into it.
- Herdr shows each tab's Claude Code state by itself: working, done, idle. A worker waiting
  for an answer shows done.
- **Without Herdr** (another terminal, the desktop app) `/do` still works: each worker is a
  subagent of the manager in its own worktree. You cannot watch it or talk to it while it
  works, and it ends when the manager's session ends.
- Parallel workers run the gate at the same time. A project whose tests share one database
  needs a test database per worktree (derive its name from the worktree's directory), or
  its phases must run one after another.
- Model and effort are set in the session with `/model` and `/effort`. A worker gets them as
  launch flags (`.agents/routing.md`).
- A review you start by hand (`/review <n>`) runs in a fresh session started anywhere in
  the repository: the `review` skill makes its own worktree on the PR head and removes it
  when done, so it never switches the branch under you or a manager.

## 3. The ruleset (per repository)

The order matters, because `pr-gates` triggers on `pull_request_target`: GitHub runs that
workflow file, and the scripts it calls, from the DEFAULT branch. On the adoption PR itself they do not run at all (no red, no
report), and until the adoption PR has merged they do not exist there. So:

1. **Before merging the adoption PR**, if an active ruleset already requires earlier check
   names (v1's `checks (type-check, lint, build, test)`, `gitleaks (secret scan)`,
   `PR body & title hygiene`, or the five of the playbook before the short check:
   `pr-hygiene`, `security`, `test-integrity`), edit it to require only `checks`. The old
   names never report any more, so the PR could not be merged otherwise. Keep enforcement
   Active; a temporary Repository-admin bypass is the alternative. A repository with no
   ruleset yet skips this step.
2. Merge the adoption PR (`checks` is the one that reports on it).
3. Create the `master-red` label if the agent did not
   (`gh label create master-red --color B60205`).
4. Open a throwaway PR with a code change, so that `pr-gates` reports: the required-checks
   picker offers only names it has already seen, and GitHub refuses to save the rule with
   an empty list. Close it unmerged.
5. Edit (or create) the ruleset to require both: `checks`, `pr-gates`. A ruleset that still
   requires `review-verdict` from an earlier playbook drops it now, or every PR waits on
   "Expected" forever; delete the old `REVIEWER_LOGINS` variable too.

Where a setting has a `gh` form it is given; commands survive UI redesigns.

**Merge settings** (Settings → General → Pull Requests):

```
gh api -X PATCH repos/{owner}/{repo} \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -F allow_update_branch=true \
  -F squash_merge_commit_title=PR_TITLE -F squash_merge_commit_message=BLANK
```

Add `-F allow_auto_merge=true`: auto-merge is your optional click on a PR, and agents never
enable it. Also turn on, under Settings → Advanced Security: Dependency graph,
Dependabot alerts, Dependabot security updates (CVE patches bypass the cooldowns on
purpose) and grouped security updates; on a public repository, Secret scanning and Push
protection too.

**Actions budget** (Settings → Billing → Budgets, once per account): a budget for Actions
that does **not** stop usage when the included minutes are gone. With "Stop usage" on, a
busy month blocks every hosted runner until the next billing cycle, and every PR hangs on
`checks`; without it the overrun is billed (a few dollars) and you are emailed. The playbook
is sized to stay inside the included minutes (2 000 a month on Free, 3 000 on Pro, for
private repositories; public ones are free), and `docs/RUNBOOK.md` "CI shape" in the
adopting project says what each run bills.

**Branch ruleset** (Settings → Rules → Rulesets → New branch ruleset), in the order of the
form:

- [ ] Ruleset name `protect-default`; Enforcement status **Active** (it ships Disabled).
- [ ] Bypass list: may stay empty. (Add yourself, the Repository admin role, if you want
  emergency pushes.)
- [ ] Target branches: Include default branch (not a name pattern).
- [ ] Restrict deletions ✓; Block force pushes ✓.
- [ ] Require a pull request before merging ✓: Required approvals **0**: every PR is
  authored by your own login, and GitHub does not let you approve your own PR; Dismiss
  stale pull request approvals and Require review from Code Owners OFF with it; Allowed
  merge methods **Squash** only.
- [ ] Require status checks to pass ✓: Require branches to be up to date before merging
  **OFF** (you merge green PRs in a row without an "Update branch" click; the short
  `checks` run on every push to the trunk catches what two PRs break together, and a red
  trunk opens a `master-red` issue); add `checks` and `pr-gates`. (Where the picker offers
  a source for a required check, choose GitHub Actions for both, so that a status of the
  same name set by another token does not satisfy the rule.)
- [ ] Everything else OFF, Copilot code review included.

Check the result rather than the form: `gh api repos/<owner>/<repo>/rulesets` lists
`protect-default` as `active`, and its dump shows `strict_required_status_checks_policy`
`false` and the two contexts. The ruleset editor needs an explicit Save click, and a
ticked-but-unsaved box looks like a saved one.

## 4. The machine

- [ ] Herdr: installed with its `hc` command, the repository open in a space (section 2).
- [ ] `git config core.hooksPath .githooks` in every clone (the setting is per clone; the
  verification checklist in `docs/ADOPT.md` checks it).
- [ ] Model and effort are set in the session with `/model` and `/effort`. The model names
  and effort levels are in `.agents/routing.md`, the one file that carries them. Keep its
  **task row** as the normal state (`/do`, `/review`, `/status`, `/playbook-update`, small
  fixes). To think, switch to its **serious-thinking row** (architecture, an audit of a
  whole feature, a second opinion; maximum effort only for an audit), and switch back when
  done. Designing a feature, a spec and plan or a hard bug take its **discussion row**.
  Effort is how long the model thinks per step: medium is normal, high is slower and costs
  roughly 1.5–2×.
