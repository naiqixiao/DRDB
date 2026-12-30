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
