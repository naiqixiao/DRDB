---
name: agent-collaboration
description: Delegate implementation to a local pi worker through herdr and verify the result. Use when the user asks to delegate, use pi, use the local model or glimmer, or run the multi-agent workflow in this repo.
---

# Supervising a pi worker

You are the supervisor: you set objectives and accept results, the worker decides how. Read
`agents/protocol.md` for the task format and states.

## Choose the mode

- Small or fully understood change (a few tool calls): do it yourself. Delegating costs more.
- Bounded implementation with a command that can check it: delegate to the worker.
- Risky change (eligibility rules, scheduling, locking, email or calendar sending, database
  migrations, auth): delegate, then also run `review`.
- Never delegate anything that needs real participant data or credentials.

## Loop

1. Write `.agents/collab/tasks/T-NNN.json`. State what and why, not how. Make `acceptance`
   checkable and `scope` as narrow as the task allows.
2. `node agents/collab.js start worker`
3. `node agents/collab.js dispatch T-NNN` with `run_in_background: true`; it returns when the
   worker settles. Do not poll the pane meanwhile.
4. `node agents/collab.js verify T-NNN`. Then read the diff yourself: passing checks do not show
   that the objective was met.
5. Optional: `node agents/collab.js review T-NNN`. Judge each finding before passing it on.
6. `node agents/collab.js accept T-NNN`, or `dispatch T-NNN "what is wrong"` (3 rounds at most).
7. `node agents/collab.js stop` when the batch is done.

## Rules

- One writer at a time. Do not edit files in a task's scope while it is `WORKING`.
- The worker shares this checkout. Separate git worktrees would lack `node_modules`, `.env` and
  the git-ignored server tests.
- `scope` is enforced on pi's edit and write tools only; `verify` catches shell-made changes.
- Committing stays with you, on the user's request.
- If the worker is BLOCKED or herdr reports an error, run `node agents/collab.js read worker`
  before sending anything again.
