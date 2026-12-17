# Worker brief

The `do` skill fills this template and passes it to a `worker` agent. Standing rules, model
and effort live in `.claude/agents/worker.md`.

```
<only when raising the model: "Raised because: <reason>">

**Repository:** <owner>/<repo>
**Base branch:** <trunk>
**Issue:** #<n>
**Spec:** <path under docs/specs/, or "none">
**Plan:** <path under docs/plans/, or "none">
**Phase:** <the plan's phase for this issue, or "whole issue">
**Out of scope:** <the nearest thing someone might assume is included>
**Continue:** <only for work a previous worker left: its branch if it has one, PR #n, its last
report, and the answer or the red to fix>
```
