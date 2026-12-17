Closes #<n>
<!-- Replace the line above: `Closes #<n>` (auto-closes the issue on merge), `Refs #<n>` (an umbrella issue that stays open) or `No issue`. Exactly one kind. -->

## What changed

<!-- Three lines at most: what changed and why. Where AGENTS.md says the human reads the code, one more line per file: what and why. -->

## Decided without asking

<!-- `nothing`, or each choice nobody asked for: what was decided, in plain words, and what it rests on (a rule, the spec, the data). -->

nothing

## How to test by hand

<!-- At most five steps, the only section the human reads before testing: where to go, what to click, what must happen. -->

1.

## Evidence

<!-- The gate's final lines, the tests added by name, each mutation with the test that caught it (`removed the guest filter → "lists only mains" failed`), the pre-review's summary. Real output, never a claim. A screenshot only when one is cheap with tooling the project already has; otherwise "How to test by hand" is the evidence for UI. Never set up a browser or screenshot pipeline for a PR. -->

## Tests changed

<!-- `none`, or every deleted, skipped or weakened test with the reason, each named by its file (the path or the file name). pr-gates passes a finding only when its file is named here. -->

none

## Docs

<!-- `* <file> — <what changed>` bullets for every doc the diff makes stale, or `Docs: none — <real reason>`. Anything the human runs or must remember goes in the RUNBOOK. -->

Docs: none —

## Risk nearby

<!-- What could this regress? -->

-

<!-- Only when the diff touches a protected path (AGENTS.md "The gates are not part of the work" names them; the list is .agents/scripts/gates-changed/protected.json): move the heading below out of this comment and say why the gate changes. pr-gates fails a protected-path change without it.

## Gates changed

-->

