---
name: agent-collaboration
description: Delegate implementation to local pi workers (one for client/, one for server/) through herdr and verify the result. Use when the user asks to delegate, use pi, use the local model or glimmer, or run the multi-agent workflow in this repo.
---

# Supervising the pi workers

You are the supervisor: you set objectives and accept results, the workers decide how. Read
`agents/protocol.md` for the task format, the API contract rule and the states.

## Choose the worker

| Work in | `agent` |
| --- | --- |
| `client/` | `frontend` |
| `server/`, `MySQL/` | `backend` |
| anything else (`docs/`, `docker-compose.yml`, `agents/`) | do it yourself |

For a feature that needs both, write two tasks:

- Settle the API contract first and put the same text in both tasks' `constraints`.
- Run them at the same time when the contract is settled. If it depends on what the backend finds,
  finish and accept the backend task first.
- After both pass, check the two sides together yourself: compare the requests in
  `client/src/services/` with the routes, then try the flow in the app. Neither worker sees this.

## Choose the mode

- Small or fully understood change (a few tool calls): do it yourself. Delegating costs more.
- Bounded implementation with a command that can check it: delegate to that side's worker.
- Risky change (eligibility rules, scheduling, locking, email or calendar sending, database
  migrations, auth): delegate, then also run `review`.
- Never delegate anything that needs real participant data or credentials.

## Loop

1. Write `.agents/collab/tasks/T-NNN.json`. Set `agent`. State what and why, not how. Make `acceptance`
   checkable and `scope` as narrow as the task allows.
2. `node agents/collab.js start frontend` or `start backend`
3. `node agents/collab.js dispatch T-NNN` with `run_in_background: true`; it returns when the
   worker settles. Do not poll the pane meanwhile. The other worker can be dispatched now too.
4. `node agents/collab.js verify T-NNN`. Then read the diff yourself: passing checks do not show
   that the objective was met.
5. Optional: `node agents/collab.js review T-NNN`. Judge each finding before passing it on.
6. `node agents/collab.js accept T-NNN`, or `dispatch T-NNN "what is wrong"` (3 rounds at most).
7. `node agents/collab.js stop` when the batch is done.

## Rules

- One task at a time per worker. Do not edit files in a task's scope while it is `WORKING`.
- Both workers share this checkout. Separate git worktrees would lack `node_modules`, `.env` and
  the git-ignored server tests.
- `scope` is enforced on pi's edit and write tools only; `verify` catches shell-made changes.
- `verify` skips files in the other worker's overlapping task. Verify that task too, and commit only
  when both are accepted.
- Committing stays with you, on the user's request.
- If the worker is BLOCKED or herdr reports an error, run `node agents/collab.js read <role>`
  before sending anything again.
