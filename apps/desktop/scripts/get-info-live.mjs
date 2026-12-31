/**
 * Captures for Get info in the Documents pane's ⋯, for a picture and for a Markdown file.
 *
 *   pnpm build && node apps/desktop/scripts/get-info-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. Writes an 800 × 500 PNG and a
 * short Markdown file into the space's folder and opens each in the Documents pane. Then, in the
 * owner's dark and light (Atomize and One, Sky Canyon, panes at 0), it opens the head's ⋯ with a real
 * press and shoots the menu, chooses Get info and shoots the popover, and reads the values off the
 * screen against the runner's own stat of each file: the kind, the size in bytes, the pixels for the
 * picture and no Dimensions row for the Markdown file, the folder and both dates. Escape puts it away
 * and the keyboard must be back on the ⋯.
 *
 * Run from a branch without Get info, it shoots the same menus and fails the rows that need the item.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-get-info-live");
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

/** A gradient PNG written by hand, so the check needs nothing installed to make a picture. */
function gradientPng(w, h) {
  const lines = [];
  for (let y = 0; y < h; y++) {
    const line = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) line.set([Math.round((x * 255) / w), Math.round((y * 255) / h), 160], 1 + x * 3);
    lines.push(line);
  }
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(lines))), chunk("IEND", Buffer.alloc(0))]);
}

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [["atomize", { ...HIS, "ui.theme": "dark" }], ["one-light", { ...HIS, "ui.theme": "light" }]];
const PICTURE = { name: "docs-still.png", w: 800, h: 500 };
const NOTE = { name: "plan.md", text: "# Plan\n\nShip Get info.\n" };

const app = await launchLiveApp({
  name: "get-info", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

/** A real press in the middle of what `selector` finds: pointer down and up, as a person clicks. */
const press = async (selector) => {
  const at = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!at) return false;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  }
  return true;
};
const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const shot = (name) => app.screenshot(path.join(OUT, `${name}.png`));

/** A real press on the open menu's row named `label`. */
const pickRow = async (label) => {
  await ev(`(() => { const r = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((x) => (x.querySelector(".menu-label")?.textContent ?? x.textContent) === ${JSON.stringify(label)});
    r?.setAttribute("data-live-pick", ""); return !!r; })()`);
  return press("[data-live-pick]");
};
/** What the open menu lists. */
const menuRows = () => ev(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((r) => r.querySelector(".menu-label")?.textContent ?? r.textContent)`);
/** What Get info shows: its heading, each row's label and value, and whether it says the file is gone. */
const infoShown = () => ev(`(() => { const d = document.querySelector('.popover.file-info'); if (!d) return null;
  return { name: d.querySelector('.file-info-name')?.textContent, label: d.getAttribute('aria-label'),
    rows: Object.fromEntries([...d.querySelectorAll('.file-info-row')].map((r) => [r.querySelector('dt').textContent, r.querySelector('dd span').textContent])),
    reveal: !!d.querySelector('.file-info-row button'), gone: !!d.querySelector('.file-info-gone') }; })()`);
const dateSaid = (ms) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(ms);
const tilde = (p) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1440, 900)`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const themes = (await api.call("themes.list", {})).themes.map((t) => t.id);
  row("the owner's theme is on the scratch home", themes.includes(ATOMIZE.id), themes);

  const picture = path.join(space.folderPath, PICTURE.name);
  const note = path.join(space.folderPath, NOTE.name);
  fs.writeFileSync(picture, gradientPng(PICTURE.w, PICTURE.h));
  fs.writeFileSync(note, NOTE.text);

  for (const [look, settings] of LOOKS) {
    for (const [k, value] of Object.entries(settings)) await api.call("settings.set", { key: k, value });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await sleep(800);
    for (const file of [picture, note]) {
      const name = path.basename(file);
      const tag = `${look}-${name.endsWith(".png") ? "picture" : "markdown"}`;
      await api.call("documents.openPath", { spaceId: space.id, path: file });
      await until(() => ev(`(() => { const t = document.querySelector('.documents-tab-label[title=${JSON.stringify(name)}]')?.closest('.documents-tab');
        return t?.getAttribute('aria-selected') === 'true' && !!document.querySelector('.documents-more'); })()`), 20_000, `${name} open`);
      await sleep(600);

      await press(".documents-more");
      await until(() => ev(`!!document.querySelector('[role="menu"]')`), 5_000, `${tag} menu`);
      await sleep(300);
      const listed = await menuRows();
      await shot(`${tag}-menu`);
      row(`${tag}: the ⋯ lists Get info`, listed.includes("Get info"), listed);
      if (!listed.includes("Get info")) { await key("Escape", "Escape", 27); await sleep(300); continue; }

      await pickRow("Get info");
      const st = fs.statSync(file);
      const shown = await until(async () => { const s = await infoShown(); return s && s.rows.Size && s.rows.Modified ? s : null; }, 10_000, `${tag} info`)
        .catch(async () => infoShown());
      if (name.endsWith(".png")) await until(async () => (await infoShown())?.rows.Dimensions, 5_000, `${tag} pixels`).catch(() => null);
      await sleep(400);
      const seen = await infoShown();
      await shot(`${tag}-info`);
      row(`${tag}: Get info opens, headed by the file's name`, seen?.name === name && seen.label === `Info for ${name}`, seen ?? shown);
      const said = seen?.rows.Size ?? "";
      const bytesSaid = said.match(/\(([\d,]+) bytes\)$/)?.[1];
      row(`${tag}: the size is the runner's stat, with its bytes only where it was rounded`,
        st.size < 1000 ? said === `${st.size} bytes`
          : bytesSaid ? Number(bytesSaid.replaceAll(",", "")) === st.size && st.size % 1000 !== 0 : st.size % 1000 === 0, { shown: said, bytes: st.size });
      row(`${tag}: the folder is where it is, ~-shortened`, seen?.rows.Where === tilde(path.dirname(file)) && seen.reveal, { shown: seen?.rows.Where, dir: path.dirname(file) });
      row(`${tag}: created and modified are the runner's, with the time`,
        seen?.rows.Modified === dateSaid(st.mtimeMs) && seen?.rows.Created === dateSaid(st.birthtimeMs), { shown: [seen?.rows.Created, seen?.rows.Modified], want: [dateSaid(st.birthtimeMs), dateSaid(st.mtimeMs)] });
      if (name.endsWith(".png")) {
        row(`${tag}: a PNG image with its pixels`, seen?.rows.Kind === "PNG image" && seen.rows.Dimensions === `${PICTURE.w} × ${PICTURE.h}`, seen?.rows);
      } else {
        row(`${tag}: a Markdown document, no Dimensions row`, seen?.rows.Kind === "Markdown document" && !("Dimensions" in (seen?.rows ?? {})), seen?.rows);
      }
      const box = await ev(`(() => { const d = document.querySelector('.popover.file-info'); const r = d.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: innerWidth, h: innerHeight,
          over: d.scrollWidth - d.clientWidth }; })()`);
      row(`${tag}: the popover is whole on the window`, box.left >= 0 && box.top >= 0 && box.right <= box.w && box.bottom <= box.h && box.over <= 0, box);

      await key("Escape", "Escape", 27);
      await sleep(400);
      const after = await ev(`({ open: !!document.querySelector('.popover.file-info'), focus: document.activeElement?.classList.contains('documents-more') ?? false })`);
      row(`${tag}: Escape closes it and the keyboard is back on the ⋯`, !after.open && after.focus, after);
    }
  }

  /* Moving to another file with Get info up: the popover must never pair the new name with the old size. */
  for (const [look, settings] of LOOKS.slice(0, 1)) {
    for (const [k, value] of Object.entries(settings)) await api.call("settings.set", { key: k, value });
    await sleep(500);
    await api.call("documents.openPath", { spaceId: space.id, path: picture });
    await until(() => ev(`!!document.querySelector('.documents-more')`), 20_000, "the picture open");
    await sleep(600);
    await press(".documents-more");
    await until(() => ev(`!!document.querySelector('[role="menu"]')`), 5_000, "menu before the move");
    if (!(await menuRows()).includes("Get info")) continue;
    await pickRow("Get info");
    const before = await until(async () => { const s = await infoShown(); return s?.rows.Size ? s : null; }, 10_000, "info before the move");
    await ev(`(() => { window.__infoSeen = []; const note = () => { const d = document.querySelector('.popover.file-info');
      window.__infoSeen.push(d ? [d.querySelector('.file-info-name')?.textContent, d.querySelector('.file-info-row:nth-child(2) dd span')?.textContent] : null); };
      window.__infoWatch = new MutationObserver(note); window.__infoWatch.observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
    await api.call("documents.openPath", { spaceId: space.id, path: note });
    const moved = await until(async () => { const s = await infoShown(); return s?.name === NOTE.name && s.rows.Size && s.rows.Size !== before.rows.Size ? s : null; }, 10_000, "info for the second file")
      .catch(async () => infoShown());
    const seenStates = await ev(`(window.__infoWatch.disconnect(), window.__infoSeen)`);
    const stale = seenStates.filter((s) => s && s[0] === NOTE.name && s[1] === before.rows.Size);
    await shot(`${look}-markdown-after-move`);
    row("moving to a file of another size never shows the first file's size under the second's name",
      moved?.name === NOTE.name && moved.rows.Size === `${fs.statSync(note).size} bytes` && stale.length === 0, { before: before.rows.Size, after: moved?.rows.Size, stale });
    await key("Escape", "Escape", 27);
    await sleep(400);
  }

  /* A file deleted while Get info is up: what was known stays, and the popover says it is gone. */
  await api.call("documents.openPath", { spaceId: space.id, path: note });
  await sleep(600);
  await press(".documents-more");
  await until(() => ev(`!!document.querySelector('[role="menu"]')`), 5_000, "menu for the deletion");
  const listed = await menuRows();
  if (listed.includes("Get info")) {
    await pickRow("Get info");
    await until(async () => (await infoShown())?.rows.Size, 10_000, "info before the deletion");
    fs.rmSync(note);
    const gone = await until(async () => { const s = await infoShown(); return s?.gone ? s : null; }, 10_000, "the popover to say the file is gone").catch(() => infoShown());
    await shot("one-light-markdown-gone");
    row("a file deleted while Get info is up keeps its values and says it is gone", !!gone?.gone && !!gone.rows.Size && !gone.reveal, gone);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
