jest.mock("../api/models/DRDB", () => ({
  sequelize: { transaction: fn => fn({ LOCK: { UPDATE: "UPDATE" } }) },
  personnel: { findByPk: async () => ({ FK_Lab: 8 }) },
  trainingVerification: (() => {
    const rows = new Map();
    const key = r => r.FK_Personnel + ":" + r.purpose;
    return {
      create: async fields => rows.set(key(fields), structuredClone(fields)),
      findOne: async ({ where }) => {
        const fields = rows.get(key(where));
        if (!fields) return null;
        return {
          ...structuredClone(fields),
          changed() {},
          set(data) {
            Object.assign(this, data);
          },
          async save() {
            rows.set(key(where), {
              ...fields,
              payload: structuredClone(this.payload),
              expiresAt: this.expiresAt
            });
          },
          async destroy() {
            rows.delete(key(where));
          }
        };
      }
    };
  })(),
  lab: { findAll: jest.fn(async () => []) },
  trainingSession: {
    findOne: jest.fn(async () => null),
    findAll: jest.fn(async () => []),
    count: jest.fn(async () => 0)
  }
}));
jest.mock("fs", () => {
  const files = new Map();
  return {
    ...jest.requireActual("fs"),
    mkdirSync: jest.fn(),
    existsSync: name => files.has(name),
    readFileSync: name =>
      String(name).includes("credentials.json")
        ? '{"web":{"client_id":"id","client_secret":"secret"}}'
        : files.get(name),
    writeFileSync: (name, data) => files.set(name, data),
    renameSync: (name, dest) => {
      files.set(dest, files.get(name));
      files.delete(name);
      files.set(require("path").dirname(dest), true);
    },
    readdirSync: name =>
      [...files.keys()].filter(n => n.startsWith(name + "/")).map(n => n.slice(name.length + 1)),
    unlinkSync: name => files.delete(name)
  };
});
jest.mock("googleapis", () => {
  let scope;
  const request = jest.fn(async () => ({ data: { emailAddress: "practice@example.org" } }));
  class OAuth2 {
    constructor() {
      this.request = request;
    }
    generateCodeVerifierAsync() {
      return { codeVerifier: "test", codeChallenge: "challenge" };
    }
    generateAuthUrl(data) {
      scope = data.scope;
      return data.state;
    }
    getToken() {
      return { tokens: { scope: scope.join(" "), refresh_token: "fake" } };
    }
    setCredentials() {}
  }
  return { google: { auth: { OAuth2 } }, request };
});
jest.mock("../api/utils/emailUtil", () => ({ encodeMessage: jest.fn(() => "raw") }));
const account = require("../api/services/training/account");
const { encodeMessage } = require("../api/utils/emailUtil");
const db = require("../api/models/DRDB");
const { request } = require("googleapis");
const user = { id: 12, FK_Lab: 8, Role: "Admin" };
const run = (action, data = {}, actor = user) =>
  account.admin(actor, { action, ...data }, "https://drdb.example.org");
test("account setup is limited to Admin, PI and Lab manager, bound to the initiator, and rejects shared mailboxes", async () => {
  for (const Role of ["RA", "PostDoc", "GradStudent"]) {
    for (const action of ["status", "test", "connect", "finish", "disconnect"]) {
      await expect(run(action, {}, { ...user, Role })).rejects.toMatchObject({ status: 403 });
    }
  }
  let { url: state } = await run("connect");
  await expect(run("finish", { state }, { ...user, id: 13 })).rejects.toMatchObject({ status: 400 });
  db.lab.findAll.mockResolvedValueOnce([{ Email: "practice@example.org" }]);
  await expect(run("finish", { state })).rejects.toMatchObject({ status: 409 });
  state = (await run("connect")).url;
  expect(await run("finish", { state })).toEqual({ email: "practice@example.org" });
  await expect(run("finish", { state })).rejects.toMatchObject({ status: 400 });
  db.personnel.findByPk = async () => ({ FK_Lab: 9 });
  const second = { ...user, FK_Lab: 9 };
  state = (await run("connect", {}, second)).url;
  await expect(run("finish", { state }, second)).rejects.toMatchObject({ status: 409 });
  db.personnel.findByPk = async () => ({ FK_Lab: 8 });
  await expect(account.guardProduction({ request })).rejects.toMatchObject({ status: 400 });
  await expect(account.connection(8, "wrong@example.org")).rejects.toMatchObject({ status: 409 });
});
test("verification proof is rate limited, restricted to owner and lab, and single use", async () => {
  const state = (await run("connect")).url;
  await run("finish", { state });
  const inbox = "tester@example.org";
  await account.verify(user, { email: inbox });
  await expect(account.verify(user, { email: inbox })).rejects.toMatchObject({ status: 429 });
  const envelope = encodeMessage.mock.calls.at(-1)[0];
  expect(envelope.to).toBe(inbox);
  expect(envelope.from).toBe("practice@example.org");
  const code = envelope.body.match(/\d{6}/)[0];
  const { proof } = await account.verify(user, { code });
  await expect(account.consume({ ...user, id: 13 }, proof)).rejects.toThrow();
  await expect(account.consume({ ...user, FK_Lab: 10 }, proof)).rejects.toThrow();
  expect((await account.consume(user, proof)).simulatedEmail).toBe(inbox);
  await expect(account.consume(user, proof)).rejects.toThrow();
  db.trainingSession.count.mockResolvedValueOnce(1);
  await expect(run("disconnect")).rejects.toMatchObject({ status: 409 });
});
test("no header injection or multiple destinations", async () => {
  await expect(account.deliver({}, "a@example.org,other@example.org", "test", "")).rejects.toMatchObject({
    status: 400
  });
  await expect(account.deliver({}, "a@example.org\r\nBcc: x@example.org", "test", "")).rejects.toMatchObject({
    status: 400
  });
});

test("five failed attempts permanently invalidate a code and expiry clears a pending flow", async () => {
  const state = (await run("connect")).url;
  await run("finish", { state });
  const learner = { ...user, id: 82 };
  await account.verify(learner, { email: "tester@example.org" });
  const code = encodeMessage.mock.calls.at(-1)[0].body.match(/\d{6}/)[0];
  for (let i = 0; i < 5; i++)
    await expect(account.verify(learner, { code: "000000" })).rejects.toMatchObject({ status: 400 });
  await expect(account.verify(learner, { code })).rejects.toMatchObject({ status: 400 });
  const next = (await run("connect")).url;
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 601000);
  try {
    await expect(run("finish", { state: next })).rejects.toMatchObject({ status: 400 });
  } finally {
    clock.mockRestore();
  }
});

test("only the lab's cleanup status and retry details are projected to admins", async () => {
  db.trainingSession.findAll.mockResolvedValueOnce([
    {
      id: 72,
      progress: { cleanup: { attempts: 3, resources: { folder: "private" } } },
      lastError: "Check connection"
    }
  ]);
  const result = await run("status");
  expect(result.cleanup).toEqual([{ id: 72, attempts: 3, error: "Check connection" }]);
  expect(db.trainingSession.findAll.mock.calls.at(-1)[0].where).toMatchObject({
    status: "closed",
    FK_Lab: user.FK_Lab
  });
});
