// Restore a pre-import backup without signing in. Stop DRDB first.
//   node scripts/restore-backup.js                        list backups
//   node scripts/restore-backup.js <name> [--skip-backup] restore one
// See "Undo an import" in the README.
const path = require("path");
const readline = require("readline/promises");

const PHRASE = "RESTORE THIS BACKUP";
const root = path.join(__dirname, "..");
let migration;

async function main() {
  // Same startup order as server.js, but without opening the models.
  process.chdir(root);
  require("dotenv").config({ path: path.join(root, ".env"), quiet: true });
  require("../api/services/dbSettings").initialize();
  migration = require("../api/services/systemMigrationService");

  const args = process.argv.slice(2);
  const skipBackup = args.includes("--skip-backup");
  const names = args.filter(arg => arg !== "--skip-backup");
  if (names.length > 1 || names.some(name => name.startsWith("-"))) throw new Error("Give one backup name, optionally with --skip-backup.");

  const backups = await migration.listBackups();
  const describe = backup => `${backup.name}  ${new Date(backup.createdAt).toLocaleString()}  ${Math.ceil(backup.bytes / 1024).toLocaleString()} KB`;
  if (!names.length) {
    if (migration.needsRecovery()) console.log(`An import or restore did not finish, so DRDB is paused. Restore ${migration.recoveryBackup()}\n`);
    console.log(backups.length ? `Backups, newest first:\n${backups.map(describe).join("\n")}\n\nTo restore one: node scripts/restore-backup.js <name>`
      : `No backups found in ${path.join(root, "data/migration-backups")}`);
    return;
  }
  const backup = backups.find(item => item.name === path.basename(names[0]));
  if (!backup) throw new Error("No backup has that name. Run this command without a name to list them.");

  const result = await migration.restoreBackup(backup.file, {
    skipBackup,
    async confirm(manifest) {
      console.log(`Backup verified. It holds the system as of ${new Date(manifest.createdAt).toLocaleString()}.`);
      console.log(`This replaces database "${process.env.DB_NAME || "DRDB"}" on ${process.env.DB_HOST || "localhost"} and the uploaded files.`);
      console.log(skipBackup ? "The current state will NOT be saved first." : "The current state will be saved as a new backup first.");
      console.log("DRDB must be stopped before you continue.");
      const input = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        // Closed input counts as "no".
        const answer = await Promise.race([input.question(`Type ${PHRASE} to continue: `), new Promise(resolve => input.once("close", resolve))]);
        return answer?.trim() === PHRASE;
      } finally {
        input.close();
      }
    },
  });
  if (!result) {
    console.log("\nCancelled. Nothing was changed.");
    process.exitCode = 1;
    return;
  }
  console.log("Restore complete. Start DRDB again.");
  if (result.backup) console.log(`The previous state was saved as ${path.basename(result.backup)}`);
}

main().catch(error => {
  console.error(`Restore failed: ${error.message}`);
  if (migration?.needsRecovery()) console.error("DRDB stays paused until a restore finishes.");
  if (/decrypt/.test(error.message)) console.error("MIGRATION_KEY must be the key that was set when this backup was made.");
  process.exitCode = 1;
});
