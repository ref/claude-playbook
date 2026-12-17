# RUNBOOK — the human's page

Everything YOU run, click or must remember to operate this project day to day. Agents keep
this file current: any PR that adds something human-facing (a command, a setting, an env
var, a ritual) must update it. The PR template's `## Docs` section asks for it on every PR,
and the reviewer's docs-honesty item checks it on the PRs that get a review. If you catch
yourself remembering something this page does not say, that is a bug in this page: file it.

---

## Daily development

Four touchpoints, and only four: you answer the manager's planning questions, you have the
spec reviewed and merge it, you hand-test, you approve and merge.

- **Picking the model**: run your own sessions on whatever model you like; one strong
  model for everything is fine, and nothing asks you to switch. What a session starts
  itself (workers, subagents) gets its cheaper model from `.agents/routing.md` and
  `.claude/agents/`; a manager raises a worker's model for a hard task and
  says why in the brief.
- **Starting a task**: say it in your own words in a Claude Code session in this repository,
  in any terminal: "take issue 12", "fix this", "I merged it, go on".
  Claude loads the `do` skill by itself; `/do <n>` does the same. That session is the
  manager: it reads `AGENTS.md` and the issue, decides what the work needs (done on the spot,
  one question first, or a spec and a plan), and reports back. For substantial work it
  interviews you, writes the spec and the plan, files the sub-issues and gives you a brief of
  at most 150 words. You run `/review <pr>` on the spec PR in a fresh session and merge it:
  only then do the workers start.
- **Workers** are Claude Code's own background agents, each in its own folder. You do not
  start, watch or close them; their permission prompts appear in the manager's chat. They
  belong to that chat: close it and they stop, reopen the same one (`claude --resume`) and
  they go on.
- **One chat per task or umbrella.** When the manager says that all is recorded (or offers a
  new chat between phases, once this one is long), open a new chat and ask "what is the
  plan?": the project's memory is on GitHub.
- **Several tasks at once**: one manager per task, each with its own issue. Start the second
  one with `claude --worktree <short-name>`, so the two never switch each other's branch.
  Where the test suite uses one shared database, run one at a time: test runs erase each
  other's data.
- **Questions**: you are asked about what users notice, money, data and the irreversible; the
  rest is decided for you and listed in the PR under `## Decided without asking`. "I don't
  know" is a fine answer. The two lines at the top of `AGENTS.md` "Questions to the human"
  set how: whether you read the code, and whether an error is expensive. With the second on
  `yes`, explanations of data differences are first attacked by a fresh strongest-model agent,
  once per report, and a PR that changes how figures are computed counts as risky.
- **Hand-testing**: the manager tells you `PR #n ready, folder …, test: …`. The PR body's
  `## How to test by hand` has at most five steps. Test in that folder: it is on the PR's
  branch and its `.env.local` is already there. Do not switch branches in the main checkout
  while a manager runs there: the branch changes under it.
- **Reading the code**: the PR's "Files changed" tab on GitHub. Leave your comments there and
  tell the manager "read my comments on PR #n".
- **Where are we**: each PR carries a summary comment from `pr-gates`: whether it changes
  the database, deletes data, weakens a test, touches a risky path, changes a gate or adds
  a spec or plan, and what you do about it. No comment on a PR means it could not be
  written ("When something looks broken"); it never means "nothing to do". With a release
  workflow, the pinned `Next release` issue lists what merged since the
  last release. `/status`, or "what is the plan?", in any local session answers the rest: umbrellas
  with their checklists, PRs by stage with their verdicts, open issues.
- **Keeping the playbook current**: `/playbook-update` syncs this repository against the
  playbook (it says "up to date" in seconds when nothing moved); `/playbook-compact`, run
  occasionally, shrinks the accumulated memory files without losing rules. Both show their
  report before writing and land as a normal PR.
- **Where the skills live**: `.agents/skills/<name>/SKILL.md`, ordinary files you may edit.
  `.claude/skills/*` are symlinks to them, because Claude Code reads only there.
- **The local gate** (what CI will run anyway):

      pnpm run format:check && pnpm run type-check && pnpm run lint && pnpm run knip && pnpm run build && pnpm test

- **Dev servers**: only you start and stop them.
- **After a fresh clone**: run `git config core.hooksPath .githooks`. The setting is per
  clone and never committed, so a new clone starts with the pre-push lock disarmed.

## Approving and merging

- Your merge click IS the merge decision. Agents never approve and never merge: that is a
  rule in `AGENTS.md`. Merge is squash only, by your button or auto-merge.
- After merging, write anything to the manager ("go on", "what next?"). It reads the merges
  from GitHub before every reply, cleans up and starts the next phase; it does not notice a
  merge while you are silent.
- Two checks must be green: `checks`, `pr-gates`. A spec or plan PR, and a PR with a
  `## Gates changed` section, also need a reviewer's approve for the head before you merge;
  nothing checks that but you. Start it yourself: `/review <n>` in a fresh session in this
  repository, any model or runtime (it makes its own worktree on the PR head); the agent's report says when one is due. A code PR has
  no reviewer unless it is risky (`AGENTS.md` "Risky paths"): then it is read before the
  release ("Releasing") or, where the project has no release workflow, before its merge. The branch does not
  have to be up to date with the base: merge green PRs in a row, no "Update branch" click.
  Auto-merge ("Allow auto-merge" in the repository settings) is your optional click on a
  PR; agents never enable it.
- After a merge, a red push run on the trunk opens a `master-red` issue and the manager
  fixes it forward; while the trunk is red, no new code PR turns green, and PRs already
  green still merge.
- The reviewer's comment opens with `Reviewed-by: <runtime>/<model>, head <sha>` and ends
  with `VERDICT: approve` or `VERDICT: blocker` (pass a blocker back to the author); read its body
  for the `## Not executed` list: whatever the reviewer could not run is yours to weigh.
- Never merge without green checks on the latest commit. The ruleset enforces it on the
  trunk.

## Features that take several PRs

The phases of a multi-PR feature land on the trunk one by one. Each is a normal PR that you
test and merge, and its line in the umbrella issue's checklist ticks itself on merge. A
phase that users must not see yet lands hidden (not linked, or behind a flag), and the last
phase reveals it. A schema change is its own small PR, additive and backward-compatible,
merged before the phase that uses it. Pausing a feature means not starting its next
sub-issue.

## Routing

Which model does which kind of work, and at what effort, is in `.agents/routing.md`. When
models change, edit it together with the `model:` lines of `.claude/agents/worker.md` and
`.claude/agents/refuter.md`. Workers run on theirs unless the manager states a reason in the
brief; other subagents are always named explicitly, never
inherited.

## Dependency cooldowns (supply chain)

Nothing may enter this repository until its release has been public for a few days: nearly
every malicious npm release is caught and pulled within 24–72 hours. The policy is 3 days
for minor and patch, 14 days for majors, and it lives in two places because neither half
can do the other's job:

| Layer | Where | What it gates |
| --- | --- | --- |
| Dependabot `cooldown:` | `.github/dependabot.yml` | when a bump PR is even opened |
| Package-manager minimum release age | pnpm's `minimumReleaseAge` | what any local install may resolve to |

- **Security updates bypass the Dependabot cooldown by design.** Confirm they are on: repo
  Settings → Advanced Security → Dependabot security updates. Only you can see that
  checkbox.
- A minimum-release-age setting gates the lockfile too: CI goes red while any entry,
  transitive ones included, is younger than the cutoff. That red is the quarantine working;
  wait it out, or add the exact version to the exclude list for one PR, with a comment
  naming the CVE. An exclude without a removal date is a bug. Never `trustLockfile: true`.

## CI shape (what runs, and what it bills)

- Two required checks: **CI** (`checks`: gitleaks, format, lint, knip, type-check, the
  playbook script tests, build and the test suite, about two minutes), **pr-gates** (one
  workflow, three gate steps: pr-hygiene — title, issue link, template sections —,
  test-integrity — deleted, skipped or weakened tests must be declared — and gates-changed
  — a PR touching a protected path needs a non-empty `## Gates changed` section; a fourth
  step writes the summary comment and never fails the check). Everything inside
  `checks` is a STEP, not a job of its own: GitHub bills per job rounded up to the minute.
  Where a release workflow runs the build and the browser smoke ("Releasing"), the Build
  step leaves `checks`.
- **CI also runs on every code push to the trunk**, the same `checks` job, so a break that
  two green PRs make together shows up at once. If it fails, a second job opens an issue
  labelled `master-red` (one open at a time); the fix is a PR that closes it. The label
  must exist (`gh label create master-red --color B60205`).
- **pr-gates runs the trunk's copy** of its workflow and of `.agents/scripts/`
  (`pull_request_target`), never the PR's. A PR that
  changes one of those scripts is checked by the old one until it merges.
- **Feature merge** runs after a merge, not before: it ticks the umbrella line of every
  sub-issue the merged PR closes. It is never a required check.
- **A doc-only PR runs `checks` in about a minute, on purpose.** The job always starts on
  a PR, so the required check always reports; its first step lists the changed files and,
  when every one is under `docs/`, a `.md` file or under `.claude/`, skips everything but
  gitleaks. `.agents/`, `.github/`, `.claude/skills/` and `.claude/settings.json` are never
  documentation, even a `.md` there (`.agents/scripts/ci-scope/`); the push trigger on the
  trunk follows the same rule and skips a documentation-only push entirely. There is no
  twin workflow.
- **gitleaks runs on PRs only.** Every job carries `timeout-minutes`.
- Budget: GitHub includes 2 000 Actions minutes a month on a private repository on Free,
  3 000 on Pro; public repositories are free. A code PR push bills ~2–3 minutes and a merge
  ~2; a release bills ~10. Set a spending budget that does not stop usage ("Branch
  protection"), so a busy month bills a few dollars instead of stopping CI.

## Branch protection

The `protect-default` ruleset guards the trunk. Read the live state rather than trusting
the settings page from memory: the ruleset editor needs an explicit **Save changes** click,
and a ticked-but-unsaved checkbox is visually identical to a saved one:

    gh api repos/{owner}/{repo}/rulesets

The configuration, kept here so it can be rebuilt (section 3 of the playbook's SETUP page
has the form, field by field):

- Name `protect-default`, Enforcement status **Active**, Bypass list **empty**.
- Target branches → **Include default branch**.
- Ticked, and nothing else: Restrict deletions · Block force pushes · Require a pull request
  before merging (Allowed merge methods → **Squash** only) · Require status checks to pass,
  with **Require branches to be up to date before merging** UNticked (verify
  `strict_required_status_checks_policy` is `false` in the ruleset dump).
- Repository settings → General → Pull Requests → **Allow auto-merge** ticked (verify
  `gh api repos/{owner}/{repo} --jq .allow_auto_merge` prints `true`).
- Two required checks, copied verbatim; they are matched as literal strings:

      checks
      pr-gates

- Settings → Billing → Budgets: an Actions budget that does **not** stop usage, so a month
  over the included minutes never stops CI.

Renaming a CI job silently detaches the lock: the ruleset keeps waiting for the old string,
and a required check nobody reports never goes red, it waits forever with the merge button
down. Any job rename is paired with a ruleset edit. An empty bypass list applies to you
too: no direct pushes to the trunk, which the pre-push hook already enforces locally.

## Smoke (optional)

A browser smoke, where the project has one, runs in the release workflow against the built
image, never on a PR and never in the local gate or the pre-push hook: it needs a build and
a browser, and agent pushes stay fast. A red smoke means the app is broken for a real user:
more serious than a red unit test, not less, and re-running is not a fix (zero retries by
design; a step that only sometimes passes gets stabilised or deleted). A PR that touches a
flow the suite covers may say "covered by smoke" in "How to test by hand". Put the project's
own command to run it here.

## Releasing (where `release.yml` is installed; delete this section otherwise)

A merge to the trunk deploys nothing. You decide when the trunk goes to production: GitHub →
Actions → **Release** → Run workflow on the trunk (leave `version` empty), or
`gh workflow run release.yml --ref <trunk>`. Agents never press it.

**Before you press it**: open the pinned `Next release` issue. A script rewrites it after
every merge and every release: the PRs merged since the last release, the risky ones
flagged (`AGENTS.md` "Risky paths", a migration, deleted data), and what to do first. When
it asks for a backup, take one of the production database by hand. When it asks for a
review, run `/review release` in a fresh session on the release-review row of
`.agents/routing.md` and release only on `RELEASE: go`; a `hold` lists what to fix first.
Nothing flagged: release without either. Code PRs reached the trunk without a reviewer, so
this is the one read they get. The issue appears with the first merge after the adoption;
if GitHub did not let the script pin it, pin it once yourself (the issue page → Pin issue).

- **What it does**: verifies exactly that commit (the whole gate, plus what only a release
  needs), builds the image once, starts it and runs the smoke against it, pushes the image
  to GitHub's container registry as `<number>`, points `release` at it, and creates the
  tag `v<number>` and a GitHub Release whose notes list the PRs merged since the previous
  release. About ten minutes.
- **The number** is the count of commits on the trunk (`git rev-list --count`), so it grows
  by one per merged PR. A commit that already has its release is refused ("Nothing new
  since v…").
- **The run deploys itself.** After the image is pushed, job `deploy` points `release` at
  it, calls the deploy webhook, then polls `<site>/api/version` until it answers the new
  number (5 minutes). Only then does it create the tag and the Release. A release with no
  tag and no Release is therefore a release that did not reach the site. When the deploy
  fails before any webhook call (a missing secret), the step **Put the release tag back**
  points `release` at the image it pointed at before. Once a webhook call went out, the
  tag stays on the new build even when the run goes red: the host may already run it, and
  a tag put back would quietly downgrade it on the next restart. A broken site is then
  your rollback (below). The tag is not put back either when the run could not read where
  `release` pointed (a warning in the step that moves it says so).
- **A release is never re-run.** The Re-run buttons (and `gh run rerun`) make every job
  fail at its first step; press **Run workflow** again instead. A new release from the
  trunk goes through, since a failed one created no tag; to redeploy a version that is
  already tagged, use a rollback to it.
- **Red means different things by where it happened.** In job `verify` (verification,
  build, smoke) or `publish` (the image push) production is untouched. In job `deploy`,
  before the step **Deploy**, it is untouched too (a missing secret, a rollback to a version
  with no image). From **Deploy** on, production may already run the new image with its
  migrations applied: open `<site>/api/version`, read the application's log, and roll back
  if the site is broken. The failing step's error says the same.
- **Rolling back**: Actions → **Release** → Run workflow, `version` = the build number to
  return to (the previous release, or any earlier one; `git tag -l 'v*'` lists them). It
  runs no verification and no build: it points `:release` at that version's image, fires
  the same webhook and waits for that number. Migrations stay additive for exactly this
  reason: the older image boots against the newer schema. Moving forward again is a normal
  release from the trunk, once it has a new commit.
- **The host builds nothing**: it pulls `<image>:release` from the registry. Its own
  rebuild or rollback buttons stay available but move one application alone; prefer the
  workflow.

**One-time setup, before the first release:**

1. The application serves `GET /api/version` as `{"version": …, "sha": …}` from the
   `APP_VERSION` and `GIT_SHA` build args (`dev` outside an image).
2. The host runs the application from the registry image `<image>:release` with a
   read-only registry token, and exposes a deploy webhook (a bodiless POST that makes it
   pull and restart). Put that URL in the repository secret `DEPLOY_WEBHOOK` (Settings →
   Secrets and variables → Actions). One secret and one call per application.
3. Fill the `ADAPT` blocks of `.github/workflows/release.yml`: the image name, the site
   URL, the smoke, the database the verification needs.
4. Settings → Billing → Budgets: an Actions budget that does **not** stop usage.
5. Run the release. The step **Deploy** is green and **Wait for the site** prints
   `The site runs build <number>.` The first release's notes list every PR ever merged
   (there is no previous tag); that is expected.

## Emergency overrides (yours alone — agents may never use them)

- `ALLOW_DIRECT_PUSH=1 git push …`: a direct push to the trunk past the local hook. The
  ruleset still applies to you unless you put yourself on its bypass list (SETUP section 3).
  Prefer a PR.
- `SKIP_PUSH_GATE=1 git push …`: skip the local static gate.
- Changing a protected path (`.agents/scripts/gates-changed/protected.json` lists them:
  the workflows, `.githooks/`, `.agents/`, `.claude/`, `AGENTS.md`, `CLAUDE.md`,
  `docs/rules/`, the secret-scan, test and lint configs, the `scripts` of `package.json`)
  is a PR you open yourself, or review with particular care when an agent opens it. The
  protection is the rule in `AGENTS.md`, the reviewer's gate-integrity check and the
  `## Gates changed` section `pr-gates` demands.

## When something looks broken

| Symptom | First move |
| --- | --- |
| A doc-only PR's `checks` takes about a minute | That is the Scope step: every changed file is documentation, so only gitleaks ran. On a PR containing code, open the run and look at the `Scope` step |
| CI red on the gitleaks step | Treat as a real leak until proven otherwise; if real, rotate the credential FIRST |
| CI red on the build step | The author fixes it, never you; it fails before the tests, so it fails cheap |
| A `master-red` issue is open | The push run of `checks` failed on the trunk; every new code PR is red on the same break. Fix forward in a PR that closes the issue; close it yourself if the trunk turned green another way |
| `pr-gates` red on the hygiene step | The title, the issue link or a template section is missing or empty; the author edits the body and it re-runs |
| `pr-gates` red on the integrity step | The diff deletes or skips a test, removes assertions or weakens one, and `## Tests changed` does not name that file with a reason. The author declares it (or restores the test); you decide whether the reason is good |
| A PR has no summary comment from `pr-gates` | The "Write the summary comment" step failed; it never turns `pr-gates` red, so the check can be green without it. Open the `pr-gates` run and read that step's log. Until a comment is there, judge the PR yourself as "Approving and merging" says: a spec or plan PR, or one with `## Gates changed`, waits for a reviewer's approve; a PR you cannot place gets `/review <n>`. Re-run `pr-gates` (or edit the PR body) to write it again |
| `pr-gates` red on the gates-changed step | The PR changes a protected path (the step's log names it; the list is `.agents/scripts/gates-changed/protected.json`) and has no non-empty `## Gates changed` section. The author explains the change there; you review it with particular care |
| A merged sub-PR left its issue open or its umbrella line unticked | Open the Feature merge run on that PR: the body had no `Closes #N`, or the umbrella line is not in the `- [ ] #N` form. Fix the line by hand this once |
| The approve you see was for another sha | A second line `Same patch at head <sha>` naming the current head means the content is identical and the verdict holds; anything else needs a fresh verdict: run `/review <n>` |
