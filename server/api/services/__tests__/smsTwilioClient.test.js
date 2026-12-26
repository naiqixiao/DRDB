'use strict';

const LAB = '+14165550100';
const FAMILY = '+14165550101';
const OTHER = '+14165550199';

const savedEnv = { ...process.env };

function loadFresh() {
  jest.resetModules();
  return {
    client: require('../sms/twilioClient'),
    fake: require('../../../demo/fakeTwilio'),
  };
}

function setEnv(values) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  process.env = { ...savedEnv };
  jest.resetModules();
});

test('all three calls reject with SMS_DISABLED when nothing is installed', async () => {
  const { client } = loadFresh();
  await expect(client.sendMessage({ from: LAB, to: FAMILY, body: 'Hello', reference: 'ref-1' }))
    .rejects.toMatchObject({ code: 'SMS_DISABLED' });
  await expect(client.fetchMessage('SM00000000000000000000000000000000'))
    .rejects.toMatchObject({ code: 'SMS_DISABLED' });
  await expect(client.listMessages({ to: FAMILY })).rejects.toMatchObject({ code: 'SMS_DISABLED' });
});

test('installProvider refuses non-demo databases outside tests', async () => {
  for (const dbName of ['DRDB', 'drdb_demo_google', 'DRDB_DEMO_GOOGLE', 'DRDB_DEMO_GOOGLE_x', 'DRDB_DEMO_GOOGLE_', undefined]) {
    const { client, fake } = loadFresh();
    setEnv({ NODE_ENV: 'development', DB_NAME: dbName });
    expect(() => client.installProvider(fake)).toThrow(expect.objectContaining({ code: 'SMS_PROVIDER_REFUSED' }));
    // A refused install leaves the client disabled.
    await expect(client.sendMessage({ from: LAB, to: FAMILY, body: 'Hello' })).rejects.toMatchObject({ code: 'SMS_DISABLED' });
  }
});

test('installProvider accepts DRDB_DEMO and DRDB_DEMO_... outside tests', () => {
  for (const dbName of ['DRDB_DEMO', 'drdb_demo', 'DRDB_DEMO_x', 'DRDB_DEMO_x1']) {
    const { client, fake } = loadFresh();
    setEnv({ NODE_ENV: 'development', DB_NAME: dbName });
    expect(() => client.installProvider(fake)).not.toThrow();
  }
});

test('installProvider accepts any database in NODE_ENV=test', () => {
  for (const dbName of ['DRDB', 'DRDB_DEMO_GOOGLE', 'DRDB_DEMO_GOOGLE_x']) {
    const { client, fake } = loadFresh();
    setEnv({ NODE_ENV: 'test', DB_NAME: dbName });
    expect(() => client.installProvider(fake)).not.toThrow();
  }
});

test('installProvider rejects a provider without the three methods', () => {
  const { client } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  expect(() => client.installProvider(null)).toThrow(expect.objectContaining({ code: 'SMS_PROVIDER_REFUSED' }));
  expect(() => client.installProvider({})).toThrow(expect.objectContaining({ code: 'SMS_PROVIDER_REFUSED' }));
  expect(() => client.installProvider({ sendMessage: async () => {} }))
    .toThrow(expect.objectContaining({ code: 'SMS_PROVIDER_REFUSED' }));
});

test('fake send is queued, fetch delivers it, and SIDs are unique', async () => {
  const { client, fake } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  fake.reset();
  client.installProvider(fake);

  const first = await client.sendMessage({ from: LAB, to: FAMILY, body: 'Hello', reference: 'ref-1' });
  const second = await client.sendMessage({ from: LAB, to: OTHER, body: 'Hello again' });
  expect(first.status).toBe('queued');
  expect(first.direction).toBe('outbound');
  expect(first.reference).toBe('ref-1');
  expect(first.dateCreated).toEqual(expect.any(String));
  expect(first.sid).not.toBe(second.sid);
  expect(first.sid).toMatch(/^SM[0-9a-f]{32}$/);

  const fetched = await client.fetchMessage(first.sid);
  expect(fetched.status).toBe('delivered');
  expect(fetched.sid).toBe(first.sid);
  expect((await client.fetchMessage(first.sid)).status).toBe('delivered');
  await expect(client.fetchMessage('SM00000000000000000000000000000000'))
    .rejects.toMatchObject({ code: 'SMS_NOT_FOUND' });
});

test('listMessages filters by to, from and since', async () => {
  const { client, fake } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  fake.reset();
  client.installProvider(fake);

  await client.sendMessage({ from: LAB, to: FAMILY, body: 'One' });
  await client.sendMessage({ from: LAB, to: OTHER, body: 'Two' });
  fake.addInbound({ from: FAMILY, to: LAB, body: 'Reply' });

  expect((await client.listMessages({})).map((m) => m.body)).toEqual(['One', 'Two', 'Reply']);
  expect((await client.listMessages({ to: FAMILY })).map((m) => m.body)).toEqual(['One']);
  expect((await client.listMessages({ from: FAMILY })).map((m) => m.body)).toEqual(['Reply']);
  expect(await client.listMessages({ since: new Date(Date.now() + 60000) })).toEqual([]);
  expect((await client.listMessages({ since: '2000-01-01T00:00:00.000Z' })).length).toBe(3);
});

test('inbound texts are received and visible through the client', async () => {
  const { client, fake } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  fake.reset();
  client.installProvider(fake);

  const inbound = fake.addInbound({ from: FAMILY, to: LAB, body: 'Tuesday works' });
  expect(inbound.direction).toBe('inbound');
  expect(inbound.status).toBe('received');
  expect(inbound.from).toBe(FAMILY);
  expect(inbound.to).toBe(LAB);
  expect((await client.fetchMessage(inbound.sid)).body).toBe('Tuesday works');
  expect((await client.listMessages({ from: FAMILY }))[0].sid).toBe(inbound.sid);
});

test('a simulated failed delivery is reported by fetch', async () => {
  const { client, fake } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  fake.reset();
  client.installProvider(fake);

  const sent = await client.sendMessage({ from: LAB, to: FAMILY, body: 'Hello' });
  fake.simulateFailedDelivery(sent.sid);
  const fetched = await client.fetchMessage(sent.sid);
  expect(fetched.status).toBe('failed');
  expect(fetched.errorMessage).toMatch(/Simulated delivery failure/);
});

test('error 21610 blocks sends to the chosen number only', async () => {
  const { client, fake } = loadFresh();
  setEnv({ NODE_ENV: 'test', DB_NAME: 'DRDB' });
  fake.reset();
  client.installProvider(fake);

  fake.simulateError21610(FAMILY);
  await expect(client.sendMessage({ from: LAB, to: FAMILY, body: 'Hello' }))
    .rejects.toMatchObject({ code: 21610, errorCode: 21610 });
  expect(await client.sendMessage({ from: LAB, to: OTHER, body: 'Hello' })).toMatchObject({ status: 'queued' });
});

test('createFakeTwilio makes an isolated fake', async () => {
  const { fake } = loadFresh();
  const isolated = fake.createFakeTwilio();
  expect(isolated.messages).toEqual([]);
  const sent = await isolated.sendMessage({ from: LAB, to: FAMILY, body: 'Isolated' });
  expect(sent.status).toBe('queued');
  expect(fake.messages).toEqual([]);
});

test('demo install installs the fake in fake mode only', async () => {
  jest.resetModules();
  setEnv({ DEMO_GOOGLE: undefined, NODE_ENV: 'development', DB_NAME: 'DRDB_DEMO' });
  const install = require('../../../demo/install');
  expect(install.REAL).toBe(false);
  expect(install.installFakeTwilio()).toBe(true);
  const client = require('../sms/twilioClient');
  const sent = await client.sendMessage({ from: LAB, to: FAMILY, body: 'Demo' });
  expect(sent.status).toBe('queued');
});

test('demo install installs nothing in real-Google mode', async () => {
  jest.resetModules();
  setEnv({ DEMO_GOOGLE: 'real', NODE_ENV: 'development', DB_NAME: 'DRDB_DEMO_GOOGLE' });
  const install = require('../../../demo/install');
  expect(install.REAL).toBe(true);
  expect(install.installFakeTwilio()).toBe(false);
  const client = require('../sms/twilioClient');
  await expect(client.sendMessage({ from: LAB, to: FAMILY, body: 'Demo' }))
    .rejects.toMatchObject({ code: 'SMS_DISABLED' });
});
