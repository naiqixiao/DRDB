import { before, after, test } from "node:test";
import assert from "node:assert/strict";

// Node has no DOM; plainText only needs tag stripping for the composer tests.
globalThis.DOMParser = class {
  parseFromString(html) { return { body: { textContent: String(html || "").replace(/<[^>]*>/g, "") } }; }
};
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import vue from "@vitejs/plugin-vue";

// Exercise the composer's own methods without mounting the rich text editor or making HTTP requests.
let server, component, email;
before(async () => {
  const src = fileURLToPath(new URL("./src", import.meta.url));
  server = await createServer({
    configFile: false, root: fileURLToPath(new URL(".", import.meta.url)),
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: { alias: { "@": src } },
    plugins: [{
      name: "composer-test-dependencies", enforce: "pre",
      load(id) {
        if (id.startsWith(src + "/services/")) return "export default {}";
        if (id.startsWith(src + "/stores/")) return "export const useMainStore = () => ({})";
        if (id.endsWith(".vue") && !id.endsWith("/emailComponent.vue")) return "<template><div /></template>";
      },
    }, vue()],
  });
  component = (await server.ssrLoadModule("/src/components/emailComponent.vue")).default;
  email = (await server.ssrLoadModule("/src/services/email.js")).default;
});
after(async () => { await server?.close(); });


test("only final reviewed text counts after polishing and editing", () => {
  const vm = { ...component.methods, personalOpening: "<p>Welcome back!</p>",
    emailBody: "<p>Welcome back!</p>", polishDraft: { polishedBody: "new" },
    sanitizedPolishedBody: "<p>Welcome <b>back!</b></p>" };
  vm.acceptPolish();
  assert.equal(vm.hasPersonalOpening(), true);
  vm.emailBody = "<p>Good to see you!</p>";
  assert.equal(vm.hasPersonalOpening(), false);
  vm.emailBody = vm.personalOpening;
  vm.polishDraft = { polishedBody: "removed" };
  vm.sanitizedPolishedBody = "<p>Hello</p>";
  vm.acceptPolish();
  assert.equal(vm.hasPersonalOpening(), false);
});

test("conflict cancellation stops delivery and consent retries the same operation once", async () => {
  const vm = { ...component.methods, conversation: { token: "t" },
    outgoingEmail: () => ({ personalOpening: true, operationId: "original" }) };
  const calls = [];
  email.send = async draft => {
    calls.push(draft);
    if (!draft.confirmOpeningConflict) throw { response: { data: { code: "OPENING_CONFLICT" } } };
  };
  globalThis.window = { confirm: () => false };
  assert.equal(await vm.sendEmail(), false);
  assert.equal(calls.length, 1);
  window.confirm = () => true;
  assert.equal(await vm.sendEmail(), true);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], { ...calls[1], confirmOpeningConflict: true });
});
