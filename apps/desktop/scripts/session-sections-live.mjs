/**
 * Live check and captures for session sections in the sidebar and Move to section.
 *
 *   pnpm build && node apps/desktop/scripts/session-sections-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, two teammates in an
 * Engineering group and four sessions of its own. It makes a section from the session title's Move to
 * section ▸ New section…, moves a second session in from the sidebar row's right-click, folds the
 * section, reloads and finds it still folded, renames it from its caption's menu and removes it, and
 * checks after each step what the server holds. Between rename and remove it files a third session in
 * a second section and shoots the sidebar (the two sections under the team group) and the submenu
 * open, in the owner's One light and Atomize dark.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { openFakeSession, setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-sections-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "session-sections", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    // The wallpaper is drawn with WebGL, and the Linux runners have no graphics card.
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : [])],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const dress = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`);
};

const click = (expr) => ev(`(() => { const el = ${expr}; if (!el) return false; el.click(); return true; })()`);
const rightClick = (expr) => ev(`(() => { const el = ${expr}; if (!el) return false; const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 })); return true; })()`);
const menuRow = (menu, text) => `[...document.querySelectorAll('[role="menu"][aria-label="${menu}"] [role^="menuitem"]')]
  .find((r) => r.querySelector('.menu-label')?.textContent === ${JSON.stringify(text)})`;
const pickIn = async (menu, text) => {
  await until(() => ev(`!!(${menuRow(menu, text)})`), 5_000, `"${text}" in the ${menu} menu`);
  await click(menuRow(menu, text));
};
const menusClosed = () => until(() => ev(`document.querySelectorAll('[role="menu"]').length === 0`), 5_000, "the menus closed");
const escape = () => ev(`(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
/** Types into whatever has the keyboard, as a person would, then presses Return. */
const typeAndReturn = async (text) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: "a", code: "KeyA", windowsVirtualKeyCode: 65, commands: ["selectAll"] });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
  await page.send("Input.insertText", { text });
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
};

const sidebarRow = (title) => `[...document.querySelectorAll('.sidebar .sb-row:not(.sb-team-group) .item-row')]
  .find((b) => b.querySelector('.item-title')?.textContent === ${JSON.stringify(title)})`;
const caption = (name) => `[...document.querySelectorAll('.sidebar .sb-session-section .sb-caption')]
  .find((b) => b.querySelector('.item-title')?.textContent === ${JSON.stringify(name)})`;
/** How a section, the plain list and a team group are headed: type, ink, height, and the gap from the words to the first row. */
const HEADINGS = `(() => {
  const head = (list, words, box, first) => {
    const el = document.querySelector('.sidebar ' + list + ' ' + words), cs = getComputedStyle(el);
    const text = document.createRange();
    text.selectNodeContents(el);
    const at = text.getBoundingClientRect();
    return [cs.fontWeight, cs.fontSize, cs.lineHeight, cs.color, el.closest(box).getBoundingClientRect().height,
      Math.round(at.left), Math.round(document.querySelector('.sidebar ' + list + ' ' + first).getBoundingClientRect().top - at.bottom)].join(" ");
  };
  return {
    section: head('.sb-session-section', '.sb-caption .item-title', '.sb-team-group', '.item-list .sb-row'),
    sessions: head('.sb-sessions:not(.sb-session-section)', '.sb-section-head .group-label', '.sb-section-head', '.item-list .sb-row'),
    group: head('.sb-team', '.sb-caption .item-title', '.sb-team-group', '.sb-team-members .sb-row'),
  };
})()`;
/** The sidebar's sections and plain list as drawn: each caption with its rows, and whether it is open. */
const drawn = () => ev(`(() => ({
  sections: [...document.querySelectorAll('.sidebar .sb-session-section')].map((s) => ({
    name: s.querySelector('.sb-caption .item-title')?.textContent,
    open: s.querySelector('.sb-caption')?.getAttribute('aria-expanded') === "true",
    rows: [...s.querySelectorAll('.sb-row:not(.sb-team-group) .item-title')].map((t) => t.textContent) })),
  plain: [...document.querySelectorAll('.sidebar .sb-sessions:not(.sb-session-section) .sb-row .item-title')].map((t) => t.textContent),
}))()`);

const shot = async (name) => {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await sleep(300);
  const clip = await ev(`(() => { const s = document.querySelector('.sidebar').getBoundingClientRect(); const m = [...document.querySelectorAll('[role="menu"]')].map((x) => x.getBoundingClientRect());
    const right = Math.max(s.right, ...m.map((r) => r.right)); return { x: 0, y: 0, width: Math.ceil(right) + 16, height: Math.min(${H}, Math.ceil(s.bottom)) }; })()`);
  await app.screenshot(path.join(OUT, `${name}.png`), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
};

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [["one-light", "light"], ["atomize-dark", "dark"]];

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const call = (m, p) => api.call(m, p);
  const space = (await call("spaces.list", {}))[0];

  // Two teammates in a group, so the pictures put a section beside the group it is drawn after.
  for (const [name, color] of [["Builder", "blue"], ["Checker", "violet"]]) {
    await call("teammates.create", { spaceId: space.id, agentKind: "fake", name, handle: name.toLowerCase(), brief: "", icon: { shape: "circle", color }, group: "Engineering" });
  }
  const first = await openFakeSession(page, call, "Release notes");
  const made = { "Release notes": first.id };
  for (const title of ["Fix the login bug", "Write the changelog", "Plan next sprint"]) {
    made[title] = (await call("sessions.create", { spaceId: space.id, agentKind: "fake", title })).session.id;
  }
  const itemOf = async (title) => (await call("items.list", { spaceId: space.id })).find((i) => i.kind === "session" && i.refId === made[title]);
  await page.send("Page.reload", {});
  await until(() => ev(`!!(${sidebarRow("Plan next sprint")}) && !document.querySelector('.onboarding')`), 30_000, "the sessions after a reload");
  await dress();
  await ev(`(() => { window.realm?.motion?.set?.("off"); return true; })()`);
  await sleep(800);
  const before = await drawn();
  row("with no sections the sidebar draws no caption and lists every session in Sessions",
    before.sections.length === 0 && before.plain.length === 4, before);

  // 1. A section made from the title menu.
  await click(sidebarRow("Release notes"));
  await until(() => ev(`!!document.querySelector('button[aria-label="Session menu for Release notes"]')`), 10_000, "the session's title");
  await click(`document.querySelector('button[aria-label="Session menu for Release notes"]')`);
  await pickIn("Actions for Release notes", "Move to section");
  await pickIn("Move to section", "New section…");
  await until(() => ev(`document.activeElement?.getAttribute('aria-label') === "New section name"`), 5_000, "the name field");
  await typeAndReturn("Reviews");
  await menusClosed();
  await until(async () => (await itemOf("Release notes"))?.section === "Reviews", 10_000, "Release notes in Reviews");
  const made1 = await drawn();
  row("New section… in the title menu makes the section and files the session there, not in the plain list",
    made1.sections.length === 1 && made1.sections[0].name === "Reviews" && made1.sections[0].rows.includes("Release notes") && !made1.plain.includes("Release notes"), made1);

  // 2. A second session moved in from its row's right-click.
  await rightClick(sidebarRow("Fix the login bug"));
  await pickIn("Actions for Fix the login bug", "Move to section");
  const offered = await ev(`[...document.querySelectorAll('[role="menu"][aria-label="Move to section"] [role^="menuitem"]')].map((r) => r.textContent)`);
  await pickIn("Move to section", "Reviews");
  await menusClosed();
  await until(async () => (await itemOf("Fix the login bug"))?.section === "Reviews", 10_000, "Fix the login bug in Reviews");
  const moved = await drawn();
  row("the row's Move to section offers the space's section and New section…, and moves the session in",
    JSON.stringify(offered) === JSON.stringify(["Reviews", "New section…"]) && moved.sections[0].rows.length === 2, { offered, moved });

  // 3. Folded, then still folded after a reload.
  await click(caption("Reviews"));
  await until(async () => !(await drawn()).sections[0].open, 5_000, "Reviews folded");
  const foldedNow = await drawn();
  await page.send("Page.reload", {});
  await until(() => ev(`!!(${caption("Reviews")})`), 30_000, "the section after a reload");
  await dress();
  await sleep(800);
  const afterReload = await drawn();
  const kept = await call("settings.get", { key: "ui.sidebarSectionsFolded" }).then((r) => r?.value, (e) => String(e));
  row("a folded section hides its sessions and is still folded after a reload",
    !foldedNow.sections[0].open && foldedNow.sections[0].rows.length === 0 && !afterReload.sections[0].open
      && Array.isArray(kept) && kept.includes(`${space.id}/Reviews`), { foldedNow, afterReload, kept });
  await click(caption("Reviews"));
  await until(async () => (await drawn()).sections[0].open, 5_000, "Reviews open");

  // 4. Renamed from its caption's menu, across the space.
  await rightClick(caption("Reviews"));
  await pickIn("Reviews", "Rename section…");
  await until(() => ev(`document.activeElement?.getAttribute('aria-label') === "Rename the section Reviews"`), 5_000, "the rename field");
  await typeAndReturn("Shipping");
  await until(async () => (await itemOf("Fix the login bug"))?.section === "Shipping" && (await itemOf("Release notes"))?.section === "Shipping", 10_000, "both in Shipping");
  await until(async () => (await drawn()).sections[0]?.name === "Shipping", 5_000, "Shipping in the sidebar");
  const renamed = await drawn();
  row("Rename section… renames it for every session in it", renamed.sections.length === 1 && renamed.sections[0].name === "Shipping" && renamed.sections[0].rows.length === 2, renamed);

  // Pictures: two sections under the team group, and the submenu open from the title.
  await call("items.setSection", { id: (await itemOf("Write the changelog")).id, section: "Waiting" });
  await until(async () => (await drawn()).sections.length === 2, 10_000, "two sections");
  for (const [look, mode] of LOOKS) {
    for (const [key, value] of Object.entries({ ...HIS, "ui.theme": mode })) await call("settings.set", { key, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${look} mode`);
    await sleep(800);
    await shot(`sections-sidebar-${look}`);
    const heads = await ev(HEADINGS);
    row(`${look}: a section's caption is drawn as the Sessions heading is, and a team group's is not`,
      heads.section === heads.sessions && heads.group !== heads.sessions, heads);
    await click(`document.querySelector('button[aria-label="Session menu for Release notes"]')`);
    await pickIn("Actions for Release notes", "Move to section");
    await until(() => ev(`!!document.querySelector('[role="menu"][aria-label="Move to section"]')`), 5_000, "the submenu");
    await ev(`(() => { const r = ${menuRow("Move to section", "Shipping")}; r?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true })); r?.focus(); return true; })()`);
    await sleep(300);
    await shot(`sections-submenu-${look}`);
    await pickIn("Move to section", "New section…");
    await until(() => ev(`document.activeElement?.getAttribute('aria-label') === "New section name"`), 5_000, "the name field");
    await page.send("Input.insertText", { text: "Later" });
    await sleep(200);
    await shot(`sections-new-field-${look}`);
    await escape();
    const back = await ev(`!!(${menuRow("Move to section", "New section…")})`);
    row(`${look}: Escape in the name field gives the New section… row back and keeps the menu`, back, { back });
    await escape();
    await escape();
    await menusClosed();
  }

  // 5. Removed: its sessions back in the plain list, none deleted.
  await rightClick(caption("Shipping"));
  await pickIn("Shipping", "Remove section");
  await until(async () => (await drawn()).sections.length === 1, 10_000, "Shipping gone");
  const removed = await drawn();
  const still = await call("sessions.list", { spaceId: space.id });
  row("Remove section sends its sessions back to the plain list and deletes none",
    removed.sections.map((s) => s.name).join() === "Waiting" && removed.plain.includes("Release notes") && removed.plain.includes("Fix the login bug")
      && Object.values(made).every((id) => still.some((s) => s.id === id)), { removed, sessions: still.length });
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
}
