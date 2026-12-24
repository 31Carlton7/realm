/**
 * Live check: typing `/` in the prompter opens Claude Desktop's menu — a few skills, the session's
 * settings, All commands — and typing narrows skills and commands together (#1123).
 *
 *   pnpm build && node apps/desktop/scripts/slash-skills-live.mjs
 *
 * Boots the built app quietly on a scratch REALM_HOME and a scratch HOME, so `~/.claude/skills` and
 * `~/.codex/skills` are fixtures and never the owner's, with Realm's bundled skills switched off and
 * the scripted agent standing in for Claude (a session Realm hands skills to, and nothing reaches a
 * real engine). First run goes through the ordinary setup sheet (`setupLiveSpace`). Every skill is
 * made up. It checks, in the real window:
 *
 *   1. A bare `/` is the menu: the skills on in the space, All skills, Model, Permission mode and
 *      Workspace with their values, then All commands; a skill row says what it does on its second
 *      line, under its name, with no tooltip over the rows below.
 *   2. → opens All skills (every skill, on or off), Escape steps back to the menu; All commands lists
 *      the commands.
 *   3. Model opens the model picker on its chip; Permission mode opens its rungs, and a pick there
 *      sets the chip.
 *   4. Typing narrows skills by name, by description and with letters skipped; a description-only
 *      match opens unlit, so Enter sends. A skill row looks the same there as in the bare menu.
 *   5. Enter on a skill that is off puts `@<id> ` in the draft and turns it on for the space; once a
 *      message naming it is sent, a bare `/` leads with it.
 *   6. A `/` at the start of any word: two skills picked in a row and a third mid-sentence, then
 *      sent, and every one of them reaches the agent (the scripted agent's echo names the skills it
 *      was handed). Mid-sentence the list offers only skills. `apple/banana` opens nothing.
 *   7. A command typed in full still takes Enter.
 *
 * Pictures in dark and light (bare, All skills, Model picker, typed, mid-sentence) and the run's JSON go to LIVE_OUT
 * (default: the system temp dir).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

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
  if (await page.eval(`!!document.querySelector('.onboarding')`)) await setupLiveSpace(page, "Atlas");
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
    const text = (r) => r.querySelector('.mention-row-id, .slash-row-label')?.textContent ?? null;
    return {
      label: el.getAttribute("aria-label"),
      view: el.dataset.view,
      heads: [...el.querySelectorAll('.mention-head')].map((h) => h.textContent),
      rows: [...el.querySelectorAll('[role=option]')].map((r) => ({ dom: r.id, text: text(r), value: r.querySelector('.slash-row-value')?.textContent ?? null, title: r.getAttribute('title') })),
      commands: [...el.querySelectorAll('.slash-row:not(.slash-skill-row) .mention-row-id')].map((n) => n.textContent),
      skills: [...el.querySelectorAll('.slash-skill-row')].map((r) => {
        const n = r.querySelector('.mention-row-id'), d = r.querySelector('.mention-row-desc');
        const box = (e) => { const b = e?.getBoundingClientRect(); return b ? { top: b.top, bottom: b.bottom, left: b.left } : null; };
        return { id: n.dataset.id, shown: n.textContent, off: r.hasAttribute('data-off'), name: r.getAttribute('aria-label'), title: r.getAttribute('title'),
          desc: d?.textContent ?? null, nameBox: box(n), descBox: box(d), row: box(r),
          look: (({ fontFamily, fontSize, fontWeight }) => ({ fontFamily, fontSize, fontWeight }))(getComputedStyle(n)), descInk: d ? getComputedStyle(d).color : null };
      }),
      active: __live.input().getAttribute('aria-activedescendant'),
    }; })()`);
  const rectOf = (sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; })()`);
  /** The surface, the prompter it rises from and any tooltip beside it, with a margin, at the device's scale. */
  const shot = async (file, sel = "#slash-list") => {
    const boxes = await page.eval(`(() => {
      const r = (el) => { const b = el?.getBoundingClientRect(); return b && b.width > 0 ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null; };
      return [r(document.querySelector(${JSON.stringify(sel)})), r(__live.input()?.closest('.composer')), r(document.querySelector('.tooltip'))]; })()`);
    if (!boxes[0]) { check(`a picture of ${sel} for ${file}`, false); return; }
    const all = boxes.filter(Boolean);
    const left = Math.max(0, Math.min(...all.map((b) => b.l)) - 24), top = Math.max(0, Math.min(...all.map((b) => b.t)) - 24);
    const clip = { x: left, y: top, width: Math.max(...all.map((b) => b.r)) + 24 - left, height: Math.max(...all.map((b) => b.b)) + 24 - top, scale: 1 };
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  };
  const both = async (name, sel) => {
    for (const mode of ["dark", "light"]) {
      await page.eval(`(() => { document.documentElement.dataset.mode = ${JSON.stringify(mode)}; return true; })()`);
      await sleep(300);
      await shot(`${mode}-${name}.png`, sel);
    }
    await page.eval(`(() => { document.documentElement.dataset.mode = "dark"; return true; })()`);
  };
  const click = (dom) => page.eval(`(() => { const el = document.getElementById(${JSON.stringify(dom)}); if (!el) return false; el.click(); return true; })()`);

  // ── 1. A bare `/` is the menu ─────────────────────────────────────────────────────────────
  await type("/");
  const bare = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "the / menu");
  log("bare", bare);
  check("the menu is named for its three parts", bare.label === "Skills, settings and commands", bare.label);
  check("the menu leads with the skills on in the space, then All skills", bare.rows.slice(0, 3).map((r) => r.text).join(",") === "kite-diagrams,ledger-tidy,All skills", bare.rows.slice(0, 3));
  const settings = bare.rows.filter((r) => r.dom.startsWith("slash-control-"));
  check("the settings say their values", settings.map((r) => r.text).slice(0, 2).join(",") === "Model,Permission mode"
    && settings.every((r) => r.dom === "slash-control-compact" || !!r.value), settings);
  check("the menu ends with All commands", bare.rows.at(-1)?.dom === "slash-view-commands", bare.rows.at(-1));
  check("a bare / lights the first skill", bare.active === bare.rows[0].dom, bare.active);
  const s0 = bare.skills[0];
  check("a skill row says what it does on its second line", s0.desc === "Draw a system as a simple box diagram" && s0.title === null, { desc: s0.desc, title: s0.title });
  check("…under its name, inside its own row", s0.descBox.top >= s0.nameBox.bottom - 1 && s0.descBox.left === s0.nameBox.left && s0.descBox.bottom <= s0.row.bottom, s0);
  const ink2 = await page.eval(`(() => { const p = document.createElement('span'); p.style.color = 'var(--ink-2)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);
  check("…in the secondary ink", s0.descInk === ink2, { desc: s0.descInk, ink2 });
  // Under the pointer nothing floats over the rows below: no tooltip at all.
  const r0 = await rectOf(`#${bare.rows[0].dom.replace(/\./g, "\\.")}`);
  for (const dx of [10, 30]) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r0.x + dx, y: r0.y + r0.height / 2 });
  await sleep(500);
  const tip = await page.eval(`document.querySelector('.tooltip')?.textContent ?? null`);
  check("hovering a skill shows no tooltip over the rows below", !tip, tip);
  await both("bare");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  // Typed afresh, so the keyboard starts from the lit first row rather than where the pointer was.
  await type("");
  await type("/");
  await until(async () => (await list())?.active === bare.rows[0].dom, 5_000, "the menu again");

  // ── 2. All skills, Escape back, All commands ──────────────────────────────────────────────
  await key("ArrowDown", "ArrowDown", 40);
  await key("ArrowDown", "ArrowDown", 40);
  check("the arrows reach All skills", (await list()).active === "slash-view-skills", (await list()).active);
  await key("ArrowRight", "ArrowRight", 39);
  const all = await until(async () => { const l = await list(); return l?.view === "skills" ? l : null; }, 5_000, "All skills");
  log("all-skills", all);
  check("All skills lists every skill, on or off", all.skills.length === 7 && all.skills.filter((s) => s.off).length === 5, all.skills.map((s) => s.id));
  check("All skills keeps the source heads", all.heads.join("|") === "On in this space|Claude skills|Codex skills|Project skills", all.heads);
  await both("all-skills");
  await key("Escape", "Escape", 27);
  check("Escape steps back to the menu", (await until(async () => (await list())?.view === "root", 5_000, "back to the menu").catch(() => false)) === true);
  await click("slash-view-commands");
  const cmds = await until(async () => { const l = await list(); return l?.view === "commands" ? l : null; }, 5_000, "All commands");
  check("All commands lists the commands", cmds.commands.includes("/export") && cmds.commands.includes("/plan"), cmds.commands);
  await key("ArrowLeft", "ArrowLeft", 37);
  check("← steps back to the menu", (await until(async () => (await list())?.view === "root", 5_000, "back again").catch(() => false)) === true);

  // ── 3. The settings ───────────────────────────────────────────────────────────────────────
  await click("slash-control-model");
  const picker = await until(() => page.eval(`!!document.querySelector('.model-picker')`), 5_000, "the model picker").catch(() => false);
  // The picker opened on THIS prompter's chip, not a hidden pane's.
  const own = await page.eval(`__live.input().closest('.composer')?.querySelector('[aria-label="Model"]')?.getAttribute('aria-expanded') === 'true'`);
  check("Model opens the model picker on its chip, and the / goes", picker && own && (await list()) === null && (await page.eval(`__live.input().value`)) === "", { picker });
  await both("model", ".model-picker");
  await key("Escape", "Escape", 27);
  await until(() => page.eval(`!document.querySelector('.model-picker')`), 5_000, "the model picker closed");
  await type("/");
  await until(async () => (await list())?.view === "root", 5_000, "the menu");
  await click("slash-control-permission");
  const rungs = await until(async () => { const l = await list(); return l?.view === "control:permission" ? l : null; }, 5_000, "the permission rungs");
  check("Permission mode opens its rungs with the one in force lit", rungs.rows.map((r) => r.text).join(",") === "Permission mode,Ask each time,Accept edits,Full access"
    && rungs.active === "slash-option-default", rungs);
  await both("permission");
  await click("slash-option-acceptEdits");
  const chipTitle = () => page.eval(`__live.input().closest('.composer')?.querySelector('button.ghost-chip[aria-label="Permission mode"]')?.getAttribute('title') ?? null`);
  const chip = await until(async () => ((await chipTitle()) ?? "").includes("Accept edits") || null, 5_000, "the chip").catch(() => null);
  check("a rung picked there sets the permission chip", chip === true,
    { title: await chipTitle(), mode: await page.eval(`__live.st().sessions[${JSON.stringify(made.session.id)}]?.permissionMode ?? null`), draft: await page.eval(`__live.input().value`) });

  // ── 4. Typing ─────────────────────────────────────────────────────────────────────────────
  await type("/harb");
  const byName = await until(async () => { const l = await list(); return l?.skills.length === 1 ? l : null; }, 10_000, "/harb");
  check("/harb narrows to harbor-plans", byName.skills[0].id === "claude.harbor-plans" && byName.commands.length === 0, byName);
  check("the row shows the name without its source's prefix", byName.skills[0].shown === "harbor-plans", byName.skills[0]);
  // One look: a skill's name is set the same in a typed list as in the bare menu, its line under it.
  check("a typed list draws a skill row as the bare menu does", JSON.stringify(byName.skills[0].look) === JSON.stringify(s0.look)
    && byName.skills[0].descBox.top >= byName.skills[0].nameBox.bottom - 1, { typed: byName.skills[0].look, bare: s0.look });
  await type("/contrast");
  const byDesc = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "/contrast");
  check("/contrast finds a skill by its description", byDesc.skills.map((s) => s.id).join(",") === "codex.lantern-audit", byDesc.skills);
  check("a description-only match opens unlit", byDesc.active === null, byDesc.active);
  await type("/qlsm");
  const fuzzy = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "/qlsm");
  check("/qlsm finds quill-summaries with letters skipped", fuzzy.skills[0]?.id === "claude.quill-summaries", fuzzy.skills);
  await type("/pl");
  const typed = await until(async () => { const l = await list(); return l?.skills.length && l.commands.length ? l : null; }, 10_000, "/pl");
  log("typed", typed);
  check("typing lists skills and commands together", typed.label.startsWith("Skills and commands") && typed.commands.includes("/plan"), typed);
  await both("typed");

  // ── 5. An off skill picked, sent, and leading the next menu ───────────────────────────────
  await type("/harb");
  await until(async () => (await list())?.active === "slash-skill-claude.harbor-plans", 10_000, "the highlight on harbor-plans");
  await key("Enter", "Enter", 13);
  const draft = await until(async () => { const v = await page.eval(`__live.input().value`); return v.startsWith("@") ? v : null; }, 5_000, "the draft after Enter");
  check("Enter puts the skill in the draft as an @ mention", draft === "@claude.harbor-plans ", draft);
  const on = await until(async () => (await api.call("skills.list", { spaceId: space.id })).skills.find((s) => s.id === "claude.harbor-plans" && s.enabled), 10_000, "harbor-plans enabled").catch(() => null);
  check("picking it turned it on for the space", !!on);
  await type("@claude.harbor-plans plan the launch");
  await key("Enter", "Enter", 13);
  await until(async () => (await page.eval(`__live.input().value`)) === "", 5_000, "the message sent");
  await sleep(500);
  await type("/");
  const after = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "the menu after a send");
  check("a bare / now leads with the skill just sent", after.rows[0]?.dom === "slash-skill-claude.harbor-plans", after.rows.slice(0, 3));

  // ── 6. A / at the start of any word: several skills, mid-sentence ─────────────────────────
  const draftNow = () => page.eval(`__live.input().value`);
  await type("/kite");
  await until(async () => (await list())?.active === "slash-skill-kite-diagrams", 10_000, "kite-diagrams lit");
  await key("Enter", "Enter", 13);
  check("the first skill goes in with a space after it", (await draftNow()) === "@kite-diagrams ", await draftNow());
  await type("@kite-diagrams /ledg");
  const second = await until(async () => { const l = await list(); return l?.active === "slash-skill-ledger-tidy" ? l : null; }, 10_000, "a second / right after the first");
  check("a / right after a picked skill opens the list again", second.label === "Skills", second.label);
  await key("Enter", "Enter", 13);
  check("two skills in a row", (await draftNow()) === "@kite-diagrams @ledger-tidy ", await draftNow());
  await type("@kite-diagrams @ledger-tidy tidy the launch notes, then /");
  const mid = await until(async () => { const l = await list(); return l?.skills.length ? l : null; }, 10_000, "a mid-sentence /");
  log("mid-sentence", mid);
  check("mid-sentence the list offers only skills and All skills", mid.label === "Skills"
    && mid.rows.every((r) => r.dom.startsWith("slash-skill-") || r.dom === "slash-view-skills") && mid.commands.length === 0, mid.rows.map((r) => r.dom));
  await both("mid-sentence");
  await type("@kite-diagrams @ledger-tidy tidy the launch notes, then /orbit");
  const orbit = await until(async () => { const l = await list(); return l?.skills[0]?.id.includes("orbit-checklist") ? l : null; }, 10_000, "/orbit");
  await key("Enter", "Enter", 13);
  const orbitId = orbit.skills[0].id;
  check("a mid-sentence pick replaces only its own token", (await draftNow()) === `@kite-diagrams @ledger-tidy tidy the launch notes, then @${orbitId} `, await draftNow());
  const message = `@kite-diagrams @ledger-tidy tidy the launch notes, then @${orbitId} it`;
  await type(message);
  await key("Enter", "Enter", 13);
  await until(async () => (await draftNow()) === "", 5_000, "the three-skill message sent");
  const echo = await until(async () => {
    const evs = await api.call("sessions.events", { id: made.session.id });
    const text = JSON.stringify(evs);
    // The scripted agent answers `echo: <what it was sent>`, then `(skills: …)` for what it was handed.
    const said = text.indexOf("echo: kite-diagrams ledger-tidy tidy the launch notes");
    const at = said >= 0 ? text.indexOf("(skills: ", said) : -1;
    return at >= 0 ? text.slice(at, text.indexOf(")", at) + 1) : null;
  }, 20_000, "the agent's echo").catch(() => null);
  const said = echo ? [] : (await api.call("sessions.events", { id: made.session.id })).map((e) => e.event ?? e).filter((e) => /message|text/.test(e.type)).slice(-6);
  log("skills-reached", { message, echo, ...(echo ? {} : { said }) });
  check("every skill picked reaches the agent, in the order written", echo === `(skills: kite-diagrams, ledger-tidy, ${orbitId})`, echo);
  for (const text of ["apple/banana", "see https://x.test/a", "open /Users/me"]) {
    await type(text);
    await sleep(300);
    check(`no list inside a word: ${text}`, (await list()) === null);
  }
  await type("");

  // ── 7. A command typed in full ────────────────────────────────────────────────────────────
  await type("/plan");
  await until(async () => (await list())?.active === "slash-plan", 5_000, "/plan lit");
  await key("Enter", "Enter", 13);
  const planned = await until(async () => (await api.call("sessions.get", { sessionId: made.session.id }).catch(() => null))?.permissionMode === "plan" || null, 5_000, "plan mode").catch(() => null);
  const inPlan = planned ?? await page.eval(`__live.st().sessions[${JSON.stringify(made.session.id)}]?.permissionMode === "plan"`);
  check("/plan typed in full takes Enter", inPlan === true && (await page.eval(`__live.input().value`)) === "", inPlan);
  await type("");
  api.close();
} finally {
  await app.stop();
  fs.rmSync(userHome, { recursive: true, force: true });
}
