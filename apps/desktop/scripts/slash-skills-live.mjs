/**
 * Live check: typing `/` in the prompter lists the skills this space can see, under the commands (#1123).
 *
 *   pnpm build && node apps/desktop/scripts/slash-skills-live.mjs
 *
 * Boots the built app quietly on a scratch REALM_HOME and a scratch HOME, so `~/.claude/skills` and
 * `~/.codex/skills` are fixtures and never the owner's, with Realm's bundled skills switched off and
 * the scripted agent standing in for Claude (a session Realm hands skills to, and nothing reaches a
 * real engine). Every skill is made up. It checks, in the real window:
 *
 *   1. A bare `/` shows the commands, then the skills on in this space, then the rest by source.
 *   2. Typing narrows the skills by name, by description, and by a name with letters skipped.
 *   3. Enter on a skill that is off puts `@<id> ` in the draft and turns it on for the space, as the
 *      server reports it; the draft's token is drawn as a skill chip.
 *   4. The arrows reach a skill past the commands, and Escape closes the list.
 *
 *   5. A word that matches a skill only by its description opens the list unlit, so Enter sends it.
 *
 * Pictures of the list in light and dark go to LIVE_OUT (default: the system temp dir).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-slash-skills-live");
fs.mkdirSync(OUT, { recursive: true });
const log = (name, value) => fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(value, null, 2));
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};
const skill = (dir, id, description) => {
  fs.mkdirSync(path.join(dir, id), { recursive: true });
  fs.writeFileSync(path.join(dir, id, "SKILL.md"), `---\nname: ${id}\ndescription: ${description}\n---\n\n# ${id}\n\nA made-up skill for the live check.\n`);
};

/** The renderer's store, found through React's fiber, as the other live checks reach it. */
const HELPERS = `globalThis.__live = {
  store() {
    if (globalThis.__liveStore) return globalThis.__liveStore;
    const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function') { const st = v.getState(); if (st && 'activeProfileId' in st && 'view' in st) { globalThis.__liveStore = v; return v; } } }
    return null;
  },
  st() { return __live.store().getState(); },
  /** The prompter on screen: a hidden pane keeps its own mounted. */
  input() { return [...document.querySelectorAll('.composer-input')].find((e) => e.getClientRects().length > 0) ?? null; },
}; true`;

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

// The agents' own folders, in a HOME nobody uses: these skills are off in every space until picked.
const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-slash-skills-home-"));
skill(path.join(userHome, ".claude", "skills"), "harbor-plans", "Turn a rough idea into a dated plan with owners");
skill(path.join(userHome, ".claude", "skills"), "quill-summaries", "Summarise a long thread into five plain lines");
skill(path.join(userHome, ".claude", "skills"), "flick-review", "Review a pull request for risky changes");
skill(path.join(userHome, ".codex", "skills"), "lantern-audit", "Check a page for contrast and focus problems");
const noBundled = path.join(userHome, "no-bundled-skills");

const app = await launchLiveApp({
  name: "slash-skills",
  env: {
    HOME: userHome, CODEX_HOME: path.join(userHome, ".codex"), CLAUDE_CONFIG_DIR: path.join(userHome, ".claude"),
    // Only the made-up skills: Realm's own starter skills are not copied into the scratch library.
    REALM_BUNDLED_SKILLS: noBundled,
    REALM_FAKE_STANDS_IN: "claude",
  },
});
let page = app.page;
try {
  await until(() => page.eval(`!!document.querySelector('.onboarding') || !!document.querySelector('.composer')`), 90_000, "onboarding or a composer");
  await page.eval(HELPERS);
  if (await page.eval(`!!document.querySelector('.onboarding')`)) {
    await page.eval(`(async () => { await __live.st().completeOnboarding({ name: "Atlas", agentKind: "claude", folder: null, icon: "folder", color: "#4f8cf5" }); return true; })()`);
  }
  await until(() => page.eval(`!!document.querySelector('.composer')`), 60_000, "a composer");
  await page.eval(HELPERS);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  // Realm's own library (on in every space by default) and a project skill in the space's folder.
  skill(path.join(app.home, "skills"), "ledger-tidy", "Reconcile a messy expenses sheet");
  skill(path.join(app.home, "skills"), "kite-diagrams", "Draw a system as a simple box diagram");
  skill(path.join(space.folderPath, ".claude", "skills"), "orbit-checklist", "Walk a release through its launch checklist");
  const listed = await api.call("skills.list", { spaceId: space.id });
  log("skills-list", listed.skills.map((s) => ({ id: s.id, enabled: s.enabled, origin: s.origin.kind })));
  check("the scan sees only the made-up skills", listed.skills.length === 7, listed.skills.map((s) => s.id));

  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", title: "Skills" });
  await page.eval(`(async () => { const s = __live.st(); await s.refreshItems(${JSON.stringify(space.id)}); await s.refreshSessions(${JSON.stringify(space.id)}); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  await until(() => page.eval(`!!__live.input() && __live.st().sessions[${JSON.stringify(made.session.id)}] !== undefined`), 20_000, "the session's prompter");
  await sleep(800);

  const type = (value) => page.eval(`(() => {
    const el = __live.input();
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.setSelectionRange(${value.length}, ${value.length});
    el.dispatchEvent(new Event("select", { bubbles: true }));
    return true; })()`);
  const key = async (k, code = k, vk = 0) => {
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  };
  const list = () => page.eval(`(() => {
    const el = document.querySelector('#slash-list');
    if (!el) return null;
    return {
      label: el.getAttribute("aria-label"),
      heads: [...el.querySelectorAll('.mention-head')].map((h) => h.textContent),
      commands: [...el.querySelectorAll('.slash-row:not(.slash-skill-row) .mention-row-id')].map((n) => n.textContent),
      skills: [...el.querySelectorAll('.slash-skill-row')].map((r) => ({ id: r.querySelector('.mention-row-id').dataset.id, shown: r.querySelector('.mention-row-id').textContent, off: r.hasAttribute('data-off'), name: r.getAttribute('aria-label') })),
      active: __live.input().getAttribute('aria-activedescendant'),
    }; })()`);
  const shot = async (file) => {
    const box = await page.eval(`(() => { const r = document.querySelector('#slash-list')?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; })()`);
    if (!box) return;
    const clip = { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: box.width + 48, height: box.height + 120, scale: 1 };
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  };

  // ── 1. A bare `/` ─────────────────────────────────────────────────────────────────────────
  await type("/");
  const bare = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "the / list with skills");
  log("bare", bare);
  check("the list is named for both kinds", bare.label === "Commands and skills", bare.label);
  check("commands lead, then the skills on here, then the rest by source",
    bare.heads.join("|") === "Commands|On in this space|Claude skills|Codex skills|Project skills", bare.heads);
  check("the built-in commands are still there", bare.commands.includes("/export") && bare.commands.includes("/plan"), bare.commands);
  check("skills on in this space come first", bare.skills.slice(0, 2).map((s) => s.id).join(",") === "kite-diagrams,ledger-tidy" && !bare.skills[0].off, bare.skills.slice(0, 2));
  check("skills off in this space are listed, and say so", bare.skills.filter((s) => s.off).length === 5
    && bare.skills.filter((s) => s.off).every((s) => /off in this space/.test(s.name)), bare.skills.filter((s) => s.off).map((s) => s.id));
  for (const mode of ["dark", "light"]) {
    await page.eval(`(() => { document.documentElement.dataset.mode = ${JSON.stringify(mode)}; return true; })()`);
    await sleep(300);
    await shot(`${mode}-bare.png`);
  }
  // The skills sit past the commands: scroll the list to them for the second pair of pictures.
  await page.eval(`(() => { document.querySelector('#slash-list .slash-skill-group')?.scrollIntoView({ block: "start" }); return true; })()`);
  for (const mode of ["dark", "light"]) {
    await page.eval(`(() => { document.documentElement.dataset.mode = ${JSON.stringify(mode)}; return true; })()`);
    await sleep(300);
    await shot(`${mode}-skills.png`);
  }

  // ── 2. Filtering ──────────────────────────────────────────────────────────────────────────
  await type("/harb");
  const byName = await until(async () => { const l = await list(); return l?.skills.length === 1 ? l : null; }, 10_000, "/harb");
  check("/harb narrows to harbor-plans", byName.skills[0].id === "claude.harbor-plans" && byName.commands.length === 0, byName);
  check("the row shows the name without its source's prefix", byName.skills[0].shown === "harbor-plans", byName.skills[0]);
  await type("/contrast");
  const byDesc = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "/contrast");
  check("/contrast finds a skill by its description", byDesc.skills.map((s) => s.id).join(",") === "codex.lantern-audit", byDesc.skills);
  // A match on the description alone lights nothing, so Enter still means send: `/contrast` here, or a
  // command the agent itself takes, is never swapped for a skill nobody chose.
  check("a description-only match opens unlit", byDesc.active === null, byDesc.active);
  await key("Enter", "Enter", 13);
  const sent = await until(async () => (await page.eval(`__live.input().value`)) === "" ? true : null, 5_000, "the draft sent").catch(() => false);
  const still = (await api.call("skills.list", { spaceId: space.id })).skills.find((s) => s.id === "codex.lantern-audit");
  check("Enter on the unlit list sends the text and turns nothing on", sent && still?.enabled === false, { sent, enabled: still?.enabled });
  await type("/qlsm");
  const fuzzy = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "/qlsm");
  check("/qlsm finds quill-summaries with letters skipped", fuzzy.skills[0]?.id === "claude.quill-summaries", fuzzy.skills);
  await type("/pl");
  await until(async () => (await list())?.skills.length, 10_000, "/pl");
  for (const mode of ["dark", "light"]) {
    await page.eval(`(() => { document.documentElement.dataset.mode = ${JSON.stringify(mode)}; return true; })()`);
    await sleep(300);
    await shot(`${mode}-typed.png`);
  }

  // ── 3. Enter on a skill that is off ───────────────────────────────────────────────────────
  await type("/harb");
  await until(async () => (await list())?.active === "slash-skill-claude.harbor-plans", 10_000, "the highlight on harbor-plans");
  await key("Enter", "Enter", 13);
  const draft = await until(async () => { const v = await page.eval(`__live.input().value`); return v.startsWith("@") ? v : null; }, 5_000, "the draft after Enter");
  check("Enter puts the skill in the draft as an @ mention", draft === "@claude.harbor-plans ", draft);
  check("the list closes after the pick", (await list()) === null);
  const on = await until(async () => (await api.call("skills.list", { spaceId: space.id })).skills.find((s) => s.id === "claude.harbor-plans" && s.enabled), 10_000, "harbor-plans enabled").catch(() => null);
  check("picking it turned it on for the space", !!on);
  const chip = await until(() => page.eval(`[...document.querySelectorAll('.ch-mention')].map((n) => n.textContent).join("|") || null`), 10_000, "the skill chip").catch(() => null);
  check("the draft draws it as a skill chip", chip?.includes("claude.harbor-plans"), chip);

  // ── 4. Arrows past the commands, and Escape ───────────────────────────────────────────────
  await type("/");
  const before = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "the / list again");
  for (let i = 0; i < before.commands.length; i++) await key("ArrowDown", "ArrowDown", 40);
  const arrowed = await list();
  check("the arrows walk from the commands into the skills", arrowed.active === `slash-skill-${arrowed.skills[0].id}`, arrowed.active);
  await key("Escape", "Escape", 27);
  await sleep(200);
  check("Escape closes the list and leaves the draft", (await list()) === null && (await page.eval(`__live.input().value`)) === "/");
  await type("");
  api.close();
} finally {
  await app.stop();
  fs.rmSync(userHome, { recursive: true, force: true });
}
