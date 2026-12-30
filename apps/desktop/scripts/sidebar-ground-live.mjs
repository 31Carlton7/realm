/**
 * Live check and captures for the sidebar's colour against the panes beside it (12-29).
 *
 *   pnpm build && node apps/desktop/scripts/sidebar-ground-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, opens a session with a
 * document beside it, and in Atomize dark, One light, Realm dark and Realm light, with a wallpaper and
 * with the background off, samples a flat patch of the sidebar and of the Documents pane. Both must be
 * `--canvas`, solid, with the panes at their see-through default, and so must the session: its own
 * patch with the background off, one of its two commonest colours with a wallpaper on. The frame
 * between the sheets must still be another colour.
 *
 * Each look is taken twice: as built (`after-*.png`) and with the sidebar's old ground put back
 * (`before-*.png`), which must fail the same comparison. Writes results.json, in LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OWNER_MAC, STUB_MACHINE_NAME, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-sidebar-ground-live");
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
/** An imported VS Code theme, as the owner has it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const LOOKS = [
  { name: "atomize-dark", mode: "dark", theme: ATOMIZE.id },
  { name: "one-light", mode: "light", theme: "one" },
  { name: "realm-dark", mode: "dark", theme: "realm" },
  { name: "realm-light", mode: "light", theme: "realm" },
];
const WALLS = ["sky-canyon", "off"];
const TITLES = ["Tidy the release notes", "Plan the garden beds", "Compare the two layouts", "Read the seminar paper", "Book the train to Leeds"];
/** What `.sidebar::before` stood on until 12-29. */
const OLD_GROUND = `.sidebar::before { background: var(--page) !important; }
  :root[data-mode="dark"] .sidebar::before { background: linear-gradient(var(--fill-1), var(--fill-1)), var(--page) !important; }`;

const app = await launchLiveApp({
  name: "sidebar-ground", inspect: true, timeoutMs: 60_000,
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex" },
  // A Linux runner has no GPU, and the wallpaper is WebGL.
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : [])],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const SIDEBAR = `document.querySelector('.sidebar')`;
const SESSION = `[...document.querySelectorAll('.panehost .session-pane')].find((p) => !p.closest('#side-panel') && p.checkVisibility())`;
const DOCS = `[...document.querySelectorAll('.documents-pane')].find((p) => p.checkVisibility())`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(${OWNER_MAC}, ${js(STUB_MACHINE_NAME)});
  return true; })()`);

/** Points inside a box where nothing between the hit and the surface paints a card or a control. */
const quietPoints = (surface, inset) => ev(`(() => { const s = ${surface}; if (!s) return [];
  const r = s.getBoundingClientRect(), out = [];
  const paints = (e) => { const c = getComputedStyle(e); return !/rgba\\(.*, 0\\)|transparent/.test(c.backgroundColor) || c.backgroundImage !== "none"; };
  for (let y = r.bottom - ${inset}; y >= r.top + 48; y -= 12) for (let x = r.right - ${inset}; x >= r.left + ${inset}; x -= 12) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === s || s.contains(hit))) continue;
    let ok = true;
    for (let e = hit; e && e !== s; e = e.parentElement) if (e.matches("button, a, input, textarea, .composer, img, canvas, svg") || (paints(e) && parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0)) { ok = false; break; }
    if (ok) out.push({ x: Math.round(x), y: Math.round(y) });
  }
  return out.slice(0, 600); })()`);

/** The first flat 8px patch of a capture among the points, as #rrggbb, with its alpha after it when the
 *  desktop would show through. Flat is within one step: Chromium dithers a gradient by that much, and
 *  the old dark ground was one. */
const patch = (png, points) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(img, 0, 0);
  const k = img.width / ${W};
  for (const p of ${js(points)}) {
    const d = c.getImageData(Math.round(p.x * k) - 4, Math.round(p.y * k) - 4, 8, 8).data;
    let flat = true;
    const seen = new Map();
    for (let i = 0; i < d.length && flat; i += 4) {
      flat = [0, 1, 2, 3].every((n) => Math.abs(d[i + n] - d[n]) <= 1);
      const hex = "#" + [...d.slice(i, i + (d[i + 3] === 255 ? 3 : 4))].map((v) => v.toString(16).padStart(2, "0")).join("");
      seen.set(hex, (seen.get(hex) ?? 0) + 1);
    }
    if (flat) return [...seen].sort((a, b) => b[1] - a[1])[0][0];
  }
  return null; })()`);

/** The two colours a box holds most of. Over a background a pane is its ground and the dots laid on it. */
const tones = (png, surface) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(img, 0, 0);
  const k = img.width / ${W}, r = ${surface}.getBoundingClientRect(), seen = new Map();
  const d = c.getImageData(Math.round((r.left + 8) * k), Math.round((r.top + 60) * k), Math.round((r.width - 16) * k), Math.round((r.height - 80) * k)).data;
  for (let i = 0; i < d.length; i += 4) { const v = d[i] * 16777216 + d[i + 1] * 65536 + d[i + 2] * 256 + d[i + 3]; seen.set(v, (seen.get(v) ?? 0) + 1); }
  return [...seen].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([v]) => { const h = "#" + v.toString(16).padStart(8, "0"); return h.endsWith("ff") ? h.slice(0, 7) : h; }); })()`);

const token = (name) => ev(`(() => { const p = document.createElement("i"); p.style.background = "var(${name})"; document.body.append(p);
  const c = document.createElement("canvas").getContext("2d"); c.fillStyle = getComputedStyle(p).backgroundColor; p.remove(); c.fillRect(0, 0, 1, 1);
  return "#" + [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join(""); })()`);

const grab = async () => (await page.send("Page.captureScreenshot", { format: "png" })).data;

async function setLook(look, wall) {
  await ev(`(async () => { const s = ${STORE}.getState(); await s.setThemeName(${js(look.mode)}, ${js(look.theme)}); await s.setThemePref(${js(look.mode)});
    await s.setBackground(${js(wall)}); await s.setPaneAlpha(0); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)}`), 10_000, look.name);
  await sleep(1500);
}

const oldGround = (on) => ev(`(() => { document.getElementById("old-ground")?.remove(); if (!${on}) return true;
  const st = document.createElement("style"); st.id = "old-ground"; st.textContent = ${js(OLD_GROUND)}; document.head.append(st); return true; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Home");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const made = [];
  for (const title of TITLES) made.push((await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" })).session);
  const session = made.at(-1);
  const rowOf = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(session.title)}))`;
  await until(() => ev(`!!${rowOf}`), 20_000, "the session's row");
  await ev(`(() => { ${rowOf}.click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(session.title)})) b.click(); return true; })()`);
  await api.call("sessions.send", { id: session.id, text: "Which train gets in before ten?", attachments: [], mentions: [] });
  await until(() => ev(`!!${SESSION}?.querySelector('.transcript')?.textContent.trim()`), 30_000, "the reply");

  const file = path.join(space.folderPath, "trip.md");
  fs.writeFileSync(file, "# Trip to Leeds\n\nThe 7:33 gets in at 9:46, with one change at York.\n\n- Seats booked in coach C\n- Bring the signed form\n");
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db")], { input:
    `INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES (${q(`${session.id}:trip`)}, ${q(session.id)}, 1, 'output', ${q(file)}, 'trip.md', 'md', ${Date.now()});` });
  await openSideTool(page, null, "Documents");
  const entry = `[...(${DOCS})?.querySelectorAll('[data-entry]') ?? []].find((r) => r.querySelector('.nm')?.textContent === "trip.md")`;
  await until(() => ev(`!!${entry}`), 20_000, "the file's row");
  await ev(`(() => { ${entry}.querySelector('.library-open').click(); return true; })()`);
  await until(() => ev(`!!(${DOCS})?.querySelector('.documents-head [aria-label="Editor mode"]')`), 20_000, "the document");
  await sleep(1000);

  for (const wall of WALLS) for (const look of LOOKS) {
    await setLook(look, wall);
    await stub();
    const canvas = await token("--canvas"), frame = await token("--page");
    for (const side of ["before", "after"]) {
      await oldGround(side === "before");
      await sleep(300);
      const png = await grab();
      const shot = `${side}-${look.name}-${wall === "off" ? "plain" : "wall"}.png`;
      fs.writeFileSync(path.join(OUT, shot), Buffer.from(png, "base64"));
      const sidebar = await patch(png, await quietPoints(SIDEBAR, 20));
      const docs = await patch(png, await quietPoints(DOCS, 20));
      const pane = wall === "off" ? [await patch(png, await quietPoints(SESSION, 24))] : await tones(png, SESSION);
      const same = sidebar !== null && docs === sidebar && canvas === sidebar && pane.includes(sidebar);
      const seen = { sidebar, documents: docs, session: pane, canvas, frame, shot };
      if (side === "after") row(`${look.name}, ${wall}: the sidebar is the session's and the document's colour`, same && frame !== canvas, seen);
      else row(`${look.name}, ${wall}: the old ground is caught as another colour`, sidebar !== null && !same, seen);
    }
  }
  await oldGround(false);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
