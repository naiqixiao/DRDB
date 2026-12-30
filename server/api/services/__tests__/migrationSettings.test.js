const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock("child_process", () => ({ ...jest.requireActual("child_process"), spawn: jest.fn() }));
jest.mock("../../../jobs/scheduler", () => ({
  pauseJobsForMigration: jest.fn().mockResolvedValue(),
  resumeJobsAfterMigration: jest.fn().mockResolvedValue(),
}));
const { spawn } = require("child_process");
process.env.JWT_KEY = require("crypto").randomBytes(32).toString("hex");
process.env.MIGRATION_KEY = require("crypto").randomBytes(32).toString("hex");
const config = require("../../../config/general");
const migration = require("../systemMigrationService");

test("migration keeps connection settings local while restoring normal data", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drdb-local-config-"));
  const data = path.join(root, "data");
  const settings = path.join(data, "db-settings.json");
  const marker = path.join(data, "marker");
  const realSpawn = jest.requireActual("child_process").spawn;
  const clients = [];
  let archive, archivedFiles;
  jest.spyOn(process, "cwd").mockReturnValue(root);
  jest.replaceProperty(process, "env", { ...process.env, DB_HOST: "localhost", DB_PORT: "3307" });
  config.sequelize.getDialect = () => "mariadb";
  spawn.mockImplementation((command, args, options) => {
    if (command === "tar") {
      if (args[0] === "-czf") {
        expect(fs.existsSync(path.join(args[3], "runtime/api/google"))).toBe(false);
        archivedFiles = fs.readdirSync(path.join(args[3], "runtime", "data"));
      }
      return realSpawn(command, args, options);
    }
    clients.push([command, args]);
    const script = command === "mariadb-dump" ? "console.log('SELECT 1;')" : "process.stdin.resume()";
    return realSpawn(process.execPath, ["-e", script], options);
  });
  try {
    fs.mkdirSync(data);
    const google = path.join(root, "api/google/general");
    fs.mkdirSync(google, { recursive: true });
    fs.writeFileSync(path.join(google, "credentials.json"), "source");
    fs.writeFileSync(path.join(data, "ai-settings.json"), "local AI key");
    fs.writeFileSync(settings, "source override");
    fs.writeFileSync(settings + ".tmp", "partial write");
    fs.writeFileSync(marker, "source data");
    archive = await migration.createExport("fixture passphrase");
    fs.writeFileSync(path.join(google, "credentials.json"), "destination");
    expect(archivedFiles).toEqual(["marker"]);
    fs.writeFileSync(settings, "destination override");
    fs.writeFileSync(marker, "destination data");
    const result = await migration.importArchive(archive, "fixture passphrase");
    expect(fs.readFileSync(path.join(google, "credentials.json"), "utf8")).toBe("destination");
    expect(fs.readFileSync(settings, "utf8")).toBe("destination override");
    expect(fs.readFileSync(marker, "utf8")).toBe("source data");
    expect(fs.readFileSync(result.preImportBackup).subarray(0, 8).toString()).toBe("DRDBMIG1");
    const backups = path.dirname(result.preImportBackup);
    const age = (name, days) => {
      const file = path.join(backups, `rollback-${name.repeat(36)}.drdb-migration`);
      fs.writeFileSync(file, "x");
      fs.utimesSync(file, new Date(), new Date(Date.now() - days * 86400000));
      return file;
    };
    const [recent, expired] = [age("a", 13), age("b", 15)];
    await migration.purgeExpiredArchives();
    expect([result.preImportBackup, recent, expired].map(file => fs.existsSync(file))).toEqual([true, true, false]);
    // The newest backup stays, however old it is.
    fs.rmSync(recent);
    fs.utimesSync(result.preImportBackup, new Date(0), new Date(0));
    await migration.purgeExpiredArchives();
    expect(fs.existsSync(result.preImportBackup)).toBe(true);
    expect(clients.map(([command]) => command)).toEqual(["mariadb-dump", "mariadb-dump", "mariadb"]);
    for (const [, args] of clients) {
      expect(args).toEqual(expect.arrayContaining(["--protocol=TCP", "localhost", "-P", "3307"]));
    }
  } finally {
    jest.restoreAllMocks();
    if (archive) await migration.removeTemporaryFile(archive);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
