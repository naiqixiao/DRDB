# DRDB security rollout

Use a maintenance window. If exposure is suspected, immediately restrict access,
preserve logs and involve the university incident team. Review migration requests,
database access and Google activity. Preserve required evidence under the
institution's retention policy.

## Before restarting

1. Verify a protected backup and recovery access. Stop all old API instances
   and background workers. Do not allow old and new signing keys concurrently.
2. Generate a unique 32-byte random value in the institutional secrets manager
   for each of `JWT_KEY` and `MIGRATION_KEY`. Encode each as 64 lowercase hex
   characters. A generator such as `openssl rand -hex 32` can feed a secret
   store over a protected pipe. Never print secrets to shared terminals,
   commit them, or include them in tickets. Inject variables into the Node
   service or Compose process at launch. Restrict Docker and environment access.
   Delete old defaults from service definitions and local configuration.
3. Rotate the application database password independently in MariaDB and in
   the deployment's `DB_PASS`. Confirm the exact account and host with the DBA.
   Update `DB_USER` if renamed. Update or clear saved overrides in
   `data/db-settings.json`. Revoke old credentials and close existing sessions.
   Changing Compose variables alone does not update an existing database.
   Preserve all volumes. Rotate privileged credentials separately if exposed.
4. Leave migration grants empty until required. Set `MIGRATION_SUPER_ADMIN_IDS`
   to comma-separated Personnel IDs of approved active Admins. Verify identities
   against the current database. Remove grants after use and re-check IDs on
   every restore. Configure `MIGRATION_ALERT_URL` as a secret HTTPS endpoint
   that alerts security on receipt of JSON with event, actor ID, time and
   outcome. The receiver must return 2xx within five seconds. Export fails
   closed without delivery. Forward structured stderr logs to protected storage
   and monitor failures, denials and transfers. Never log authorization,
   migration headers, request bodies or secret URLs.
5. Rebuild and recreate the services with injected secrets. For Compose use
   `docker compose up -d --build --force-recreate database backend frontend`.
   Confirm an old JWT receives 401, an active account can log in, and the old
   DB password fails. Check every replica. The default idle limit is 15 minutes.
   Admins can set the approved duration under Settings → System → General → Operations.
   Access tokens last at most 15 minutes. Background rotation preserves the idle deadline.
   A password change invalidates that account's earlier tokens. Never roll
   back to a compromised secret.

## If an export or password disclosure is suspected

* Revoke affected Google grants for every lab and general account, including
  refresh tokens from old exports. Rotate the OAuth client secret in Google
  Cloud, install the replacement credentials in DRDB and disable/delete the old
  secret. Reauthorize each affected account and test Gmail and Calendar.
  Deleting local token files alone cannot revoke access.
  See [Google OAuth client management](https://support.google.com/cloud/answer/15549257)
  and [Google token revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke).
* If hashes may have leaked, invalidate affected passwords before reopening
  access. Verify recovery email ownership, secure the mail service and test
  recovery on a controlled account first. For a system-wide reset, an active
  Admin can use [Force password reset for everyone](README.md#require-a-password-reset-across-all-labs)
  under Settings → System → General → Password security. Notify all labs
  that recovery emails are sent only on request.

  If the application is unavailable, the DBA can invalidate all nonretired
  credentials with the following statement during downtime. It includes admins
  and prevents password login until recovery. Scope by verified IDs for a
  limited incident. Confirm the affected count before committing.

  ```sql
  START TRANSACTION;
  UPDATE Personnel SET Password = '', temporaryPassword = 1 WHERE Retired = 0;
  SELECT ROW_COUNT();
  ```

  Use `COMMIT` after verification or `ROLLBACK` if incorrect. Use Forgot Password
  to issue individual temporary credentials. Do not rely on it alone for
  containment: the current password works until the temporary one is used. Require users to choose new unique
  passwords and change reused passwords elsewhere. Verify old credentials fail.
  Reapply containment if restoring an older database.

## Archive handling

Use encrypted disks for the backend temporary directory and persistent volumes.
Plaintext SQL and runtime files exist during processing. Check for abandoned
temporary work directories after crashes. Restrict backup access to approved
operators. Import only trusted archives over HTTPS. Use the source key as the
archive passphrase, or the original passphrase for a legacy archive. Configure
a distinct destination migration key for automatic encrypted rollback snapshots.
Google credential directories remain local even on legacy imports. Verify lab
account mappings before resuming Google jobs.

Exports are removed after transfer with a one-hour in-process fallback.
New encrypted rollback snapshots expire after 14 days and are checked on
startup and hourly. The newest is always kept, so delete it by hand when it is no
longer needed. Keep `MIGRATION_KEY` for as long as any snapshot may be needed: a
snapshot cannot be opened without the key that made it. To restore one offline,
follow "Undo an import" in the README. Inventory earlier plaintext backups separately. Apply a
short automatic expiry to downloaded copies and secure the keys separately.
Honor incident preservation orders before deleting any existing evidence.
