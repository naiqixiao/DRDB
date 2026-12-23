jest.mock("../../models/DRDB", () => ({
  lab: { findByPk: async () => ({ id: 1 }) },
  schedule: { findAll: async () => [] },
  child: { findAll: async () => [] },
  systemSetting: { findOrCreate: jest.fn(), update: jest.fn() },
}));
jest.mock("../emailMessageService", () => ({ messageOptions: async () => ({}) }));
jest.mock("../emailBrandingService", () => ({}));
jest.mock("../timeOfferEmail", () => ({}));
jest.mock("../timezoneService", () => ({ getEffectiveTimezone: async () => "UTC" }));
jest.mock("../scheduleEmailService", () => ({
  loadContext: async () => ({ labId: 1, schedule: { FK_Family: 2 }, selection: [] }), readOffer: jest.fn(), assertFresh: jest.fn(), conversationFor: jest.fn(),
}));
jest.mock("../reminderService", () => ({ getLabExistsLiteral: jest.fn() }));
jest.mock("../openingVariantService", () => ({}));
jest.mock("../emailOpeningSettings", () => ({}));
jest.mock("../../utils/emailUtil", () => ({ sendLabEmail: jest.fn().mockResolvedValue({ data: {} }) }));

test("a lost greeting reservation pauses delivery until staff confirm the reviewed draft", async () => {
  const { send } = require("../../controllers/gmail");
  const { sendLabEmail } = require("../../utils/emailUtil");
  const { systemSetting } = require("../../models/DRDB");
  const { reserveOpening } = require("../openingFrequency");
  let value = "{}";
  systemSetting.findOrCreate.mockImplementation(async () => [{ SettingValue: value }]);
  systemSetting.update.mockImplementation(async (data, { where }) => {
    if (where.SettingValue !== value) return [0];
    value = data.SettingValue;
    return [1];
  });
  const first = await reserveOpening(1, 2, { id: "familyFirstVisit" });
  const body = { emailType: "Introduction", personalOpening: true, body: "Welcome!" };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
  await send({ body }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "OPENING_CONFLICT" }));
  expect(sendLabEmail).not.toHaveBeenCalled();
  expect(systemSetting.findOrCreate).toHaveBeenCalledTimes(2);
  await first.afterAccept();
  await send({ body }, res);
  expect(sendLabEmail).not.toHaveBeenCalled();
  await send({ body: { ...body, confirmOpeningConflict: true } }, res);
  expect(sendLabEmail).toHaveBeenCalledTimes(1);
  expect(sendLabEmail.mock.calls[0][1]).toMatchObject({ htmlBody: "Welcome!", afterAccept: undefined });
});
