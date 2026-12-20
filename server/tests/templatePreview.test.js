jest.mock("../api/models/DRDB", () => ({
  personnel: { findOne: jest.fn() }, lab: { findByPk: jest.fn() }, schedule: { findOne: jest.fn() },
}));
jest.mock("../api/middleware/check-auth", () => (req, res, next) => { req.userData = { id: 5 }; next(); });
jest.mock("../api/middleware/oAuth", () => ({ withFailureStatus: () => (req, res, next) => next() }));
jest.mock("../api/utils/emailUtil", () => ({ sendLabEmail: jest.fn() }));
jest.mock("../api/services/emailBrandingService", () => ({
  prepareEmail: async options => ({ htmlBody: options.htmlBody }),
}));
const express = require("express");
const request = require("supertest");
const model = require("../api/models/DRDB");
const app = express();
app.use(express.json());
app.use("/gmail", require("../api/routes/gmail"));
const sample = { lab: 7, subject: "Sample", body: "<p>Sample</p>" };

test("study previews render without a schedule while participation previews require one", async () => {
  model.personnel.findOne.mockResolvedValue({ FK_Lab: 7 });
  model.lab.findByPk.mockResolvedValue({ id: 7 });
  const preview = await request(app).post("/gmail/template-preview").send(sample).expect(200);
  expect(preview.body.htmlBody).toBe(sample.body);
  const invalid = await request(app).post("/gmail/preview").send(sample).expect(400);
  expect(invalid.body.code).toBe("SCHEDULE_REQUIRED");
  expect(model.schedule.findOne).not.toHaveBeenCalled();
  expect(require("../api/utils/emailUtil").sendLabEmail).not.toHaveBeenCalled();
});

test("sample rendering still requires lab authorization", async () => {
  model.personnel.findOne.mockResolvedValue({ FK_Lab: 9 });
  await request(app).post("/gmail/template-preview").send(sample).expect(403);
});

test.each(["preview", "send"])("%s refuses an incomplete browser selection", async route => {
  model.personnel.findOne.mockResolvedValue({ FK_Lab: 7 });
  model.lab.findByPk.mockResolvedValue({ id: 7 });
  model.schedule.findOne.mockResolvedValue({ id: 15, FK_Family: 2 });
  model.appointment = { findAll: jest.fn().mockResolvedValue([{ id: 31, FK_Family: 2, Study: { FK_Lab: 7 } }]) };
  const result = await request(app).post("/gmail/" + route)
    .send({ ...sample, scheduleId: 15, emailType: "Introduction" }).expect(400);
  expect(result.body.code).toBe("APPOINTMENTS_REQUIRED");
  expect(require("../api/utils/emailUtil").sendLabEmail).not.toHaveBeenCalled();
});
