# DRDB updater

A small, optional program that installs official DRDB releases when an Admin clicks **Update now**.
It runs beside DRDB, not inside it, because DRDB cannot replace itself while running.

## How the parts talk

The backend and the updater share one folder (`UPDATE_STATE_DIR`) and nothing else. The updater opens
no network port. Files are written to a temporary name, then renamed.

| File | Written by | Contents |
| --- | --- | --- |
| `request.json` | backend | `{ "id": "<uuid>", "version": "3.5.0", "requestedAt": "<ISO>" }` |
| `status.json` | updater | `{ "id", "phase", "fromVersion", "toVersion", "message", "updatedAt" }` |
| `heartbeat.json` | updater, every 10 s | `{ "at": "<ISO>", "mode": "docker" \| "pm2" }` |

Phases: `preparing` → `installing` → `restarting` → `checking` → `succeeded`, `rolled_back` or `failed`.
The last three are final. `rolled_back` means the previous version is running again; `failed` means
the update did not start or someone needs to look; `message` says which. The updater deletes `request.json` when it picks it up, so a request never runs twice. A request older than 10 minutes has expired and is discarded.

The request is only a trigger. The updater looks up the latest release itself and refuses the request
if the version differs, is not newer, or its manifest does not allow automatic installation.

## Release manifest

Each release has a `drdb-update.json` asset, uploaded last. Until it exists, the button stays off.

```json
{
  "format": 1,
  "version": "3.5.0",
  "automatic": true,
  "reason": "",
  "clientArchive": { "name": "drdb-client-3.5.0.tar.gz", "sha256": "<hex>" },
  "compose": { "name": "docker-compose.yml", "sha256": "<hex>", "previous": ["<hex>"] }
}
```

`automatic: false` marks a release that needs manual steps; `reason` says why. `compose.previous` lists the
hashes of earlier official `docker-compose.yml` files (line endings normalized to LF), so the updater can
replace an unmodified file and refuse to overwrite a customized one.
