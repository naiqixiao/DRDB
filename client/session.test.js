import test from "node:test";
import assert from "node:assert/strict";
import { reactive } from "vue";
import { startSession } from "./src/services/session.js";

function session(t) {
  const store = reactive({
    $id: "main", token: "original", userID: 42,
    setToken(token) { this.token = token; },
  });
  const original = JSON.stringify(store);
  let stored = original;
  const browser = new EventTarget();
  browser.localStorage = { getItem: () => stored };
  globalThis.window = browser;
  const renewal = Promise.withResolvers();
  const logout = () => { store.token = null; store.userID = null; };
  const stop = startSession(store, { renew: () => renewal.promise }, logout);
  t.after(() => { stop(); delete globalThis.window; });
  browser.dispatchEvent(new Event("keydown"));
  return {
    store,
    change(value, notify = true) {
      stored = JSON.stringify(value);
      if (notify) browser.dispatchEvent(Object.assign(new Event("storage"), {
        storageArea: browser.localStorage, key: store.$id, oldValue: original, newValue: stored,
      }));
    },
    async finish() {
      renewal.resolve({ data: { token: "renewed" } });
      await renewal.promise;
    },
  };
}

test("logout in another tab clears the session and a late renewal cannot restore it", async t => {
  const tab = session(t);
  tab.change({ token: null, userID: null });
  assert.equal(tab.store.token, null);
  await tab.finish();
  assert.equal(tab.store.token, null);
});

test("renewal sees logout even before the storage event arrives", async t => {
  const tab = session(t);
  tab.change({ token: null, userID: null }, false);
  await tab.finish();
  assert.equal(tab.store.token, null);
});

test("same-user renewal propagates and supersedes an outstanding request", async t => {
  const tab = session(t);
  tab.change({ token: "other-tab", userID: 42 });
  await tab.finish();
  assert.equal(tab.store.token, "other-tab");
});

test("active sessions still renew normally", async t => {
  const tab = session(t);
  await tab.finish();
  assert.equal(tab.store.token, "renewed");
});

function timedSession(t, minutes) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1800000000000 });
  const browser = new EventTarget();
  globalThis.window = browser;
  const start = Date.now();
  const token = (expiry, idle) => 'a.' + btoa(JSON.stringify({
    exp: (start + expiry * 60000) / 1000, idleUntil: (start + idle * 60000) / 1000,
  })) + '.b';
  const store = reactive({ token: token(Math.min(minutes, 15), minutes), userID: 1,
    setToken(value) { this.token = value; } });
  browser.localStorage = { getItem: () => JSON.stringify(store) };
  const warning = {};
  const renew = t.mock.fn(async passive => ({ data: { token: passive ? token(27, minutes) : token(8, 8) } }));
  const stop = startSession(store, { renew }, () => { store.token = null; }, warning);
  t.after(() => { stop(); delete globalThis.window; });
  return { warning, store, renew, browser };
}

test("two-minute warning requires explicit confirmation and then resets", async t => {
  const { warning, renew, browser, store } = timedSession(t, 5);
  t.mock.timers.tick(179000);
  assert.equal(warning.seconds, 0);
  t.mock.timers.tick(1000);
  assert.equal(warning.seconds, 120);
  browser.dispatchEvent(new Event("pointermove"));
  assert.equal(renew.mock.callCount(), 0);
  await warning.stay();
  assert.equal(warning.seconds, 0);
  assert.equal(renew.mock.calls[0].arguments[0], false);
  t.mock.timers.tick(120000);
  assert.ok(store.token);
});

test("warning counts down and logout cannot be undone after expiry", async t => {
  const { warning, store, renew } = timedSession(t, 5);
  t.mock.timers.tick(299000);
  assert.equal(warning.seconds, 1);
  t.mock.timers.tick(1000);
  assert.equal(store.token, null);
  await warning.stay();
  assert.equal(renew.mock.callCount(), 0);
});

test("long idle windows rotate credentials without treating the rotation as input", async t => {
  const { warning, renew, store } = timedSession(t, 30);
  t.mock.timers.tick(720000);
  await Promise.resolve();
  assert.equal(renew.mock.calls[0].arguments[0], true);
  t.mock.timers.tick(180000);
  assert.ok(store.token);
  assert.equal(warning.seconds, 0);
});

test("failed confirmation leaves the countdown open for retry", async t => {
  const { warning, renew, store } = timedSession(t, 5);
  t.mock.timers.tick(180000);
  renew.mock.mockImplementationOnce(async () => { throw Error("offline"); });
  await warning.stay();
  assert.equal(warning.error, true);
  assert.equal(warning.busy, false);
  assert.equal(warning.seconds, 120);
  await warning.stay();
  assert.equal(warning.seconds, 0);
  assert.ok(store.token);
});

test("a waking tab accepts another tab's renewal before expiring the shared session", t => {
  const { store, browser, warning } = timedSession(t, 5);
  t.mock.timers.tick(180000);
  const exp = Date.now() / 1000 + 300;
  const token = 'a.' + btoa(JSON.stringify({ exp, idleUntil: exp })) + '.b';
  browser.localStorage.getItem = () => JSON.stringify({ token, userID: 1 });
  t.mock.timers.tick(120000);
  assert.equal(store.token, token);
  assert.equal(warning.seconds, 0);
});
