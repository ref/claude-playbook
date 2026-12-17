# claude-playbook

A personal Claude Code workflow: a manager session, its workers, an executing reviewer and GitHub gates.

You say what you want in plain words; the manager session does small work itself and gives a larger one, phase by phase, to workers: built-in Claude Code agents, each in its own worktree. Any terminal or app that runs Claude Code will do (`docs/SETUP.md` §2). Two lines per project in `AGENTS.md` say whether the human reads the code and whether an error is expensive; where it is, a fresh strongest-model agent tries to refute explanations of data differences before the human decides on them.

Two required checks gate every PR: `checks` (one short run: secrets, lint, knip, format, types, tests; it also runs on every code push to the trunk and opens a `master-red` issue when that goes red) and `pr-gates` (title, body, test integrity and a `## Gates changed` section for a PR that touches the gates; it also writes a plain-words summary comment on the PR: database change, data deletion, weakened tests, risky paths, and what the human does). Nothing reviews a PR automatically: the human starts `/review` by hand on spec, plan and gates PRs and before a risky release (without a release workflow, before a risky PR's merge). A project with a `Dockerfile` can add the optional `release.yml`: a manual verify → publish → deploy run, versioned by commit count, with a one-click rollback.

To adopt it, open a session in your repository and say: `read docs/ADOPT.md from github.com/ref/claude-playbook and install it`

To sync an adopted repository with this playbook later, run `/playbook-update`.

To see what the workflow actually did in the adopted repositories (PRs, review verdicts and blockers, failed checks, timings, releases), run `node tools/stats/stats.mjs <owner/repo>... [--since YYYY-MM-DD]` and hand the JSON to the session that is changing the playbook.

MIT licensed, see [LICENSE](LICENSE).
