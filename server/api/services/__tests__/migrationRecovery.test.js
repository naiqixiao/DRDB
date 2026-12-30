const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock("child_process", () => ({ ...jest.requireActual("child_process"), spawn: jest.fn() }));
jest.mock("../../../jobs/scheduler", () => ({
  pauseJobsForMigration: jest.fn(async () => {}), resumeJobsAfterMigration: jest.fn(async () => {}),
}));
const { spawn } = require("child_process");
const jobs = require("../../../jobs/scheduler");
process.env.JWT_KEY = require("crypto").randomBytes(32).toString("hex");
process.env.MIGRATION_KEY = require("crypto").randomBytes(32).toString("hex");
const config = require("../../../config/general");
const migration = require("../systemMigrationService");

test("a broken import keeps DRDB paused until an import or restore finishes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drdb-recovery-"));
  const realSpawn = jest.requireActual("child_process").spawn;
  let broken = false, archive;
  jest.spyOn(process, "cwd").mockReturnValue(root);
  config.sequelize.getDialect = () => "mysql";
  spawn.mockImplementation((command, args, options) => command === "tar" ? realSpawn(command, args, options)
    : realSpawn(process.execPath, ["-e", command === "mysqldump" ? "console.log('SELECT 1;')"
      : `process.stdin.resume();process.stdin.on('end',()=>process.exit(${broken ? 1 : 0}))`], options));
  try {
    archive = await migration.createExport("fixture passphrase");
    jobs.resumeJobsAfterMigration.mockClear();

    broken = true;
    const error = await migration.importArchive(archive, "fixture passphrase").catch(error => error);
    const original = migration.recoveryBackup();
    expect(error).toMatchObject({ replacementStarted: true, message: expect.stringContaining(original) });
    expect(migration.isMaintenanceMode()).toBe(true);
    expect(migration.isBusy()).toBe(false);

    // Other attempts neither unpause DRDB nor lose the original backup.
    await expect(migration.createExport("fixture passphrase")).rejects.toThrow("paused");
    await expect(migration.importArchive(archive, "wrong passphrase")).rejects.toThrow("decrypt");
    await expect(migration.importArchive(archive, "fixture passphrase")).rejects.toThrow(original);
    const backup = path.join(root, "data/migration-backups", original);
    fs.utimesSync(backup, new Date(0), new Date(0));
    await migration.purgeExpiredArchives();
    expect(fs.existsSync(backup)).toBe(true);
    await expect(migration.restoreBackup(backup, { confirm: () => true })).rejects.toThrow("restore failed");
    expect(migration.isMaintenanceMode()).toBe(true);
    expect(jobs.resumeJobsAfterMigration).not.toHaveBeenCalled();

    broken = false;
    await migration.restoreBackup(backup, { confirm: () => true });
    expect(migration.isMaintenanceMode()).toBe(false);
    await migration.importArchive(archive, "fixture passphrase");
    expect(jobs.resumeJobsAfterMigration).toHaveBeenCalledTimes(1);
  } finally {
    jest.restoreAllMocks();
    if (archive) await migration.removeTemporaryFile(archive);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
