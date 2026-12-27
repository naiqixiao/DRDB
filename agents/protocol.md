# Collaboration protocol

One supervisor (Claude Code) delegates to two writing workers (pi + local model), one for the
frontend and one for the backend, with an optional read-only reviewer (a third pi session).
Herdr carries short messages; the details live in files.

## Files

| Path | Written by | Contents |
| --- | --- | --- |
| `.agents/collab/tasks/T-NNN.json` | supervisor | Task specification |
| `.agents/collab/reports/T-NNN.md` | worker | What changed and the evidence |
| `.agents/collab/reviews/T-NNN.md` | reviewer | Findings |
| `.agents/collab/state/` | `agents/collab.js` | Status, round, baseline, check output |

`.agents/` is git-ignored, so none of this is committed.

## Workers

| `agent` | Pane | May write in |
| --- | --- | --- |
| `frontend` | `pi-frontend` | `client/` |
| `backend` | `pi-backend` | `server/`, `MySQL/` |

Each task has one worker. `dispatch` refuses a scope outside that worker's folders. Everything else
(`docs/`, `docker-compose.yml`, `agents/`, root files) belongs to the supervisor.

A feature that needs both sides is two tasks. Put the same API contract in the `constraints` of both:
method, path, request fields, response fields and error codes.

## Task specification

```json
{
  "title": "Short name",
  "agent": "backend",
  "objective": "What must be true when done. Not how to do it.",
  "constraints": ["Preserve the existing data schema."],
  "acceptance": ["Each item is something a command or a diff can show."],
  "scope": ["server/api/services/example.js", "server/api/services/__tests__/example.test.js"],
  "checks": ["cd server && npx jest example"]
}
```

`scope` lists the only paths the worker may change: a file, or a directory ending in `/`.
`checks` should cover only the worker's own side, because the other side may be half finished.

## Report

The first line is exactly `Status: COMPLETED` or `Status: BLOCKED`, followed by these headings:
`## Changes`, `## Evidence` (commands run and their real output), `## Unresolved`.

## States

`ASSIGNED` → `WORKING` → `REVIEW` → `ACCEPTED`, or `BLOCKED` when the worker needs a decision.
Only the supervisor sets `ACCEPTED`, and only after `verify` passes.
`verify` lists files from the other worker's overlapping task separately and does not count them
against this one.
A task gets at most 3 rounds. After that the supervisor takes it over or asks the human.
