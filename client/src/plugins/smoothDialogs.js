// Animates every dialog's height when its content changes size (tab switches,
// v-if swaps, alerts appearing), instead of the dialog jumping. Works for all
// v-dialogs without per-component changes.
//
// The dialog box (.v-overlay__content) is animated from its old height to the
// new one; the content inside is observed. Changes made while an animation runs
// are picked up when it ends. Vuetify's own height transitions (v-window tabs,
// steppers, expand transitions) are left to Vuetify.

const DURATION_MS = 220;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
// The dialog's own open/close transition, and Vuetify transitions that already animate height.
const BOX_TRANSITION = '[class*="-transition-enter-active"], [class*="-transition-leave-active"]';
const HEIGHT_TRANSITION = '.expand-transition-enter-active, .expand-transition-leave-active, .v-window__container[style*="height"]';

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function track(box) {
  if (box.__smoothHeight || !box.firstElementChild) return;
  const state = { height: 0, animation: null };
  box.__smoothHeight = state;

  const observer = new ResizeObserver(() => {
    if (state.animation || !box.isConnected) return;
    const to = box.getBoundingClientRect().height;
    const from = state.height;
    state.height = to;
    // First measurement (dialog opening), closing, or tiny change: no animation.
    if (!from || !to || Math.abs(from - to) < 2 || reducedMotion() || !box.animate) return;
    // Opening/closing transition on the box itself, or a Vuetify height transition inside.
    if (box.matches(BOX_TRANSITION) || box.querySelector(HEIGHT_TRANSITION)) return;

    box.style.overflow = "hidden";
    const animation = box.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: DURATION_MS, easing: EASING });
    state.animation = animation;
    animation.onfinish = animation.oncancel = () => {
      state.animation = null;
      box.style.overflow = "";
      // Catch up with anything that changed during the animation.
      const now = box.getBoundingClientRect().height;
      if (Math.abs(now - state.height) >= 2) {
        observer.disconnect();
        observer.observe(box.firstElementChild);
      }
    };
  });
  observer.observe(box.firstElementChild);
}

function scan(root) {
  if (!(root instanceof Element)) return;
  if (root.matches(".v-dialog > .v-overlay__content")) track(root);
  root.querySelectorAll?.(".v-dialog > .v-overlay__content").forEach(track);
}

export default {
  install() {
    if (typeof window === "undefined" || !window.ResizeObserver || !window.MutationObserver) return;
    const start = () => {
      scan(document.body);
      new MutationObserver((mutations) => {
        for (const mutation of mutations) mutation.addedNodes.forEach(scan);
      }).observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) start();
    else window.addEventListener("DOMContentLoaded", start, { once: true });
  },
};
