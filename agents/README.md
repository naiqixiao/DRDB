# Claude + pi workflow

Claude Code supervises; two pi workers running
`glimmer-mac/glimmer15` implement, one for `client/` and one for `server/`; herdr connects them.

## Use it

Start herdr in the repository, open Claude Code in a pane, and ask in plain words:

```bash
herdr
```

```bash
claude
```

> Use the agent-collaboration skill: have pi add input validation to the feedback endpoint.

Claude writes a task for each side that needs work, opens a `pi-frontend` or `pi-backend` pane beside
itself, waits, verifies and accepts or sends it back. You can watch the panes, and check progress with `node agents/collab.js status`.

It must be Claude Code **inside a herdr pane**: herdr is not controlled from outside.

## What is here

| Path | Purpose |
| --- | --- |
| `protocol.md` | Task format, report format, states |
| `roles/` | System prompts: `worker.md` (shared rules) plus `frontend.md` or `backend.md`; `reviewer.md` |
| `pi/guard.ts` | Pi extension: scope limits and blocked commands |
| `collab.js` | `start`, `dispatch`, `verify`, `review`, `accept`, `status`, `read`, `stop` |
| `../.claude/skills/agent-collaboration/` | How Claude supervises |

## Settings

| Variable | Default |
| --- | --- |
| `COLLAB_MODEL` | `glimmer-mac/glimmer15` |
| `COLLAB_THINKING` | `xhigh` |
| `COLLAB_TIMEOUT_MS` | `1800000` |

The model is defined in `~/.pi/agent/models.json` and served on this Mac, where the server must be
running:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8081/v1/models
```

Any HTTP status means the server is up; `000` means nothing is listening.

## Limits

- The guard catches mistakes and is not a sandbox. Pi runs with your account's permissions.
- The workers have no web or MCP tools. Their context is `CLAUDE.md` plus their role files.
- Both workers use the same local model server, so running them together may slow each one down.
- One task at a time per worker, in your checkout. Review `git diff` before committing.
