/**
 * Live check for the skills Realm ships and the starter set each kind of space turns on
 * (run with: pnpm build && node apps/desktop/scripts/skills-starter-live.mjs [outDir])
 *
 * Boots the built app on a scratch home, so the bundled skills are installed by a real first boot.
 * A space made with no repo, so only the every-space starters are on there. A second space
 * gets a project whose checkout is a git repo with a Swift package, which makes it a code and an
 * Apple space. Each space's Skills tab is captured in light and dark.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const out = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-skills-starter-shots-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const check = (label, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failed = true;
};

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout: ${tag}`);
    await sleep(150);
  }
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const app = await launchLiveApp({
  name: "skills-starter",
  env: { REALM_PORT: process.env.REALM_PORT ?? "8788", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9223" },
});
const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "realm-skills-starter-app-"));
try {
  const { page } = app;
  // Spaces are made over RPC rather than through the setup wizard: the wizard is not what is checked,
  // and the app leaves it once a space exists.
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const shipped = fs.readdirSync(path.join(app.home, "skills")).sort();
  check("first boot copies the eight new skills into the library",
    ["app-growth", "app-store-review", "deslop", "heavy-work", "mac-app-design", "mac-upkeep", "ship-feature", "swiftui"].every((id) => shipped.includes(id)), shipped);

  const profile = (await api.call("profiles.list", {}))[0] ?? await api.call("profiles.create", { name: "Me" });
  const notes = await api.call("spaces.create", { profileId: profile.id, name: "Notes" });
  await api.call("settings.set", { key: "ui.onboardingPending", value: false });
  fs.mkdirSync(path.join(checkout, ".git"));
  fs.writeFileSync(path.join(checkout, "Package.swift"), "// swift-tools-version:5.9\n");
  const appSpace = await api.call("spaces.create", { profileId: profile.id, name: "Phone app", icon: "rocket" });
  await api.call("projects.create", { spaceId: appSpace.id, name: "phone-app", rootPath: checkout });

  const on = async (spaceId) => (await api.call("skills.list", { spaceId })).skills.filter((s) => s.enabled).map((s) => s.id).sort();
  const notesOn = await on(notes.id);
  check("a space with no repo starts with browsing and mac only", JSON.stringify(notesOn) === JSON.stringify(["browsing", "mac"]), notesOn);
  const appOn = await on(appSpace.id);
  const appWant = ["app-growth", "app-store-review", "browsing", "deslop", "heavy-work", "ios-simulator", "mac", "ship-feature", "swiftui"];
  check("a space whose project is a git checkout with a Swift package gets the code and Apple starters", JSON.stringify(appOn) === JSON.stringify(appWant), appOn);

  await api.call("skills.setEnabled", { spaceId: notes.id, id: "deslop", enabled: true });
  check("switching a starter on by hand sticks in a space of no kind", (await on(notes.id)).includes("deslop"), await on(notes.id));
  await api.call("skills.setEnabled", { spaceId: notes.id, id: "deslop", enabled: false });

  for (const space of [notes, appSpace]) {
    await until(() => page.eval(`(() => {
      const b = [...document.querySelectorAll('.app-rail .rail-space')].find((x) => (x.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(space.name)}));
      b?.click(); return !!b; })()`), 15000, `rail tile for ${space.name}`);
    await sleep(500);
    // The space page's Skills tab is the per-space list; the palette's "Open space" reaches it.
    await page.eval(`(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
      for (let i = 0; i < 40 && !document.querySelector(".palette input"); i++) await new Promise((r) => setTimeout(r, 25));
      const input = document.querySelector(".palette input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "open space");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < 40; i++) {
        const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((b) => /open space/i.test(b.textContent));
        if (hit) { hit.click(); return true; }
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error("no Open space action");
    })()`);
    await until(() => page.eval(`!!document.querySelector('.page-rail-tab')`), 15000, "space page");
    await page.eval(`[...document.querySelectorAll('.page-rail-tab')].find((x) => x.textContent.trim() === 'Skills').querySelector('input').click()`);
    await until(() => page.eval(`!!document.querySelector('.skills-filter-row')`), 15000, "skills tab");
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await sleep(900);
      const file = path.join(out, `${space.name.toLowerCase().replace(/\s+/g, "-")}-${mode}.png`);
      await app.screenshot(file);
      console.log(`shot ${file}`);
    }
  }
  api.close();
} catch (e) {
  console.log(`FAIL harness ${e.message}`);
  await app.screenshot(path.join(out, "failure.png")).catch(() => {});
  failed = true;
} finally {
  await app.stop();
  fs.rmSync(checkout, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
