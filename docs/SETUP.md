# SETUP — the human's one-time configuration

`docs/ADOPT.md` is the agent's page; this one is yours. Sections 1–3 are done once per
machine; sections 4–7 are done once per repository. `<owner>` and `<repo>` below are your
GitHub login and the repository name.

The manager and every local session run in **Orca** (section 3). Everything that must hold
lives on GitHub and in the repository. The reviewer routine (section 5) and the cloud
environment it runs in (sections 2 and 6) are claude.ai objects.

## 1. Identity

Everything runs under your own GitHub account: your own `gh auth` locally, the Claude GitHub
App in the cloud. There are no extra accounts and no tokens to create.

## 2. Cloud environment

One Claude cloud environment per adopting repository, named after it (`<repo>`). The
reviewer routine runs in it. In the Claude app (the environment picker, Cloud environments,
add one) the dialog's fields are, in order:

1. **Name**: the repository's name.
2. **Network access**: **Trusted**. The four levels are None, Trusted (package registries,
   GitHub and a list of common developer hosts), Full, and Custom, which the app labels
   "Limited" (an Allowed domains box and an "Allow package managers" checkbox). Trusted is
   enough for installing packages and reaching GitHub; widen it only for a host the project
   really calls.
3. **Network secrets**: none. The Claude GitHub App authenticates GitHub access; there is no
   `GH_TOKEN` secret.
4. **Setup script**: the adapted `templates/cloud-setup.sh` (section 6).
5. **Environment variables**, below the script, in `.env` format (section 6).

The repository is not chosen in the dialog: a session gets the repository of the folder it
is started from.

Cloud sessions reach GitHub through a proxy that blocks GraphQL: the pull-request and issue
subcommands of `gh` fail there, `gh api` (REST) works. Every playbook skill that may run in
the cloud uses `gh api` only.

## 3. Orca

Sessions use your own `gh auth` login. [Orca](https://www.onorca.dev/) runs Claude Code in
a terminal per git worktree. What the playbook relies on (observed with Orca 1.4 on the
first adopter, 2026-10-20):

- Add the repository as an Orca project. New worktrees are real `git worktree`s (Orca puts
  them under its own workspaces folder and prefixes their branches with your git user name;
  `/do` cuts its own `<type>/<short-name>` branch from the trunk, so that prefix never
  reaches a PR).
- Orca copies the gitignored files listed in `.worktreeinclude` into every new worktree.
- **Settings → Experimental → Orchestration: on.** `/do` checks `orca status --json`; when it
  answers, the manager starts each sub-issue's worker as an Orca orchestration worker in its
  own new worktree (`orca orchestration worker-start --worktree new-child`), waits for their
  reports, relays review blockers to the same worker and removes the worktree after the
  merge. Without it `/do` cannot start workers, and says so.
- Parallel workers run the gate at the same time. A project whose tests share one database
  needs a test database per worktree (derive its name from the worktree's directory), or
  its phases must run one after another.
- Model and effort are set in the session with `/model` and `/effort`. A worker gets them as
  `worker-start --model --effort` (`.agents/routing.md`).
- A review you start by hand runs in a fresh session on a new worktree from the PR's
  branch, **at the PR head**, never on the trunk: the `review` skill does not switch refs,
  and a reviewer on the wrong commit can only post a blocker.

## 4. The ruleset (per repository)

The order matters, because `pr-gates` triggers on `pull_request_target` and
`review-verdict` on `issue_comment`: GitHub runs those workflow files, and the scripts they
call, from the DEFAULT branch. On the adoption PR itself they do not run at all (no red, no
report), and until the adoption PR has merged they do not exist there. So:

1. **Before merging the adoption PR**, if an active ruleset already requires earlier check
   names (v1's `checks (type-check, lint, build, test)`, `gitleaks (secret scan)`,
   `PR body & title hygiene`, or the five of the playbook before the short check:
   `pr-hygiene`, `security`, `test-integrity`), edit it to require only `checks`. The old
   names never report any more, so the PR could not be merged otherwise. Keep enforcement
   Active; a temporary Repository-admin bypass is the alternative. A repository with no
   ruleset yet skips this step.
2. Merge the adoption PR (`checks` is the one that reports on it).
3. Set the repository variable `REVIEWER_LOGINS` (below), and create the `master-red` label
   if the agent did not (`gh label create master-red --color B60205`).
4. Open a throwaway PR with a code change, so that `pr-gates` reports and the reviewer
   posts a verdict (which sets `review-verdict`): the required-checks picker offers only
   names it has already seen, and GitHub refuses to save the rule with an empty list. Close
   it unmerged.
5. Edit (or create) the ruleset to require all three: `checks`, `pr-gates`,
   `review-verdict`.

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
  trunk opens a `master-red` issue); add `checks`, `pr-gates`, `review-verdict`.
  (`review-verdict` is a commit status, the others are check runs; add each by name. Where
  the picker offers a source for a required check, choose GitHub Actions for all three, so
  that a status of the same name set by another token does not satisfy the rule.)
- [ ] Everything else OFF, Copilot code review included.

Check the result rather than the form: `gh api repos/<owner>/<repo>/rulesets` lists
`protect-default` as `active`, and its dump shows `strict_required_status_checks_policy`
`false` and the three contexts. The ruleset editor needs an explicit Save click, and a
ticked-but-unsaved box looks like a saved one.

**Repository variable** `REVIEWER_LOGINS` = the login the reviewer's verdict comments appear
under: your own, for the routine and for a `/review` run by hand alike.

```
gh variable set REVIEWER_LOGINS --body '<login the verdict comments appear under>'
```

The `review-verdict` workflow ignores every comment whose author is not in this list.

## 5. The reviewer routine

Launch mode: **routine**, confirmed by the plumbing spike
(`docs/spikes/2026-10-review-plumbing.md`): it fires when a PR opens and on every push, and
the verdict lands about five minutes later. The routine lives on claude.ai. Until its
verdict lands, the PR lists `review-verdict` as "Expected" and cannot be merged.

Create a routine for the repository on claude.ai:

- Environment: `<repo>` (section 2).
- Trigger: a pull request is opened or marked ready for review, and a push lands on an open
  pull request (the `synchronize` event). If the routine UI offers fewer events, the spike
  records which ones; a trigger on open alone is not enough, because every push needs a
  fresh verdict.
- Model and effort: the reviewer row of `.agents/routing.md`.
- Prompt, literally: "Run `/review <pr>` as `.agents/skills/review/SKILL.md` describes, for
  the pull request this event names."

A routine is a research preview: a green run does not prove a verdict was written. The
`review-verdict` check is what counts, and `docs/RUNBOOK.md` says what to do when it reads
`no verdict`.

**Fallback, for a project the cloud cannot build**: the manager starts the reviewer as a
local session per PR head (an Orca orchestration worker on a new worktree from the PR's
branch), with the same prompt and the PR number filled in, once when the worker reports
the PR and again after every worker push. After the manager is gone, you run `/review <n>`
by hand.

## 6. Cloud environment in detail

What a cloud session is like (observed in a real session, not assumed):

- The setup script runs as root with the working directory `/home/user`; the repository is
  cloned to `/home/user/<repo>`.
- The default Node is 22. A project that needs a newer major installs it in the script.
  corepack's pnpm download fails, so pnpm is installed with `npm`.
- There is no Docker daemon (the `docker` CLI exists), so `docker compose` cannot start a
  database. PostgreSQL 16 is pre-installed, not running.
- The environment cache keeps files and data directories but not running processes. The role,
  the database and the schema the script made persist; the server does not, so the
  SessionStart hook (`.agents/cloud-session-start.sh`) starts it again in every session.
- A setup script that exits non-zero prevents the session from starting; one that runs over
  about five minutes is not cached and every session pays for it again.

**Setup script.** `templates/cloud-setup.sh` is the starting point; paste it into the Setup
script field and adapt the lines marked `ADAPT`: the repository name, the Node major from
`engines.node`, the pnpm version from `packageManager`, the role and database that the
project's `DATABASE_URL` names, and the project's test-database setup script. It logs to
`/tmp/setup.log`, never exits non-zero, sets the git identity, installs Node and pnpm,
installs with a frozen lockfile, starts PostgreSQL, creates the role and database when they
are missing and runs the test-database setup.

**Git identity (fill in the two lines at the top of the script).** Set
`git config --global user.name "<your GitHub name>"` and
`git config --global user.email "<your GitHub noreply or public email>"`. Without them the
cloud VM commits as its default user "Claude", and GitHub then adds
`Co-authored-by: Claude <noreply@anthropic.com>` to every squash merge, an AI attribution
the playbook forbids. GitHub's noreply address, `<id>+<login>@users.noreply.github.com`
(your numeric id and login; GitHub, Settings, Emails shows it), keeps your real address
private.

**Attribution settings.** The template's `.claude/settings.json` sets three keys under
`attribution`: `commit` and `pr` (both empty) replace the trailer Claude Code adds to
commit messages and the footer it adds to PR bodies, and `sessionUrl: false` omits the
claude.ai session link that cloud sessions otherwise add to commits and PR bodies, together
with a "Generated by Claude Code" footer. The cloud harness may still append that footer to
a comment; the `review-verdict` parser ignores it after the verdict line.

**Environment variables**, in `.env` format below the script:

```
DATABASE_URL=postgres://app:app@localhost:5432/app_test
BASH_DEFAULT_TIMEOUT_MS=600000
```

Add the app's other required non-secret variables (a build or a test that reads one fails
without it). Secrets do not belong here. `BASH_DEFAULT_TIMEOUT_MS` raises the two-minute
default command timeout to ten minutes, so a full test run needs no background juggling.
**Do not set a variable the test suite expects to be unset**: a suite that tests the
no-configuration path fails when the variable is present (one adopter's email tests failed
because `SITE_URL` was set). When unsure, leave it out and add it when a test or the build
names it.

The reviewer runs the gate in this environment. A project the cloud cannot build (memory
limits) runs its reviewer as a local Orca worker instead (section 5); the playbook's
`review` skill is the same in both.

## 7. The machine

- [ ] Orca: the project added, Orchestration on (section 3).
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
