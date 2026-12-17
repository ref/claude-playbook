# ADOPT.md — how an agent installs this workflow

You are an agent, installing the claude-playbook workflow into the repository you are
currently in. This page is a document you follow, not a skill: a skill cannot be invoked
before it is installed. Fetch the templates with a shallow clone into a temporary directory
(delete it when done), using the repository address the human named when they sent you here:

    git clone --depth 1 <playbook url> <tmpdir>

If the current directory is not a git repository, stop and say so. The human has set up the
machine part of `docs/SETUP.md` (§1–§2) once; this page installs the files, and
`docs/SETUP.md` §3–§4 is their part afterwards.

This page gives you GOALS and BOUNDARIES, not a script. Handle the unforeseen with judgment
(an odd toolchain, a file that does not fit the table) and say what you found and what you
chose. Where a choice is genuinely the human's (it costs money, deletes something, changes
their habits), ask. Report what you detected before writing anything.

## Rule 0 — existing files are the human's, not yours

Outranks everything below. **Never overwrite an existing file or setting without showing the
exact diff and getting a yes**, one file at a time. A destination that does not exist yet
you may write freely. Two standing cases:

- An existing `.claude/settings.json` is MERGED, never replaced: the template owns only the
  `attribution` keys (`commit` and `pr` empty: no trailer in commits, no footer in PR
  bodies; `sessionUrl: false`: no claude.ai session link in commits and PR bodies), its
  allow rules and one `PreToolUse` hook (`.agents/scripts/guard/guard.mjs`, which refuses
  the commands `AGENTS.md` leaves to the human, except a push to the trunk: the pre-push
  hook and the ruleset stop that one); the repository's own settings, permissions
  and hooks beside them (its own `PreToolUse` hooks included) are untouched. The allow
  rules keep a background worker from stalling on a permission prompt. One names
  one file, the PR wait that `ship` runs in the background
  (`node .agents/scripts/pr-wait/wait.mjs`); never a wildcard such as
  `node .agents/scripts/*`, which would also match `node .agents/scripts/../../anything`.
  The others are the `gh` commands the skills write to GitHub with (`gh pr create`,
  `gh pr edit`, `gh pr comment`, `gh issue create`, `gh issue edit`, `gh issue comment`)
  and `gh run watch`; `gh pr merge` stays out, and the guard refuses it anyway.
- An occupied `core.hooksPath` (husky, lefthook) is never re-pointed: offer chaining
  (`sh .githooks/pre-push "$@" < /dev/stdin`) or moving the hook into their directory, and
  say plainly that until resolved nothing blocks a direct push locally.

## What to install

The stack is hardcoded: pnpm, TypeScript, GitHub, Claude Code. A repository on another
toolchain is out of scope: say so and stop.

| Template | Destination |
| --- | --- |
| `AGENTS.md` | `AGENTS.md` |
| `CLAUDE.template.md` | `CLAUDE.md` |
| `RUNBOOK.md` | `docs/RUNBOOK.md` |
| `agents/routing.md`, `agents/worker-brief.md` | `.agents/routing.md`, `.agents/worker-brief.md` |
| `agents/worker.md`, `agents/refuter.md` | `.claude/agents/worker.md`, `.claude/agents/refuter.md` (regular files: Claude Code reads agents only there) |
| `skills/<name>/SKILL.md` for `do`, `ship`, `review`, `status`, `playbook-update`, `playbook-compact` | `.agents/skills/<name>/SKILL.md` |
| `scripts/test-integrity/`, `scripts/pr-hygiene/`, `scripts/gates-changed/`, `scripts/ci-scope/`, `scripts/pr-wait/`, `scripts/guard/`, `scripts/feature-merge/`, `scripts/pr-summary/` (every file, tests included) | `.agents/scripts/<module>/` |
| `workflows/ci.yml`, `pr-gates.yml`, `feature-merge.yml` | `.github/workflows/` |
| `workflows/release.yml` (optional: only where a `Dockerfile` exists, "Arm the hook, offer the settings") | `.github/workflows/release.yml` |
| `pull_request_template.md`, `dependabot.yml` | `.github/` |
| `githooks/pre-push` | `.githooks/pre-push` (executable) |
| `settings.json` | `.claude/settings.json` (merge, Rule 0) |
| `worktreeinclude` | `.worktreeinclude` |

Not installed: the playbook's own `scripts/smoke.test.mjs` and `scripts/check-templates*`.

Project-owned, installed once and never overwritten: `AGENTS.md`, `CLAUDE.md`,
`docs/RUNBOOK.md`, `.worktreeinclude`, `.github/workflows/ci.yml`,
`.github/workflows/release.yml` (its `ADAPT` blocks),
`.agents/scripts/gates-changed/protected.json` (the project adds its own gate files),
`.github/dependabot.yml` and the merged `.claude/settings.json`. `playbook-update` never
overwrites them: it merges what the playbook changed in each template since the lock into
the project's version, shows it hunk by hunk, and applies a hunk only on the human's yes: for
`.claude/settings.json` the template owns the `attribution` keys, its own
`permissions.allow` entries and its own hook entries, and the project's other keys, allow
rules and hooks stay. A run that finds a difference and applies nothing still reports the
file and the declined hunks.

Also write:

- Relative symlinks, so that Claude Code finds the skills: for each installed skill,
  `.claude/skills/<name>` → `../../.agents/skills/<name>`. A real directory already there
  is Rule 0 territory.
- `.gitignore` lines `.claude/worktrees/` and `tmp/` (the reviewer's probe directory), each
  only if missing.
- The `master-red` label, which the `master-red` job of `ci.yml` files its issue under
  (`gh label create master-red --color B60205`; a label that exists already is fine).
- `docs/rules/` is where project rules go (`AGENTS.md` "Project rules"): create nothing
  there now; when the project's existing `AGENTS.md` or `CLAUDE.md` carries sections of
  rules about one area of the product, offer to move each into `docs/rules/<topic>.md` with
  a line in the pointer map, `paths:` frontmatter and its `.claude/rules/` symlink
  (`AGENTS.md` "Project rules"), under Rule 0.
- `.agents/playbook.lock`:

      # claude-playbook sync state — machine-written by the playbook-update and
      # playbook-compact skills; do not edit by hand.
      commit <the clone's HEAD sha>
      synced <YYYY-MM-DD>
      source <the playbook url you cloned>

## Detect and render

- **Default branch**: `gh api repos/{owner}/{repo} --jq .default_branch`. It replaces
  `{{DEFAULT_BRANCH}}` in `ci.yml`, `release.yml` (where installed), `.githooks/pre-push`
  and `AGENTS.md`. That is the only placeholder.
- **Gate scripts**: `ci.yml` and the gate line in `AGENTS.md` and `docs/RUNBOOK.md` name
  `format:check`, `type-check`, `lint`, `knip`, `build` and `test`. Keep only the steps whose
  `package.json` scripts exist; a step calling a missing script is a hard CI failure on the
  first run. Delete, do not soften with `--if-present`: a tolerant step is green while
  checking nothing. Apply the same deletions to the gate line in `AGENTS.md` and
  `docs/RUNBOOK.md`, and to the `verify` job of `release.yml` where it is installed (it
  repeats `ci.yml`'s steps minus Build). Where a gate tool is missing, offer to add it; never invent a script.
  The `Playbook script tests` step (`node --test` over `.agents/scripts/`) stays; it needs no
  package script. The `Lint, knip and format` step runs its three scripts concurrently:
  delete the lines of a missing one, keep the step. The `Scope` step and the `master-red`
  job stay as they are, and the job id stays `checks`: the ruleset matches it by name.
- **Protected paths**: `.agents/scripts/gates-changed/protected.json` lists what a PR may
  not change without a `## Gates changed` section. Its `patterns` already catch the usual
  test and lint configs (Vitest, Jest, Playwright, ESLint, oxlint, knip, `.prettierignore`)
  and its `json` entry the `scripts` of the root `package.json`. Add what else the project's
  gate reads (a `vite.config` holding the Vitest settings, a workspace package's
  `package.json` scripts, a test-database setup file), nothing else.
- **Risky paths**: `AGENTS.md` "Risky paths" decides which code PRs a reviewer reads before
  users get them. The summary script already finds a migration and code that deletes data
  in the diff; the list adds the areas a diff cannot reveal. Look for the project's own:
  auth, payments or billing, scheduled jobs and the code they call (where the logic lives,
  not only the entry point), mail to real users, and, where an error is expensive (next
  item, so ask that one first), the code that loads, converts or computes the figures people
  act on. Propose the globs you found, write the
  ones the human confirms in place of the section's placeholder line as code spans on
  bullet lines (the script reads those), and say that a project without `release.yml` has
  each such PR reviewed before its merge. Nothing found or confirmed → keep the placeholder
  and say that only a migration or a data deletion counts as risky then.
- **The two lines about the human**: `AGENTS.md` "Questions to the human" opens with "The
  human reads the code" and "An error is expensive", both `no` in the template. Ask the human
  for both, one question each, and write the answers. Expensive means that people act on what
  the product shows (money, stock, a company's records); it costs one strongest-model run per
  report that explains differences in data, and a `/review` that recomputes the figures for
  each PR that changes how they are computed (before the release, or before the merge where
  there is no `release.yml`).
- **Worktrees and scratch out of the gate**: workers live in `.claude/worktrees/<name>`,
  inside the repository, with unfinished code, and the reviewer writes its probe tests to
  `tmp/` inside its worktree. A gate tool that walks into either fails a run on work that
  is not the PR's: another session's in the main checkout, the reviewer's probe in the
  reviewer's own build (ESLint's flat config, Vitest and a `tsconfig.json` that includes
  `**/*.ts` do by default; the `.gitignore` lines do not stop them). Put a probe in each,
  `.claude/worktrees/adopt-probe/probe.test.ts` and `tmp/adopt-probe/probe.test.ts` (named
  the way the project names its tests) with an unused variable, a type error
  (`const n: number = 'x'`) and `expect(1).toBe(2)`, run each gate script (`build` too: a
  framework build such as `next build` type-checks on its own), and add
  `.claude/worktrees/**` and `tmp/**` to the ignores of every tool that reports a probe:
  ESLint's `ignores`, Vitest's `exclude` (extending `configDefaults.exclude`, not replacing
  it), `tsconfig.json`'s `exclude` (keeping `node_modules`), the same for the others. Delete
  the probes after.
- **Worktree setup**: `AGENTS.md` "Branch discipline" says how a fresh worktree is set up
  (workers and the reviewer follow it); the default is `pnpm install --frozen-lockfile`.
  Where the project has its own setup (a script that also writes the worktree's `.env`, say),
  put that command there instead and drop the placeholder note.
- **Tests**: no test script at all → drop the test step, mark the gate line aspirational and
  say so plainly. Never write a fake passing command.
- **Node**: `ci.yml` reads `.nvmrc`; create one from the local `node -v` major if absent.
- **Build-time env**: run the build with every `.env.example` variable set to empty. A
  failure naming a variable gets an obviously fake dummy value in the Build step's `env:`; a
  green build needs nothing. Do this before the human's first PR: a red first run reads as
  "the setup is broken".
- **Database in tests**: on evidence (a compose file, `DATABASE_URL` in `.env.example`, a
  driver dependency), report it and ask; yes → a `services:` block with a health check in
  `ci.yml` and a job-level `DATABASE_URL`.
  Require **one test database per working copy**. `.worktreeinclude` copies `.env.local`
  verbatim into every worker's worktree, so a fixed test database name (a `TEST_DATABASE_URL`
  there, or one derived from `DATABASE_URL`) is shared by all of them, and parallel test
  runs truncate each other's tables. Check how the project names its test database: derive
  the name from the working copy (for example `<db>_test_<worktree-slug>`) or, if it cannot,
  keep the `AGENTS.md` "Shared mutable state" rule that the suite runs one working copy at a
  time, and tell the human that the shared name is the known cost.

## Remove v1

If the repository carries the v1 playbook, list these paths as found, show each, and delete
only what the human confirms, one by one:

- `.cmux/`
- `.agents/task-status*`, `.agents/dashboard*`, `.agents/ask*`
- `.agents/auto-review.sh`, `.agents/guard-reviewer.sh`, `.agents/hooks.json`
- `scripts/*-task.mts` and `scripts/*worktree*.mts` (and their tests), and
  `scripts/task-utils.mts` with its test
- the task-status hooks in `.claude/settings.json` (remove only those entries; Rule 0 for
  the rest of the file)
- the `dashboard` skill (`.agents/skills/dashboard/` and its `.claude/skills/dashboard`
  symlink)

Anything else v1 installed that the table above replaces is overwritten only under Rule 0.

## Arm the hook, offer the settings

- `core.hooksPath` unset and no live hooks in `.git/hooks` →
  `git config core.hooksPath .githooks`, and offer
  `"prepare": "git config core.hooksPath .githooks || true"` in `package.json` (the setting
  is per clone and never committed; the `|| true` keeps an install without git or outside
  a repository, a Docker build for one, from failing). Occupied → Rule 0.
- Offer squash-only merges and the rest of `docs/SETUP.md` §3's merge settings.
- A `Dockerfile` in the repository → offer a `docker` entry in `.github/dependabot.yml` in
  the shape of the other two (weekly, the same cooldowns, label `docker`), and offer
  `workflows/release.yml` (`.github/workflows/release.yml`): the human's release button,
  which verifies the trunk's commit in full, builds the image once, smokes it, pushes it to
  GitHub's container registry and tells the host to pull. Say what it costs: the `ADAPT`
  blocks (the image name, the site URL, the smoke, the deploy webhook) are the human's to
  fill, the application must serve `/api/version`, and the host must run from the registry
  image (`docs/RUNBOOK.md` "Releasing" lists the one-time setup). On yes: install it, rendered
  like `ci.yml` ("Detect and render": the default branch, the gate steps the project has;
  no `test:e2e` script → delete the smoke step and say the release runs no smoke), delete
  the Build step from `ci.yml` and `build` from the gate lines in `AGENTS.md` and
  `docs/RUNBOOK.md` (the release builds; a PR proves the code is sane), and keep the
  RUNBOOK's "Releasing" section. On no: delete that section from the RUNBOOK and leave the
  Build step in `checks`.
- Offer pnpm's `minimumReleaseAge: 4320` in `pnpm-workspace.yaml` (pnpm 10.16+; older → say
  so). Name the cost in the offer: pnpm verifies lockfile entries too, so CI fails while any
  entry, a transitive included, is younger than the cutoff. The remedies are waiting or an
  exclude entry with a reason; never `trustLockfile: true`.

Then point the human at `docs/SETUP.md` §3–§4: the ruleset (its order matters: where an
active ruleset still requires v1's check names it must be edited BEFORE the adoption PR can
merge, and both checks are required only after a throwaway PR has made them report), then
the machine.
Say the order in one sentence; do not restate the rest.

## Verify the installation (re-run any time as a health check)

One line per check: `PASS`, `FAIL` or `SKIP <reason>`, printed verbatim, never summarized to
"all good". A SKIP is not a pass.

1. The six skills are regular files under `.agents/skills/`, and each `.claude/skills/<name>`
   is a symlink that resolves. A real directory there = FAIL (a second copy drifts).
   `.claude/agents/worker.md` and `.claude/agents/refuter.md` are regular files that git does
   not ignore (`git check-ignore` prints nothing), and the two lines of `AGENTS.md` "Questions
   to the human" each say `yes` or `no`.
   `.agents/playbook.lock` exists and its `commit` matches the clone's HEAD.
2. `grep -rnE '\{\{[A-Z_][A-Z0-9_]*\}\}' AGENTS.md CLAUDE.md docs .agents .github .githooks`
   prints nothing; any hit = FAIL. (The `${{ … }}` of workflow expressions has spaces and
   does not match.)
3. The hook is armed (`core.hooksPath` = `.githooks`, or the documented chain) and actually
   blocks, tested the way git runs it; exit 0 = FAIL:

       printf 'refs/heads/probe %s refs/heads/<default-branch> %s\n' \
         1111111111111111111111111111111111111111 \
         0000000000000000000000000000000000000000 \
         | sh .githooks/pre-push origin no-such-remote

   A push to the default branch is refused before the static gate would run, so the probe
   needs no override (and the guard would refuse one).

4. `ci.yml`'s steps match `package.json`'s gate scripts in BOTH directions (the
   `Playbook script tests` step runs `node --test` and is not a package script; the
   `Scope` step and the `master-red` job are not scripts), its job id is `checks`, and the
   gate line in `AGENTS.md` and `docs/RUNBOOK.md` is the rendered one: `format:check`,
   `type-check`, `lint`, `knip`, `build` and `test` in that order, minus the scripts the
   project lacks (and minus `build` where `release.yml` runs it), naming the same scripts
   as `ci.yml`. Where `release.yml` is installed, its `verify` job runs the same steps minus
   Build, and it holds no `{{DEFAULT_BRANCH}}` (item 2). The label `master-red` exists (`gh label list`).
5. The script modules pass their own tests: `node --test ".agents/scripts/**/*.test.mjs"`.
   With the probes of "Worktrees and scratch out of the gate" in place, every gate script
   stays green, `build` included; any that reports one = FAIL. Delete the probes after.
6. Merge settings via `gh api repos/{owner}/{repo}`: squash on, merge and rebase off,
   delete-branch-on-merge on, auto-merge allowed (`allow_auto_merge`).
7. The ruleset is active: `gh api repos/{owner}/{repo}/rulesets` lists `protect-default`
   with enforcement `active`, and its dump has `strict_required_status_checks_policy`
   `false` and requires exactly `checks` and `pr-gates` (SKIP if the human has not done
   SETUP §3 yet, and say so).
8. A throwaway PR with a code change (closed unmerged) shows `checks` and `pr-gates`. SKIP
   it until the adoption PR has merged, and say so. **Not earlier:** `pr-gates` triggers on
   `pull_request_target`, which runs the default branch's copy of the workflow file and of
   `.agents/scripts/`. On the adoption PR itself they do not run at all (no
   red check and no report), and neither do they on a throwaway PR opened before the
   merge. Only `checks` reports on the adoption PR. So the human's order (`docs/SETUP.md`
   §3) is: edit the ruleset to require only `checks` BEFORE merging, if an active ruleset
   still requires earlier check names (they never report again, and the merge would stay
   blocked); merge; open the throwaway PR so that `pr-gates` reports; then require both. The same holds when a playbook
   update changes a script's command line: that PR is judged by the old scripts.

## Summarize and offer the first commit

Print: what was written versus what existed and how each conflict was resolved; the detected
values (default branch, test command, database yes/no); the clean-environment build result
as something you RAN; what was declined (recorded as accepted); what was left aspirational;
the verification lines. Then offer to commit, conventional title, no attribution trailers:

    chore(agents): adopt claude-playbook

Do not push. The adoption touches the gates (workflows, hook, `.agents`, `AGENTS.md`); the
human pushes it and reviews that PR with particular care.
