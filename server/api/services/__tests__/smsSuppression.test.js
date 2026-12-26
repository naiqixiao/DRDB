// A small in-memory table is enough to follow blocks through their life.
function table() {
  let rows = [];
  const hit = (row, where) => Object.entries(where).every(([field, value]) => row[field] === value);
  const wrap = data => Object.assign(data, {
    update: async changes => Object.assign(data, changes),
    reload: async () => data,
  });
  const api = {
    get rows() { return rows; },
    reset: () => { rows = []; },
    findOne: async ({ where, order }) => {
      const found = rows.filter(row => hit(row, where));
      if (order) found.sort((a, b) => (b.clearedAt || 0) - (a.clearedAt || 0));
      return found[0] || null;
    },
    create: async (data) => { const row = wrap({ id: rows.length + 1, clearedAt: null, ...data }); rows.push(row); return row; },
    findOrCreate: async ({ where, defaults }) => {
      const found = await api.findOne({ where });
      return found ? [found, false] : [await api.create({ ...where, ...defaults }), true];
    },
  };
  return api;
}
const mockOptOut = table();
const mockSenderBlock = table();
jest.mock("../../models/DRDB", () => ({
  smsOptOut: mockOptOut, smsSenderBlock: mockSenderBlock,
  sequelize: { transaction: work => work({ LOCK: { UPDATE: "UPDATE" } }) },
}));
const { applyKeyword, applyProviderRefusal, activeBlock, clearNumberBlock } = require("../sms/suppression");

const phone = "+14165550123";
const labA = { id: 1, labId: 10 };
const labB = { id: 2, labId: 20 };
const at = minute => new Date(Date.UTC(2027, 0, 5, 12, minute));
const status = sender => mockSenderBlock.rows.find(row => row.senderId === sender.id)?.status;

beforeEach(() => { mockOptOut.reset(); mockSenderBlock.reset(); });

test("STOP blocks the number for every lab, once, without needing a family", async () => {
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM1", at: at(0) });
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM1", at: at(0) });
  await applyKeyword({ keyword: "STOP", phone, sender: labB, providerEventId: "SM2", at: at(1) });
  expect(mockOptOut.rows).toHaveLength(1);
  expect(await activeBlock(phone)).toMatchObject({ labId: 10, source: "stop-keyword" });
  expect([status(labA), status(labB)]).toEqual(["blocked", "blocked"]);
});

test("START reopens only the sender it was sent to and leaves the number blocked", async () => {
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM1", at: at(0) });
  await applyKeyword({ keyword: "STOP", phone, sender: labB, providerEventId: "SM2", at: at(1) });
  await applyKeyword({ keyword: "START", phone, sender: labA, providerEventId: "SM3", at: at(2) });
  expect([status(labA), status(labB)]).toEqual(["open", "blocked"]);
  expect(await activeBlock(phone)).toBeTruthy();
});

test("a late START never undoes a newer STOP, and a tie stays blocked", async () => {
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM2", at: at(5) });
  await applyKeyword({ keyword: "START", phone, sender: labA, providerEventId: "SM1", at: at(4) });
  await applyKeyword({ keyword: "START", phone, sender: labA, providerEventId: "SM3", at: at(5) });
  expect(status(labA)).toBe("blocked");
});

test("a Twilio refusal blocks the number everywhere", async () => {
  await applyProviderRefusal({ phone, sender: labA, at: at(0) });
  expect(await activeBlock(phone)).toMatchObject({ source: "provider-21610" });
  expect(status(labA)).toBe("blocked");
});

test("reinstatement needs a reviewer, evidence and the block that was reviewed", async () => {
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM1", at: at(0) });
  const { id } = await activeBlock(phone);
  await expect(clearNumberBlock({ phone, evidence: "Signed form" })).rejects.toMatchObject({ code: "REVIEWER_REQUIRED" });
  await expect(clearNumberBlock({ phone, actorId: 7, evidence: " " })).rejects.toMatchObject({ code: "EVIDENCE_REQUIRED" });
  await expect(clearNumberBlock({ phone, actorId: 7, evidence: "Signed form", expectedId: id + 1 })).rejects.toMatchObject({ code: "BLOCK_CHANGED" });
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM2", at: at(3) });
  await expect(clearNumberBlock({ phone, actorId: 7, evidence: "Signed form", expectedId: id, expectedBlockedAt: at(0) })).rejects.toMatchObject({ code: "BLOCK_CHANGED" });
  await clearNumberBlock({ phone, actorId: 7, evidence: "Signed form", expectedId: id, expectedBlockedAt: at(3), now: at(10) });
  expect(await activeBlock(phone)).toBeNull();
  // Twilio's own block is separate and still stands.
  expect(status(labA)).toBe("blocked");
});

test("after reinstatement an older STOP stays history and a newer one blocks again", async () => {
  await applyKeyword({ keyword: "STOP", phone, sender: labA, providerEventId: "SM1", at: at(0) });
  await clearNumberBlock({ phone, actorId: 7, evidence: "Signed form", now: at(10) });
  await applyKeyword({ keyword: "STOP", phone, sender: labB, providerEventId: "SM2", at: at(5) });
  expect(await activeBlock(phone)).toBeNull();
  await applyKeyword({ keyword: "STOP", phone, sender: labB, providerEventId: "SM3", at: at(11) });
  expect(await activeBlock(phone)).toBeTruthy();
  expect(mockOptOut.rows).toHaveLength(3);
});
