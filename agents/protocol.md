# Collaboration protocol

One supervisor (Claude Code) delegates to one writing worker (pi + local model), with an optional
read-only reviewer (a second pi session). Herdr carries short messages; the details live in files.

## Files

| Path | Written by | Contents |
| --- | --- | --- |
| `.agents/collab/tasks/T-NNN.json` | supervisor | Task specification |
| `.agents/collab/reports/T-NNN.md` | worker | What changed and the evidence |
| `.agents/collab/reviews/T-NNN.md` | reviewer | Findings |
| `.agents/collab/state/` | `agents/collab.js` | Status, round, baseline, check output |

`.agents/` is git-ignored, so none of this is committed.

## Task specification

```json
{
  "title": "Short name",
  "objective": "What must be true when done. Not how to do it.",
  "constraints": ["Preserve the existing data schema."],
  "acceptance": ["Each item is something a command or a diff can show."],
  "scope": ["server/api/services/example.js", "server/__tests__/"],
  "checks": ["cd server && npx jest example"]
}
```

`scope` lists the only paths the worker may change: a file, or a directory ending in `/`.

## Report

The first line is exactly `Status: COMPLETED` or `Status: BLOCKED`, followed by these headings:
`## Changes`, `## Evidence` (commands run and their real output), `## Unresolved`.

## States

`ASSIGNED` → `WORKING` → `REVIEW` → `ACCEPTED`, or `BLOCKED` when the worker needs a decision.
Only the supervisor sets `ACCEPTED`, and only after `verify` passes.
A task gets at most 3 rounds. After that the supervisor takes it over or asks the human.
