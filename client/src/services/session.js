import { watch } from "vue";

const WARNING_MS = 120000;

// Only the server authenticates claims. Read the signed times here for the UI.
function timing(token) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { idleUntil, exp } = JSON.parse(atob(payload));
    if (Number.isSafeInteger(exp)) return { deadline: (idleUntil ?? exp) * 1000, expires: exp * 1000 };
  } catch { /* A legacy token is checked by the server on the next request. */ }
  const expires = Date.now() + 900000;
  return { deadline: expires, expires };
}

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

export function startSession(store, login, logout, warning = {}) {
  let { deadline, expires } = timing(store.token);
  let nextRenewal = 0;
  let pending = false;
  let lastInput = 0;
  let stopped = false;

  const stopWatch = watch(() => store.token, token => {
    ({ deadline, expires } = timing(token));
    nextRenewal = Date.now() + RENEW_EVERY;
    lastInput = 0;
    warning.seconds = 0;
    warning.error = false;
  }, { flush: "sync" });

  async function renew(passive = false, delay = 0) {
    const token = store.token;
    if (!token || pending || store.temporaryPassword) return;
    pending = true;
    warning.busy = true;
    warning.error = false;
    nextRenewal = Date.now() + RETRY_AFTER;
    try {
      const { data } = await login.renew(passive, delay);
      if (stopped || store.token !== token || !data?.token) return;
      const persisted = JSON.parse(window.localStorage.getItem(store.$id));
      if (!persisted?.token) return logout();
      if (persisted.userID === store.userID && persisted.token === token) store.setToken(data.token);
    } catch {
      // The API client handles 401. Leave the deadline intact on network errors.
      if (store.token === token && warning.seconds) warning.error = true;
    } finally {
      pending = false;
      warning.busy = false;
    }
  }

  function tick() {
    if (!store.token) return;
    const now = Date.now();
    const remaining = Math.min(deadline, expires) - now;
    if (remaining <= 0) {
      // A suspended tab can wake before its queued storage events arrive.
      // Do not clear a newer session renewed by another tab.
      try {
        const saved = JSON.parse(window.localStorage.getItem(store.$id));
        if (saved?.token && saved.userID === store.userID && saved.token !== store.token &&
            timing(saved.token).expires > now) return store.setToken(saved.token);
      } catch { /* No usable saved session. */ }
      return logout();
    }
    if (store.temporaryPassword) return;
    if (lastInput && now >= nextRenewal && now < deadline - WARNING_MS) {
      return renew(false, now - lastInput);
    }
    // Rotate before the access token expires, without counting this as input.
    if (expires < deadline && expires - now <= 180000 && now >= nextRenewal) {
      return renew(true);
    }
    warning.seconds = remaining <= WARNING_MS ? Math.ceil(remaining / 1000) : 0;
  }

  onInput = () => {
    if (!store.token || store.temporaryPassword || warning.seconds || pending) return;
    const now = Date.now();
    if (now >= Math.min(deadline, expires) - WARNING_MS) return tick();
    lastInput = now;
    if (now >= nextRenewal) renew();
  };

  warning.stay = () => {
    if (Date.now() >= Math.min(deadline, expires)) return logout();
    return renew();
  };
  const timer = setInterval(tick, 1000);
  window.addEventListener("focus", tick);
  tick();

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
    stopped = true;
    window.removeEventListener("focus", tick);
    stopWatch();
    clearInterval(timer);
    window.removeEventListener("storage", onStorage);
    stopTracking();
    onInput = () => {};
  };
}
