const express = require("express");
const request = require("supertest");
jest.mock("../systemMigrationService", () => ({
  isValidPassphrase: () => true, saveUpload: jest.fn(async () => "upload"),
  importArchive: jest.fn(), needsRecovery: () => false, removeTemporaryFile: jest.fn(async () => {}),
}));
const migration = require("../systemMigrationService");
const controller = require("../../controllers/systemMigration");
const app = express();
app.use((req, _, next) => { req.userData = { id: 42, role: "Admin" }; next(); });
app.post("/import", controller.importMigration);
const send = () => request(app).post("/import").set("X-Migration-Passphrase", "fixture").set("X-Migration-Confirmation", "REPLACE THIS SYSTEM");

beforeEach(() => {
  jest.replaceProperty(process, "env", { ...process.env, MIGRATION_SUPER_ADMIN_IDS: "42" });
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

test("import errors say whether the system was changed and remove the upload", async () => {
  migration.importArchive.mockRejectedValueOnce(new Error("Wrong key."));
  await send().expect(500, { message: "Wrong key. This system was not changed." });
  migration.importArchive.mockRejectedValueOnce(Object.assign(new Error("Run the restore."), { replacementStarted: true }));
  await send().expect(500, { message: "Run the restore." });
  migration.saveUpload.mockRejectedValueOnce(new Error("Too large."));
  await send().expect(500, { message: "Too large. This system was not changed." });
  expect(migration.removeTemporaryFile.mock.calls).toEqual([["upload"], ["upload"]]);
});
