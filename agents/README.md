# Claude + pi workflow

Claude Code supervises; pi running `muse-glimmer-1.5-30b` implements; herdr connects them.

## Use it

Start herdr in the repository, open Claude Code in a pane, and ask in plain words:

```bash
herdr
```

```bash
claude
```

> Use the agent-collaboration skill: have pi add input validation to the feedback endpoint.

Claude writes the task, opens a `pi-worker` pane beside itself, waits, verifies and accepts or
sends it back. You can watch the pane, and check progress with `node agents/collab.js status`.

It must be Claude Code **inside a herdr pane**: herdr is not controlled from outside.

## What is here

| Path | Purpose |
| --- | --- |
| `protocol.md` | Task format, report format, states |
| `roles/` | System prompts for the worker and reviewer |
| `pi/guard.ts` | Pi extension: scope limits and blocked commands |
| `collab.js` | `start`, `dispatch`, `verify`, `review`, `accept`, `status`, `read`, `stop` |
| `../.claude/skills/agent-collaboration/` | How Claude supervises |

## Settings

| Variable | Default |
| --- | --- |
| `COLLAB_MODEL` | `glimmer-local/muse-glimmer-1.5-30b` |
| `COLLAB_THINKING` | `xhigh` |
| `COLLAB_TIMEOUT_MS` | `1800000` |

The model is defined in `~/.pi/agent/models.json` and served by the workstation, which must be
running:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://<workstation>:8080/v1/models
```

Any HTTP status means the server is up; `000` means nothing is listening.

## Limits

- The guard catches mistakes and is not a sandbox. Pi runs with your account's permissions.
- The worker has no web or MCP tools. Its context is `CLAUDE.md` plus its role file.
- One writer at a time, in your checkout. Review `git diff` before committing.
