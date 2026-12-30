import { watch } from "vue";

// The server's token lifetime is the idle limit. Only real input renews a session:
// background polling must not keep an unattended computer signed in.
const IDLE_LIMIT = 15 * 60 * 1000;
const RENEW_EVERY = 60 * 1000;
const RETRY_AFTER = 10 * 1000;
const INPUT = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"];
let onInput = () => {};

// Input inside a frame does not reach the parent window, so frames register themselves.
export function trackActivity(target) {
  const listener = () => onInput();
  INPUT.forEach(type => target.addEventListener(type, listener, { capture: true, passive: true }));
  return () => INPUT.forEach(type => target.removeEventListener(type, listener, { capture: true }));
}

export function startSession(store, login, logout) {
  let issuedAt = Date.now();
  let nextRenewal = 0; // A restored token may be old, so renew it on the first input.

  const stopWatch = watch(() => store.token, () => {
    issuedAt = Date.now();
    nextRenewal = issuedAt + RENEW_EVERY;
  }, { flush: "sync" });

  onInput = async () => {
    const token = store.token;
    if (!token || store.temporaryPassword || Date.now() < nextRenewal) return;
    nextRenewal = Date.now() + RETRY_AFTER;
    try {
      const { data } = await login.renew();
      // Ignore the reply if the user signed out or received another token meanwhile.
      if (store.token !== token || !data?.token) return;
      // Another tab can finish logout before its storage event reaches us.
      const persisted = JSON.parse(window.localStorage.getItem(store.$id));
      if (!persisted?.token) return logout();
      if (persisted.userID === store.userID && persisted.token === token) store.setToken(data.token);
    } catch {
      // An expired session is handled by the API client. Other failures retry on later input.
    }
  };

  // Once idle past the limit, one request lets the API client sign the user out.
  const timer = setInterval(() => {
    if (store.token && Date.now() - issuedAt > IDLE_LIMIT + 5000) login.check_login().catch(() => {});
  }, 30 * 1000);

  // Activity in one tab keeps this user's other tabs signed in.
  const onStorage = event => {
    if (!store.token || event.storageArea !== window.localStorage) return;
    if (event.key === null) return logout();
    if (event.key !== store.$id) return;
    try {
      const { token, userID } = JSON.parse(event.newValue) || {};
      if (!token && JSON.parse(event.oldValue)?.userID === store.userID) return logout();
      if (token && userID === store.userID && token !== store.token) store.setToken(token);
    } catch { /* Ignore malformed storage. */ }
  };
  window.addEventListener("storage", onStorage);
  const stopTracking = trackActivity(window);

  return () => {
    stopWatch();
    clearInterval(timer);
    window.removeEventListener("storage", onStorage);
    stopTracking();
    onInput = () => {};
  };
}
