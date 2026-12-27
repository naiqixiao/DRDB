// The lab is authorized once. A request body must never be able to change it afterwards.
const mockSettings = { saveSender: jest.fn(async () => ({})), saveTemplate: jest.fn(async () => ({})), sendTestText: jest.fn(async () => ({})) };
jest.mock("../sms/settings", () => mockSettings);
const express = require("express");
const request = require("supertest");
const router = require("../../routes/smsSettings");

const app = express();
app.use(express.json());
app.use((req, res, next) => { req.smsLab = 1; req.smsUser = { id: 7, Role: "Admin" }; next(); }, router);

test.each([
  ["put", "/sender", "saveSender"], ["put", "/templates/Confirmation", "saveTemplate"], ["post", "/test", "sendTestText"],
])("%s %s keeps the authorized lab and person", async (method, path, name) => {
  await request(app)[method](path).send({ labId: 2, actorId: 99, enabled: true }).expect(200);
  expect(mockSettings[name]).toHaveBeenCalledWith(expect.objectContaining({ labId: 1, actorId: 7 }));
});
