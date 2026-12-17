# Model routing

`AGENTS.md` carries the principles (the strongest tier thinks, a cheap tier executes, the
reviewer is never the author's session); this file carries the current model names. When
models change, edit it together with the `model:` lines of `.claude/agents/worker.md` and
`.claude/agents/refuter.md`, which is where those two are really set. The human runs their
own sessions on whatever model they like (one strong model for everything is fine), and no
skill asks them to switch: the rows for sessions the human starts are a suggestion. The rows for what a session starts itself (a
worker, a subagent) are what that session uses, named explicitly.

| Kind of work | Model | Effort |
|---|---|---|
| **Task**: `/do` on small settled work, `/review`, `/status`, `/playbook-update`, small fixes | Sonnet 5.5 (`claude-sonnet-5-5`) | medium |
| **Discussion**: designing a feature, spec and plan, a hard bug | Opus 5.5 (`claude-opus-5-5`) | high |
| **Serious thinking**: architecture, an audit of a whole feature, a second opinion | Fable 5.2 (`claude-fable-5-2`) | high; maximum only for an audit |
| Worker (`.claude/agents/worker.md`) | Sonnet 5.5 (`claude-sonnet-5-5`) | medium |
| Refuter (`.claude/agents/refuter.md`), only when `AGENTS.md` "Questions to the human" calls for it | Fable 5.2 (`claude-fable-5-2`) | high |
| Subagent inside any session | Haiku 5.5 (`claude-haiku-5-5`) or Sonnet 5.5, always named explicitly | — |
| Reviewer of a PR (`/review <pr>`, started by hand) | Sonnet 5.5 (`claude-sonnet-5-5`) | medium |
| Release review (`/review release`, started by hand) | Opus 5.5 (`claude-opus-5-5`) | high |

Effort is how long the model thinks per step: medium is normal; high is slower and costs
roughly 1.5–2×.

A subagent never inherits its parent's model: the session that starts one names the model
in the call. A worker runs on the row above unless the manager states a reason in the brief
for raising it; the manager does not lower it.
