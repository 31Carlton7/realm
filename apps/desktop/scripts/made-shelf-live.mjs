/**
 * Live check and captures for Made in this turn as a shelf of icons (65-session-files.html, B).
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/made-shelf-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, so
 * nothing is billed. One session runs three turns whose scripted Write calls name 3, 8 and 12 stub
 * files (pictures, a video, a PDF, code, data) already on disk in the space's folder. A file with no
 * picture (`Q3 plan.md`) and a picture (`hero-dusk.png`) are opened, one item is held under the
 * pointer, and each turn is shot at a wide and a narrow column in One light and Rosé Pine.
 *
 * Checks (after builds only): the shelf lays as many as fit the row with +N in the last cell, and the
 * open picture wears the ring while the open mark wears the wash.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-made-shelf-live");
fs.mkdirSync(OUT, { recursive: true });
const CHECK = TAG !== "before";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && CHECK) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

/* The stub files: eight as the mockup draws them, four more for the twelve-file turn. */
const EIGHT = ["launch-shot.png", "Q3 plan.md", "spec.pdf", "usage-chart.png", "pricing.csv", "onboard.ts", "hero-dusk.png", "demo-cut.mp4"];
const TWELVE = [...EIGHT, "poster-wide.jpg", "api.json", "metrics.tsv", "phone-screen.png", "full-page.png", "small.png"];
const THREE = ["launch-shot.png", "spec.pdf", "onboard.ts"];
const TURNS = [["SHELF3", "t3", THREE], ["SHELF8", "t8", EIGHT], ["SHELF12", "t12", TWELVE]];

const PICTURES = {
  "launch-shot.png": "gradients=s=960x600:c0=0x1d1f2a:c1=0x6c63ff:c2=0x3fa7f5:n=3:seed=4",
  "usage-chart.png": "gradients=s=800x800:c0=0xf7f5ef:c1=0x2f6fe0:c2=0xe07a3a:n=3:seed=9",
  "hero-dusk.png": "gradients=s=1200x800:c0=0xf0a868:c1=0x6b4a8e:c2=0x241a3c:n=3:seed=2",
  "poster-wide.jpg": "gradients=s=1600x600:c0=0x0e3b5c:c1=0x48a0d8:n=2:seed=7",
  // A phone screenshot's shape, with sharp edges to judge the thumbnail by.
  "phone-screen.png": "testsrc2=s=1206x2622",
  // A full-page capture, whose thumbnail must stay bounded, and a picture smaller than any cell.
  "full-page.png": "testsrc2=s=1440x20000",
  "small.png": "testsrc2=s=40x80",
};
/** The pictures put in the space's folder for the Documents tiles (card-top), which show a top. */
const DOCUMENT_PICTURES = ["full-page.png", "phone-screen.png", "small.png", "hero-dusk.png"];
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
const TEXT = {
  "Q3 plan.md": "# Q3 plan\n\n- Ship the shelf\n", "pricing.csv": "plan,price\nfree,0\npro,12\n",
  "onboard.ts": "export const steps = [\"welcome\", \"agent\", \"space\"];\n", "api.json": "{ \"version\": 2 }\n",
  "metrics.tsv": "week\tusers\n1\t120\n", "readme.txt": "Stub readme.\n",
};

function writeStub(dir, name) {
  const file = path.join(dir, name);
  if (PICTURES[name]) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", PICTURES[name], "-frames:v", "1", "-y", file]);
  else if (name.endsWith(".mp4")) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "gradients=s=640x360:c0=0x0f2a4a:c1=0x3b82f6:n=2:seed=5:d=1", "-pix_fmt", "yuv420p", "-y", file]);
  else if (name.endsWith(".pdf")) fs.writeFileSync(file, PDF);
  else fs.writeFileSync(file, TEXT[name] ?? "stub\n");
  return file;
}

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-made-shelf-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
const js = (v) => JSON.stringify(v);
let app;
try {
  // The script names paths under the space's folder, which only exists once setup has run, so the
  // entries are written with a placeholder root and the folder is linked to it afterwards.
  const root = path.join(fakeHome, "shelf-files");
  fs.writeFileSync(scriptFile, JSON.stringify(TURNS.map(([on, dir, names]) => ({
    on,
    emit: [
      ...names.map((n) => ({ kind: "tool", name: "Write", input: { file_path: path.join(root, dir, n), content: "" }, result: "ok" })),
      { kind: "text", text: "The plan, the spec and the launch art are done. The chart compares the last seven weeks of usage." },
    ],
  }))));
  for (const [, dir, names] of TURNS) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    for (const n of names) writeStub(path.join(root, dir), n);
  }

  app = await launchLiveApp({
    name: "made-shelf", inspect: true, timeoutMs: 60_000,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
  });
  console.log("PORTS", JSON.stringify(app.ports));
  const { page } = app;
  const ev = (expr) => page.eval(expr);
  const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
      .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
    const g = document.querySelector('.hero-greeting em'); if (g) g.textContent = "Ada";
    return true; })()`);
  const settle = async (width) => {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: H, deviceScaleFactor: 2, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
      new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
  };

  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector("textarea")`), 30_000, "the window after a reload");
  await settle(W);

  const [space] = await api.call("spaces.list", {});
  const TITLE = "Launch kit";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  for (const [on] of TURNS) {
    const before = await ev(`document.querySelectorAll('.transcript .made').length`);
    await api.call("sessions.send", { id: session.id, text: `${on} make the launch kit`, attachments: [], mentions: [] });
    await until(() => ev(`document.querySelectorAll('.transcript .made').length > ${before}`), 30_000, `the files of ${on}`);
  }
  await sleep(1500);

  const counts = await ev(`[...document.querySelectorAll('.transcript .made')].map((m) => m.querySelector('.cnt')?.textContent)`);
  row("three turns each gather their files", JSON.stringify(counts) === js(TURNS.map(([, , n]) => `${n.length} files`)), counts);

  // Open a file with no picture and a picture, then put the side panel away again so the wide
  // column comes back; the open tint stays until the window reloads.
  const openItem = async (turn, name) => {
    await ev(`(() => { const m = document.querySelectorAll('.transcript .made')[${turn}]; m.scrollIntoView({ block: "center" });
      const b = m.querySelector('[aria-label="Open ${name} in the right pane"]'); b.click(); return true; })()`);
    await sleep(900);
  };
  await openItem(1, "Q3 plan.md");
  await openItem(2, "hero-dusk.png");
  await ev(`(() => { document.querySelector('[aria-label="Hide side panel"]')?.click(); return true; })()`);
  await sleep(600);
  // One item under the pointer: the class the stylesheet's hover rule reads beside :hover.
  await ev(`(() => { document.querySelectorAll('.transcript .made')[1].querySelectorAll('.made-row .fc')[3]?.classList.add('hover'); return true; })()`);
  // The big turn opened out, so every picture is on screen, and the open picture given the focus.
  await ev(`(() => { const m = document.querySelectorAll('.transcript .made')[2]; const more = m.querySelector('.fc-more');
    if (more?.getAttribute('aria-expanded') === 'false') more.click(); return true; })()`);
  await sleep(600);
  const focusOpen = () => ev(`(() => { const b = document.querySelectorAll('.transcript .made')[2].querySelector('[aria-label="Open hero-dusk.png in the right pane"]');
    b.focus({ focusVisible: true, preventScroll: true }); return b.matches(':focus-visible'); })()`);
  row("the open picture has the keyboard focus", await focusOpen(), null);

  // What main mints for each picture at each named size, decoded here: the bytes a cell is sent.
  const SIZES = ["tile", "shelf", "card", "card-top"];
  const minted = await ev(`(async () => { const dir = ${js(path.join(root, "t12"))}; const out = {};
    for (const n of ["full-page.png", "small.png", "phone-screen.png", "hero-dusk.png", "poster-wide.jpg"]) {
      out[n] = {};
      for (const size of ${js(SIZES)}) {
        const url = await window.realm.attachmentThumbnail(dir + "/" + n, size);
        if (!url) { out[n][size] = null; continue; }
        const img = new Image(); img.src = url; await img.decode();
        out[n][size] = { w: img.naturalWidth, h: img.naturalHeight, kb: Math.round(url.length / 1024) };
      }
    }
    return out; })()`);
  fs.writeFileSync(path.join(OUT, `${TAG}-minted.json`), JSON.stringify(minted, null, 2));
  console.log("MINTED", JSON.stringify(minted));

  if (CHECK) {
    const lay = await ev(`[...document.querySelectorAll('.transcript .made')].map((m) => ({ cols: getComputedStyle(m).getPropertyValue('--made-cols'),
      shown: m.querySelectorAll('.made-row:not(.extra) .fc').length, more: m.querySelector('.fc-more')?.textContent ?? null,
      width: Math.round(m.querySelector('.made-row').getBoundingClientRect().width) }))`);
    row("the shelf fits the row and folds the rest under +N", lay.every((l) => l.shown + (l.more ? 1 : 0) <= Number(l.cols)) && lay[2].more !== null, lay);
    await ev(`(() => { document.activeElement?.blur(); return true; })()`);
    const open = await ev(`(() => { const ms = document.querySelectorAll('.transcript .made');
      const mark = [...ms[1].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('Q3 plan.md'));
      const pic = [...ms[2].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('hero-dusk.png'));
      return { markBg: getComputedStyle(mark).backgroundColor, markInk: getComputedStyle(mark.querySelector('.nm')).color,
        picRing: getComputedStyle(pic.querySelector('.sq')).outlineStyle, picPictured: pic.hasAttribute('data-picture') }; })()`);
    row("the open mark takes the wash and the open picture the ring", open.markBg !== "rgba(0, 0, 0, 0)" && open.picPictured && open.picRing === "solid", open);
    await focusOpen();
    const rings = await ev(`(() => { const pic = [...document.querySelectorAll('.transcript .made')[2].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('hero-dusk.png'));
      return { item: getComputedStyle(pic).outlineStyle, square: getComputedStyle(pic.querySelector('.sq')).outlineStyle }; })()`);
    row("the focused open picture shows one ring, the focus ring", rings.item === "solid" && rings.square === "none", rings);
    const video = await ev(`(() => { const v = [...document.querySelectorAll('.transcript .made')[1].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('demo-cut.mp4'));
      return { pictured: v.hasAttribute('data-picture'), play: !!v.querySelector('.sq .play svg') }; })()`);
    row("a video's picture wears the play badge", video.play || !video.pictured, video);
    const bounded = Object.entries(minted["full-page.png"]).every(([, m]) => m && Math.max(m.w, m.h) <= 2 * Math.min(m.w, m.h));
    row("a full-page capture's thumbnails stay within 2:1", bounded, minted["full-page.png"]);
    row("a 40x80 picture is never scaled up", Object.values(minted["small.png"]).every((m) => m && m.w === 40 && m.h === 80), minted["small.png"]);
    const phone = minted["phone-screen.png"].shelf;
    row("a phone screenshot still covers the 144px shelf cell", phone && Math.min(phone.w, phone.h) >= 144, phone);
  }

  const shoot = async (label) => {
    for (let i = 0; i < TURNS.length; i++) {
      await ev(`document.querySelectorAll('.transcript .made')[${i}].scrollIntoView({ block: "center" })`);
      await sleep(400);
      await stub();
      const clip = await ev(`(() => { const m = document.querySelectorAll('.transcript .made')[${i}]; const r = m.getBoundingClientRect(); const col = m.parentElement.getBoundingClientRect();
        const prose = m.previousElementSibling?.getBoundingClientRect(); const top = Math.max(0, (prose && prose.bottom > r.top - 140 ? prose.top : r.top) - 20);
        return { x: Math.max(0, col.left - 24), y: top, width: Math.min(innerWidth - Math.max(0, col.left - 24), col.width + 48), height: r.bottom - top + 20 }; })()`);
      await app.screenshot(path.join(OUT, `${TAG}-${label}-turn${TURNS[i][2].length}.png`), clip);
      console.log(`SHOT ${TAG}-${label}-turn${TURNS[i][2].length}.png`);
    }
    await stub();
    await app.screenshot(path.join(OUT, `${TAG}-${label}-window.png`));
  };

  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1200);
    for (const [width, label] of [[W, "wide"], [1000, "narrow"]]) {
      await settle(width);
      await sleep(800);
      await shoot(`${mode}-${theme}-${label}`);
    }
    await settle(W);
    // The video's cell, close.
    await ev(`[...document.querySelectorAll('.transcript .made')[1].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('demo-cut.mp4')).scrollIntoView({ block: "center" })`);
    await sleep(400);
    await stub();
    const cell = await ev(`(() => { const r = [...document.querySelectorAll('.transcript .made')[1].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('demo-cut.mp4')).getBoundingClientRect();
      return { x: r.left - 24, y: r.top - 16, width: r.width + 48, height: r.height + 32 }; })()`);
    await app.screenshot(path.join(OUT, `${TAG}-${mode}-${theme}-video-cell.png`), cell);
    // The focused open picture and its neighbours.
    await focusOpen();
    await ev(`[...document.querySelectorAll('.transcript .made')[2].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('hero-dusk.png')).scrollIntoView({ block: "center" })`);
    await sleep(400);
    await focusOpen();
    await stub();
    const near = await ev(`(() => { const r = [...document.querySelectorAll('.transcript .made')[2].querySelectorAll('.fc.icon')].find((e) => e.textContent.includes('hero-dusk.png')).getBoundingClientRect();
      return { x: r.left - 100, y: r.top - 24, width: r.width + 200, height: r.height + 48 }; })()`);
    await app.screenshot(path.join(OUT, `${TAG}-${mode}-${theme}-focused-open.png`), near);
  }

  // The Documents tiles (FileCard, `object-position: top`): the same pictures in the space's folder.
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);
  await until(async () => {
    const open = await ev(`(() => { if (document.querySelector('.session-files')) return true;
      const files = [...document.querySelectorAll('.seg-opt')].find((l) => l.textContent.trim() === "Files");
      if (files) { (files.querySelector('input') ?? files).click(); return !!document.querySelector('.session-files'); }
      document.querySelector('[aria-label^="Summary and files for"]')?.click(); return !!document.querySelector('.session-files'); })()`);
    return open || null;
  }, 12_000, "the files panel");
  const crumb = await until(() => ev(`document.querySelector('.session-files .files-crumb')?.textContent ?? null`), 10_000, "the root crumb");
  const folder = space.folderPath && path.basename(space.folderPath) === crumb ? space.folderPath : null;
  if (!folder) throw new Error(`the panel reads ${crumb}, not the space's folder ${space.folderPath}`);
  for (const n of DOCUMENT_PICTURES) fs.copyFileSync(path.join(root, "t12", n), path.join(folder, n));
  await ev(`(() => { document.querySelector('.session-files [aria-label="Refresh this folder"]').click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { const g = document.querySelector('.session-files [aria-label="Show as a grid"]'); if (g.getAttribute('aria-pressed') !== 'true') g.click(); return true; })()`);
  await until(async () => (await ev(`document.querySelectorAll('.session-files .library-tile img.library-tile-thumb').length`)) >= DOCUMENT_PICTURES.length || null, 15_000, "the tiles' pictures");
  const tiles = await ev(`[...document.querySelectorAll('.session-files .library-tile')].map((t) => { const i = t.querySelector('img.library-tile-thumb');
    return { name: t.querySelector('.library-tile-name')?.textContent, natural: i ? [i.naturalWidth, i.naturalHeight] : null }; })`);
  fs.writeFileSync(path.join(OUT, `${TAG}-documents-tiles.json`), JSON.stringify(tiles, null, 2));
  console.log("TILES", JSON.stringify(tiles));
  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1200);
    await stub();
    const box = await ev(`(() => { const r = document.querySelector('.session-files').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 760) }; })()`);
    await app.screenshot(path.join(OUT, `${TAG}-${mode}-${theme}-documents-tiles.png`), box);
  }
  api.close();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await app?.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
