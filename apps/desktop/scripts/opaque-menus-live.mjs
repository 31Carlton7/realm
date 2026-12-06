/**
 * Live check and captures for ask 7 (12-05: "I don't want any more transparent elements in the app for
 * now"): first run's setup panel over its artwork, the menus and popovers, and the Documents pane show
 * nothing of what is behind them, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/opaque-menus-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and clears Reduce Transparency,
 * so the translucency sliders are in force. The window's material is not in the DOM, so the root is
 * painted with busy stripes in its place for every capture: anything see-through shows them.
 *
 * Captures, each in light and dark: the setup panel on first run's agent step and the ready step, the
 * model picker open, the session's pane menu, the `@` mention popover, and the Documents pane with the
 * pane translucency slider at 0, its most transparent. Beside each, a row reads the surface's computed
 * background (alpha must be 1) and backdrop filter (must be none). Rows go to results.json beside the
 * PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-opaque-menus-live");
fs.mkdirSync(OUT, { recursive: true });

const SPACE = "Sandbox";
const TITLE = "Search migration";
const W = 1440, H = 900;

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-opaque-menus-script-"));
const files = path.join(scratch, "files");
fs.mkdirSync(files);
fs.writeFileSync(path.join(files, "migration-notes.md"), "# Migration notes\n\nCopy titles first, then bodies.\n\n- Titles: 1,200 rows\n- Bodies: 1,180 rows\n");
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: `Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over.\n\n\`\`\`realm-file\n${path.join(files, "migration-notes.md")}\n\`\`\`\n` }] },
]));

const app = await launchLiveApp({
  name: "opaque-menus", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const around = (r, pad) => {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  return { x, y, width: Math.min(W - x, Math.ceil(r.x + r.width + pad) - x), height: Math.min(H - y, Math.ceil(r.y + r.height + pad) - y) };
};
const union = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (?:MacBook(?: Pro| Air)?|Mac(?: mini| Studio| Pro)?)$/, "MacBook Pro");
  return true; })()`);

/** The stand-in for the desktop: diagonal stripes of four saturated colours, so a see-through surface
 *  shows them and an opaque one does not. */
async function shot(file, clip) {
  await stub();
  await ev(`(() => { let st = document.getElementById("opaque-backdrop");
    if (!st) { st = document.createElement("style"); st.id = "opaque-backdrop"; document.head.append(st); }
    st.textContent = "html { background: repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) fixed !important; }";
    return true; })()`);
  await sleep(150);
  await app.screenshot(path.join(OUT, file), clip);
  console.log(`SHOT ${file}`);
}

/** The computed ground of one element: its background colour's alpha (1 is a surface nothing shows
 *  through) and its backdrop filter. */
const ground = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const s = getComputedStyle(e), c = s.backgroundColor;
  const rgba = /^rgba\\([^,]+,[^,]+,[^,]+,\\s*([\\d.]+)\\)$/.exec(c), slash = /\\/\\s*([\\d.]+)(%?)\\s*\\)$/.exec(c);
  const alpha = c === "transparent" ? 0 : rgba ? Number(rgba[1]) : slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : 1;
  return { el: e.className.toString().slice(0, 60), backgroundColor: c, backgroundImage: s.backgroundImage.slice(0, 80), alpha, backdropFilter: s.backdropFilter || "none" }; })()`);

async function judge(mode, label, expr) {
  const g = await ground(expr);
  row(`${mode}: ${label}: computed background alpha is 1 and backdrop-filter is none`, !!g && g.alpha === 1 && g.backdropFilter === "none", g);
}

async function surface(name, fn) {
  try { await fn(); } catch (err) {
    row(name, false, String(err?.stack ?? err));
    await shot(`failure-${name.replace(/\W+/g, "-")}.png`).catch(() => {});
  }
}

const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};

const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
};

const emulate = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
};

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  // ── First run: the setup panel over its artwork, on the agent step and the ready step ──
  await advanceSetup(page, "welcome");
  await waitForSetup(page, "agent");
  for (const mode of ["light", "dark"]) {
    await surface(`${mode} onboarding`, async () => {
      await theme(api, mode);
      await shot(`${mode}-onboarding.png`);
      await judge(mode, "the setup panel on the agent step", `document.querySelector(".onboarding-shell .onboarding")`);
    });
  }
  await advanceSetup(page, "agent");
  await waitForSetup(page, "space");
  await ev(`(() => { const input = document.querySelector('.onboarding #onboarding-space-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(SPACE)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  for (const step of ["space", "appearance", "extras"]) await advanceSetup(page, step);
  await until(() => ev(`!!document.querySelector('[data-onboarding-ready] textarea')`), 30_000, "first composer");
  for (const mode of ["light", "dark"]) {
    await surface(`${mode} onboarding ready`, async () => {
      await theme(api, mode);
      await sleep(400);
      await shot(`${mode}-onboarding-ready.png`);
      await judge(mode, "the setup panel on the ready step", VISIBLE(".onboarding-ready"));
    });
  }
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();

  // ── A session with a turn, and the Documents tab open on its file ──
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  const PANEL = `[...document.querySelectorAll('.panehost .panel')].find((p) => p.querySelector(':scope > .panel-bar .panel-title')?.textContent === ${JSON.stringify(TITLE)})`;
  const inSession = (sel) => `[...(${PANEL}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
  const CHIP = inSession('.composer button[aria-label="Model"]');
  const MENU_BTN = inSession(`.panel-bar button[aria-label="Pane menu for ${TITLE}"]`);
  const INPUT = inSession(".composer textarea");
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
  await until(() => ev(`!!(${CHIP})`), 20_000, "the session's prompter");
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => ev(`!!${PANEL}?.textContent.includes("Three steps")`), 20_000, "the scripted reply").catch(() => null);

  for (const mode of ["light", "dark"]) {
    await theme(api, mode);

    await surface(`${mode} model picker`, async () => {
      await ev(`(${CHIP}).click(), true`);
      await until(() => ev(`!!document.querySelector(".model-picker")`), 5_000, "the model picker");
      await sleep(500);
      await shot(`${mode}-model-picker.png`, around(union(await rectOf(`document.querySelector(".model-picker")`), await rectOf(CHIP)), 24));
      await judge(mode, "the model picker", `document.querySelector(".model-picker")`);
      await key("Escape", "Escape", 27);
      await until(() => ev(`!document.querySelector(".model-picker")`), 5_000, "the picker closed");
    });

    await surface(`${mode} pane menu`, async () => {
      await ev(`(${MENU_BTN}).click(), true`);
      await until(() => ev(`!!${VISIBLE(".popover.menu")}`), 5_000, "the pane menu");
      await sleep(300);
      await shot(`${mode}-pane-menu.png`, around(union(await rectOf(VISIBLE(".popover.menu")), await rectOf(MENU_BTN)), 24));
      await judge(mode, "the pane menu", VISIBLE(".popover.menu"));
      await key("Escape", "Escape", 27);
      await until(() => ev(`!${VISIBLE(".popover.menu")}`), 5_000, "the menu closed");
    });

    await surface(`${mode} mention popover`, async () => {
      await ev(`(${INPUT}).focus(), true`);
      await page.send("Input.insertText", { text: "@" });
      await until(() => ev(`!!${VISIBLE(".popover.mention-picker")}`), 5_000, "the mention popover");
      await sleep(300);
      await shot(`${mode}-mention-popover.png`, around(union(await rectOf(VISIBLE(".popover.mention-picker")), await rectOf(INPUT)), 24));
      await judge(mode, "the @ mention popover", VISIBLE(".popover.mention-picker"));
      await key("Escape", "Escape", 27);
      await key("Backspace", "Backspace", 8);
      await until(() => ev(`!${VISIBLE(".popover.mention-picker")}`), 5_000, "the popover closed").catch(() => null);
    });
  }

  // ── Documents, with the pane translucency slider at its most transparent ──
  const env = await ev(`${STORE}.getState().sessions[${JSON.stringify(session.id)}]?.environmentId ?? null`);
  await ev(`(${STORE}.getState().openDocuments(${JSON.stringify(env)}, null, { sessionId: ${JSON.stringify(session.id)} }), true)`);
  const sideLeaf = await until(() => ev(`(() => { const walk = (n) => n.type === 'leaf' ? (n.tabs ? n.id : null) : n.children.map(walk).find(Boolean) ?? null; return walk(${STORE}.getState().layout); })()`), 10_000, "the side pane");
  const SIDE = `document.querySelector('[data-leaf-id="${sideLeaf}"]')`;
  const DOCS = `${SIDE}?.querySelector(".pane-slot:not([hidden]) .documents-pane")`;
  await until(() => ev(`!!(${DOCS})`), 10_000, "the Documents pane");
  await ev(`(() => { [...(${PANEL}?.querySelectorAll(".fc") ?? [])].find((c) => c.textContent.includes("migration-notes"))?.click(); return true; })()`);
  await until(() => ev(`!!${DOCS}?.querySelector(".documents-head")`), 15_000, "the file open in Documents").catch(() => null);
  await ev(`(${STORE}.getState().setPaneAlpha(0), true)`);
  await until(() => ev(`getComputedStyle(document.documentElement).getPropertyValue("--pane-alpha").trim() === "0%"`), 5_000, "the pane slider at 0");
  await sleep(500);
  for (const mode of ["light", "dark"]) {
    await theme(api, mode);
    await surface(`${mode} documents`, async () => {
      const slider = await ev(`getComputedStyle(document.documentElement).getPropertyValue("--pane-alpha").trim()`);
      // The control: the panes' shared ground really is see-through at this setting.
      const shared = await ev(`(() => { const c = getComputedStyle(document.querySelector(".main"), "::before").backgroundColor; return c; })()`);
      row(`${mode}: control: the pane slider is at 0 and the panes' shared ground is see-through`, slider === "0%" && /transparent|\/\s*0\)|, 0\)/.test(shared), { paneAlpha: slider, mainGround: shared });
      await shot(`${mode}-documents.png`, around(await rectOf(SIDE), 0));
      await judge(mode, "the Documents pane", DOCS);
      for (const [label, sel] of [["the Documents head", ".documents-head"], ["the Documents body", ".documents-surface"]]) {
        const g = await ground(`${DOCS}?.querySelector(${JSON.stringify(sel)})`);
        // Each paints nothing of its own (it stands on the pane's canvas) or a solid ground.
        row(`${mode}: ${label} lays nothing see-through on the pane`, !!g && [0, 1].includes(g.alpha) && g.backdropFilter === "none", g);
      }
    });
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await shot("failure.png").catch(() => {});
} finally {
  await app.stop();
}
