jest.mock("../../models/DRDB", () => ({ systemSetting: { findOne: jest.fn(), upsert: jest.fn() }, lab: { count: jest.fn() } }));
jest.mock("../timezoneService", () => ({ getEffectiveTimezone: async () => "America/Toronto", getGeneralTimezone: async () => "America/Toronto" }));
const model = require("../../models/DRDB");
const { smsProblems, smsPurpose, smsNumber, contactRestrictions, withinTextingHours, SYNC_MAX_AGE_MS } = require("../communication/contactPolicy");
const { parseRules, coverageProblem, loadRules, saveRules } = require("../communication/enrollmentCoverage");

const now = new Date("2027-01-13T17:00:00Z"); // 12:00 in Toronto
const rule = {
  id: "form-a", form: "Enrollment form A", evidence: "Lab records", approvedOn: "2027-01-01", labs: [1],
  purposes: ["scheduling", "reminders", "replies"], recruitmentMethods: ["Online form"],
};
const family = {
  id: 5, CellPhone: "4165550123", Phone: "9055550123", SmsPhoneSource: "CellPhone", SmsDisabled: false, NoMoreContact: 0,
  TrainingSet: 0, TrainingSessionId: null, RecruitmentMethod: "Online form", createdAt: "2026-05-01T12:00:00Z", NextContactDate: null,
};
const sender = { id: 3, labId: 1, enabled: true, lastSyncAt: now };
const base = { family, labId: 1, purpose: "scheduling", sender, rules: [rule], enabled: true, now, timeZone: "America/Toronto" };
const check = changes => smsProblems({ ...base, ...changes });
const withFamily = changes => check({ family: { ...family, ...changes } });

test("a covered family needs no separate permission entry", () => expect(check({})).toEqual([]));

test.each([
  ["system switch", { enabled: false }, "SMS_OFF"],
  ["lab without a number", { sender: null }, "LAB_OFF"],
  ["lab switch", { sender: { ...sender, enabled: false } }, "LAB_OFF"],
  ["another lab missed opt-outs", { otherSenders: [{ lastSyncAt: now, syncError: "DOWN" }] }, "SYNC_STALE"],
  ["failed synchronization", { sender: { ...sender, syncError: "DOWN" } }, "SYNC_STALE"],
  ["missing signed webhook", { webhookMissing: true }, "WEBHOOK_MISSING"],
  ["never synchronized", { sender: { ...sender, lastSyncAt: null } }, "SYNC_STALE"],
  ["stale synchronization", { sender: { ...sender, lastSyncAt: new Date(+now - SYNC_MAX_AGE_MS - 1) } }, "SYNC_STALE"],
  ["no rules", { rules: [] }, "COVERAGE_UNKNOWN"],
  ["overlapping rules", { rules: [rule, { ...rule, id: "form-b" }] }, "COVERAGE_UNKNOWN"],
  ["other lab", { labId: 2, sender: { ...sender, labId: 2 } }, "COVERAGE_LAB"],
  ["uncovered purpose", { purpose: "recruitment" }, "COVERAGE_PURPOSE"],
  ["number block", { numberBlocked: true }, "NUMBER_BLOCKED"],
  ["sender block", { senderBlocked: true }, "SENDER_BLOCKED"],
])("%s blocks on its own", (_, changes, reason) => expect(check(changes)).toEqual([reason]));

test.each([
  ["practice family", { TrainingSet: 1 }, "TRAINING_FAMILY"],
  ["practice session", { TrainingSessionId: 9 }, "TRAINING_FAMILY"],
  ["do not contact", { NoMoreContact: 1 }, "NO_CONTACT"],
  ["declined texts", { SmsDisabled: 1 }, "FAMILY_DECLINED"],
  ["unknown cohort", { RecruitmentMethod: "Hospital" }, "COVERAGE_UNKNOWN"],
  ["no selected number", { CellPhone: "" }, "NO_NUMBER"],
  ["US number", { CellPhone: "2125550123" }, "INVALID_NUMBER"],
])("%s blocks on its own", (_, changes, reason) => expect(withFamily(changes)).toEqual([reason]));

test("choosing Text never grants permission", () => {
  expect(check({ rules: [], family: { ...family, PreferredChannel: "text" } })).toEqual(["COVERAGE_UNKNOWN"]);
});

test("a text never falls back to the other phone field", () => {
  expect(smsNumber({ ...family, CellPhone: null })).toMatchObject({ source: "CellPhone", present: false, phone: null });
  expect(smsNumber({ ...family, SmsPhoneSource: "Phone" }).phone).toBe("+19055550123");
  expect(smsNumber({ ...family, SmsPhoneSource: "Email" }).source).toBe("CellPhone");
});

test("the next contact date limits recruitment only, and only that rule is overridden", () => {
  const recruiting = { purpose: "recruitment", rules: [{ ...rule, purposes: ["recruitment", "scheduling"] }], family: { ...family, NextContactDate: "2027-01-14" } };
  expect(check(recruiting)).toEqual(["NEXT_CONTACT_DATE"]);
  expect(check({ ...recruiting, purpose: "scheduling" })).toEqual([]);
  expect(check({ ...recruiting, family: { ...family, NextContactDate: "2027-01-13" } })).toEqual([]);
  expect(check({ ...recruiting, overrideNextContact: true })).toEqual([]);
  expect(check({ ...recruiting, overrideNextContact: true, overrideQuietHours: true, numberBlocked: true, rules: [] }))
    .toEqual(["COVERAGE_UNKNOWN", "NUMBER_BLOCKED"]);
});

test("texting hours are 9:00 to 20:00 in the lab's timezone, across daylight saving", () => {
  const zone = "America/Toronto";
  expect(withinTextingHours(new Date("2027-01-13T13:59:59Z"), zone)).toBe(false);
  expect(withinTextingHours(new Date("2027-01-13T14:00:00Z"), zone)).toBe(true);
  expect(withinTextingHours(new Date("2027-01-14T00:59:59Z"), zone)).toBe(true);
  expect(withinTextingHours(new Date("2027-01-14T01:00:00Z"), zone)).toBe(false);
  expect(withinTextingHours(new Date("2027-07-13T13:00:00Z"), zone)).toBe(true);
  expect(withinTextingHours(new Date("2027-01-13T14:00:00Z"), "America/Vancouver")).toBe(false);
});

test("only a reply may override quiet hours", () => {
  const night = { now: new Date("2027-01-14T03:00:00Z"), sender: { ...sender, lastSyncAt: new Date("2027-01-14T03:00:00Z") }, overrideQuietHours: true };
  expect(check(night)).toEqual(["QUIET_HOURS"]);
  expect(check({ ...night, purpose: "replies" })).toEqual([]);
});

test("purpose comes from the message type and the saved booking", () => {
  expect(smsPurpose("Introduction", { Status: "TBD" })).toBe("recruitment");
  expect(smsPurpose("Follow-up", { Status: "TBD" })).toBe("recruitment");
  expect(smsPurpose("Follow-up", { Status: "Rescheduling" })).toBe("scheduling");
  expect(smsPurpose("TimeOffer", { Status: "TBD" })).toBe("recruitment");
  expect(smsPurpose("Reminder", { Status: "Confirmed" })).toBe("scheduling");
  expect(smsPurpose("Reminder", { Status: "Confirmed" }, { automated: true })).toBe("reminders");
  expect(smsPurpose("ThankYou", {})).toBe("completion");
  expect(smsPurpose("Reply", {})).toBe("replies");
  expect(() => smsPurpose("Newsletter", {})).toThrow();
});

test("a missing family is never contactable", () => {
  expect(contactRestrictions(null)).toEqual(["FAMILY_NOT_FOUND"]);
  expect(check({ family: null })).toEqual(["FAMILY_NOT_FOUND"]);
});

describe("coverage rules", () => {
  test("enrollment dates are inclusive", () => {
    const dated = { ...rule, recruitmentMethods: undefined, enrolledFrom: "2026-05-01", enrolledTo: "2026-05-01" };
    expect(coverageProblem([dated], family, 1, "scheduling")).toBeNull();
    expect(coverageProblem([dated], { ...family, createdAt: "2026-05-02T00:00:00Z" }, 1, "scheduling")).toBe("COVERAGE_UNKNOWN");
    expect(coverageProblem([dated], { ...family, createdAt: null }, 1, "scheduling")).toBe("COVERAGE_UNKNOWN");
  });

  test.each([
    ["no cohort", { recruitmentMethods: undefined }], ["cohort and everyone", { allFamilies: true }], ["no evidence", { evidence: " " }],
    ["no labs", { labs: [] }], ["bad purpose", { purposes: ["marketing"] }], ["bad date", { approvedOn: "2027-02-30" }],
    ["reversed dates", { enrolledFrom: "2026-02-01", enrolledTo: "2026-01-01" }], ["typo in a field", { recruitmentMethod: ["x"] }],
  ])("%s is refused", (_, changes) => {
    const input = JSON.parse(JSON.stringify({ ...rule, ...changes }));
    expect(() => parseRules([input])).toThrow();
  });

  test("a missing or damaged setting covers nobody", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    for (const row of [null, { SettingValue: "" }, { SettingValue: "{" }, { SettingValue: '[{"id":"x"}]' }]) {
      model.systemSetting.findOne.mockResolvedValueOnce(row);
      expect(await loadRules()).toEqual([]);
    }
    warn.mockRestore();
  });

  test("a rule cannot name a lab that does not exist", async () => {
    model.lab.count.mockResolvedValueOnce(0);
    await expect(saveRules([rule])).rejects.toMatchObject({ status: 400 });
    expect(model.systemSetting.upsert).not.toHaveBeenCalled();
  });
});
