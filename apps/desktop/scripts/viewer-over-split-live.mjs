/**
 * Live check and captures for the full-window viewer over a split frame (12-25): with the chat and the
 * side panel as two sheets, the viewer is one sheet with one rim, no strip and no inner corner, and its
 * stage is the theme's canvas for every kind of file.
 *
 *   pnpm build && node apps/desktop/scripts/viewer-over-split-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent. In three looks (Rosé Pine dark and One
 * light with the background off, and dark at pane opacity 0 over the wave) it opens a picture, a video, a
 * sound, a PDF and a study guide over one chat, a split of two chats and a chat with Documents in the side
 * panel, each with the sidebar open and collapsed, and fails on:
 *
 *   - the sheet's rim not ending where the viewer does (the chat's own rim, ended at the panel, inside it)
 *   - any pixel off the canvas along the head and along the stage's top (a rim, a strip or the window);
 *     where the stage's top crosses the video, the clip's first quarter second is one flat colour, so
 *     there the line must read as that colour and stay flat (a rim or a strip across the picture)
 *   - a stage that is not opaque: the window's material is not in a CDP capture, so the root is painted
 *     with stripes in its place, and a patch of the stage must read the same at two stripe positions
 *   - the video's box changing size between its first frame shown and playing
 *   - the clip's picture not drawn in the player (paused at 1 s, a test pattern far from flat)
 *   - a frame where the viewer is up without the frame's one sheet, or gone with the sheet still one
 *
 * It also captures the quick chat, Settings and the Library over the panel, and prints their sheets.
 * The material stand-in in the captures is the grey the owner's screen showed through (77,75,73).
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-viewer-over-split-live");
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/viewer-split");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

let W = 1280, H = 800;
/** The clip's first frames (fixtures/viewer-split/clip.mp4), as a video's colour conversion may draw them. */
const CLIP_RGB = [60, 140, 100], CLIP_TOL = 12;
const DESKTOP = "rgb(77, 75, 73)";
const app = await launchLiveApp({
  name: "viewer-over-split", inspect: true, timeoutMs: 60_000,
  env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--autoplay-policy=no-user-gesture-required"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom } : null; })()`);

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro");
  return true; })()`);

/** What stands in for the window's material: the owner's grey, or stripes that move with `shift`. */
const desktop = (kind, shift = false) => ev(`(() => {
  let st = document.getElementById("desktop-stand-in");
  if (!st) { st = document.createElement("style"); st.id = "desktop-stand-in"; document.head.append(st); }
  st.textContent = ${js(kind)} === "grey" ? "html { background: ${DESKTOP} !important; }"
    : "html { background: repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) ${shift ? 48 : 0}px 0 / auto fixed !important; }";
  return true; })()`);

async function shoot(file, clip = { x: 0, y: 0, width: W, height: H }) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  if (file) fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return data;
}

/** Each scan line of a capture against one colour (a line's own `rgb`, or `rgb`): the largest channel
 *  difference, the line's own spread (largest channel range) and where it is off. */
const scan = (png, lines, rgb) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
  return ${js(lines)}.map((l) => {
    const want = l.rgb ?? ${js(rgb)}, tol = l.tol ?? 3;
    const y = Math.round(l.y), x0 = Math.round(l.x0), x1 = Math.round(l.x1);
    const d = x.getImageData(x0, y, Math.max(1, x1 - x0), 1).data;
    let max = 0; const off = [], lo = [255, 255, 255], hi = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.max(Math.abs(d[i] - want[0]), Math.abs(d[i + 1] - want[1]), Math.abs(d[i + 2] - want[2]));
      if (v > max) max = v;
      for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], d[i + c]); hi[c] = Math.max(hi[c], d[i + c]); }
      if (v > tol && off.length < 12) off.push([x0 + i / 4, d[i], d[i + 1], d[i + 2]]);
    }
    const spread = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    return { name: l.name, y, x0, x1, want, max, spread, pass: max <= tol && spread <= 3, off };
  });
})()`);

/** Largest per-pixel luminance change between two captures of the same box. */
const diff = (a, b) => ev(`(async () => {
  const load = async (d) => { const img = new Image(); img.src = "data:image/png;base64," + d; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
    return x.getImageData(0, 0, img.width, img.height).data; };
  const [p, q] = await Promise.all([load(${js(a)}), load(${js(b)})]);
  const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  let max = 0; for (let i = 0; i < p.length; i += 4) max = Math.max(max, Math.abs(lum(p, i) - lum(q, i)));
  return +max.toFixed(1);
})()`);

/** The spread of luminance inside a box of a capture: a drawn frame of the test clip is far from flat. */
const spread = (png, r) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
  const r = ${js(r)}; const d = x.getImageData(Math.round(r.x + 4), Math.round(r.y + 4), Math.max(1, Math.round(r.width - 8)), Math.max(1, Math.round(r.height - 8))).data;
  let n = 0, s = 0, s2 = 0; for (let i = 0; i < d.length; i += 16) { const v = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++; s += v; s2 += v * v; }
  const mean = s / n; return { mean: +mean.toFixed(1), sd: +Math.sqrt(Math.max(0, s2 / n - mean * mean)).toFixed(1) };
})()`);

/** The theme's canvas as the screen draws it: resolved through a 2D canvas, since it computes to oklch(). */
const canvasRgb = () => ev(`(() => { const p = document.createElement("div"); p.style.background = "var(--canvas)"; document.body.append(p);
  const c = getComputedStyle(p).backgroundColor; p.remove();
  const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);

/** The panes' sheet as drawn (`.main::after`), against the viewer's own box. */
const sheet = () => ev(`(() => {
  const m = document.querySelector(".main"), r = m.getBoundingClientRect(), a = getComputedStyle(m, "::after"), b = getComputedStyle(m, "::before");
  const px = (v) => parseFloat(v) || 0;
  const v = document.querySelector(".media-viewer")?.getBoundingClientRect() ?? null;
  return { rimRight: +(r.right - px(a.right)).toFixed(1), rimBottom: +(r.bottom - px(a.bottom)).toFixed(1), groundRight: +(r.right - px(b.right)).toFixed(1),
    ground: b.backgroundColor, viewer: v && { x: +v.x.toFixed(1), right: +v.right.toFixed(1), bottom: +v.bottom.toFixed(1) } };
})()`);

const look = async (l) => {
  await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(l.mode)}, ${js(l.theme)}); await s.setThemePref(${js(l.mode)});
    await s.setBackground(${js(l.background)}); await s.setPaneAlpha(${l.paneAlpha}); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
  await sleep(900);
};
const click = (label) => ev(`(() => { const b = document.querySelector('[aria-label=${js(label)}]'); b?.click(); return !!b; })()`);
const panelPlace = () => ev(`document.querySelector(".panehost")?.dataset.panel ?? null`);
const folded = () => ev(`document.querySelector(".app").matches("[data-sidebar-folded], [data-sidebar-collapsed]")`);

/** Every frame from the call on: whether the viewer is up, whether the frame is one sheet, and the video's box. */
const watchFrames = () => ev(`(() => {
  const log = window.__frames = [];
  const tick = () => {
    const v = document.querySelector(".main > .media-viewer"), p = document.querySelector(".media-viewer .video-player");
    const r = p?.getBoundingClientRect();
    log.push({ t: Math.round(performance.now()), viewer: !!v, one: document.body.hasAttribute("data-media-viewer"),
      panes: getComputedStyle(document.querySelector(".panehost") ?? document.body).visibility,
      playing: document.querySelector(".media-viewer video")?.paused === false,
      // The player as seen: a box laid out while it is not shown has not been painted.
      player: r && r.width > 0 && getComputedStyle(p).opacity !== "0" ? [Math.round(r.width), Math.round(r.height)] : null });
    if (log.length < 600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick); return true; })()`);
const frames = () => ev(`window.__frames ?? []`);

/** The fixtures, in the scratch home: a picture drawn here, the clip and the sound, a one-page PDF, a guide. */
async function fixtures() {
  const files = {};
  const card = await ev(`(() => { const c = document.createElement("canvas"); c.width = 960; c.height = 600; const x = c.getContext("2d");
    const cols = ["#e8e8e8", "#e6d23a", "#3ad6e6", "#3ae66a", "#d63ae6", "#e63a3a", "#3a5ae6"];
    cols.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * c.width / cols.length, 0, c.width / cols.length + 1, 450); });
    x.fillStyle = "#202020"; x.fillRect(0, 450, 960, 150); x.fillStyle = "#ffffff"; x.font = "600 56px sans-serif"; x.fillText("Test card", 340, 545);
    return c.toDataURL("image/png").split(",")[1]; })()`);
  files.image = path.join(app.home, "test-card.png");
  fs.writeFileSync(files.image, Buffer.from(card, "base64"));
  files.video = path.join(app.home, "clip.mp4");
  fs.copyFileSync(path.join(FIXTURES, "clip.mp4"), files.video);
  files.audio = path.join(app.home, "tone.m4a");
  fs.copyFileSync(path.join(FIXTURES, "tone.m4a"), files.audio);
  // A PDF by hand: one US-letter page with a title, its xref offsets counted as it is written.
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const text = "BT /F1 28 Tf 72 700 Td (A one-page PDF) Tj ET BT /F1 14 Tf 72 660 Td (Opened in the viewer over a split frame.) Tj ET";
  objs[3] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  let pdf = "%PDF-1.4\n"; const at = [];
  objs.forEach((o, i) => { at.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  files.pdf = path.join(app.home, "one-page.pdf");
  fs.writeFileSync(files.pdf, pdf);
  files.guide = path.join(app.home, "study-guide.html");
  fs.writeFileSync(files.guide, `<!doctype html><html><head><meta charset="utf-8"><title>Study guide</title></head><body>
<h1>Study guide</h1><p>A page of HTML on the viewer's stage, rendered as the documents pane frames one.</p>
<h2>Key ideas</h2><ul><li>One sheet with one rim</li><li>The stage on the theme's canvas</li></ul></body></html>`);
  return files;
}

const LAYOUTS = ["one", "split", "panel"];
const KINDS = ["image", "video", "audio", "pdf", "guide"];
async function arrange(layout) {
  // Back to one chat, the panel put away; then the layout asked for.
  for (let i = 0; i < 3 && (await ev(`document.querySelectorAll(".panehost .view-main .panel:not([data-tabbed])").length`)) > 1; i++) {
    await ev(`(async () => { await ${S}.closeInPane(); return true; })()`);
    await sleep(700);
  }
  if ((await panelPlace()) === "beside") { await click("Hide side panel"); await sleep(800); }
  if (layout === "split") { await ev(`(async () => { await ${S}.splitNewSession("row"); return true; })()`); await sleep(1500); }
  if (layout === "panel") {
    if (!(await click("Show side panel"))) await openSideTool(page, null, "Documents");
    await until(async () => (await panelPlace()) === "beside", 15_000, "the panel beside the chat");
    await ev(`(() => { ${S}.resizePanel(0.42, { commit: false }); return true; })()`);
    await sleep(1000);
  }
}

async function opened(kind) {
  const sel = { image: "img.media-viewer-img", video: ".media-viewer video", audio: ".media-viewer audio", pdf: "img.media-viewer-img", guide: ".media-viewer .documents-frame, .media-viewer img.media-viewer-img" }[kind];
  await until(() => ev(`(() => { const e = document.querySelector(${js(sel)}); if (!e) return false;
    if (e instanceof HTMLImageElement) return e.naturalWidth > 0 && !!document.querySelector(".media-viewer-frame")?.style.transform;
    if (e instanceof HTMLVideoElement) return e.readyState >= 2;
    if (e instanceof HTMLMediaElement) return e.readyState >= 1; return true; })()`), 25_000, `the ${kind} in the viewer`);
  await sleep(kind === "guide" ? 1500 : 600);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { ${WIN}.setContentSize(${W}, ${H}); return true; })()`);
  ({ W, H } = await ev(`({ W: innerWidth, H: innerHeight })`));
  console.log(`window ${W}x${H}`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(async () => { try { await window.realm?.motion?.set?.("off"); } catch {} return true; })()`);
  const files = await fixtures();
  // The side panel once, so "Show side panel" has a tab to bring back.
  await openSideTool(page, null, "Documents");
  await until(async () => (await panelPlace()) === "beside", 15_000, "the side panel");
  await sleep(800);

  const LOOKS = [
    { name: "dark", mode: "dark", theme: "rosepine", background: "off", paneAlpha: 60 },
    { name: "light", mode: "light", theme: "one", background: "off", paneAlpha: 60 },
    { name: "see-through", mode: "dark", theme: "rosepine", background: "wave", paneAlpha: 0 },
  ];
  for (const l of LOOKS) {
    await look(l);
    for (const layout of LAYOUTS) {
      await arrange(layout);
      for (const side of ["open", "collapsed"]) {
        if ((await folded()) !== (side === "collapsed")) { await ev(`(async () => { await ${S}.toggleSidebar(); return true; })()`); await sleep(900); }
        for (const kind of KINDS) {
          const tag = `${l.name}-${layout}-${side}-${kind}`;
          await desktop("grey");
          await watchFrames();
          await ev(`(() => { const s = ${STORE}; s.getState().openViewer({ files: [{ path: ${js(files[kind])} }], spaceId: s.getState().activeSpaceId }); return true; })()`);
          await opened(kind);
          const first = (await frames()).find((f) => f.viewer);
          row(`${tag}: opening, the viewer's first frame has the frame's one sheet and the panes hidden`, !!first && first.one && first.panes === "hidden", first);
          await stub();
          const canvas = await canvasRgb();
          // The dots on a picture's canvas are its own; off for the scan, so only the frame is measured.
          await ev(`(() => { const st = document.createElement("style"); st.id = "no-dots"; st.textContent = ":root { --viewer-dot: transparent !important; }"; document.head.append(st); return true; })()`);
          // The clip's own opening frame, not its poster: QuickLook's poster is a frame of the test pattern,
          // shown until the clip plays, and it lands a moment after the player does.
          if (kind === "video") {
            const video = `document.querySelector(".media-viewer video")`;
            await until(() => ev(`${video}.hasAttribute("poster")`), 8_000, "the clip's poster").catch(() => {});
            // preload="metadata" decodes no frame of its own, so without the poster the player is empty until
            // a seek asks for one; wait for that frame to be on screen.
            await ev(`new Promise((done) => { const v = ${video}; v.removeAttribute("poster");
              v.requestVideoFrameCallback(() => done(true)); setTimeout(() => done(false), 5000); v.currentTime = 0; })`);
            await sleep(400);
            if (await ev(`${video}.hasAttribute("poster")`)) throw new Error(`${tag}: the clip's poster came back over its opening frame`);
          }
          await sleep(150);
          const png = await shoot();
          const v = await rectOf(`document.querySelector(".media-viewer")`);
          const head = await rectOf(`document.querySelector(".media-viewer-head")`);
          const lines = [{ name: "head", y: head.y + 4, x0: v.x + 12, x1: v.right - 12 }];
          const stageY = head.bottom + 3;
          const clip = kind === "video" ? await ev(`(() => { const p = document.querySelector(".media-viewer .video-player"); if (!p) return null; const r = p.getBoundingClientRect();
            return { x: r.x, right: r.right, y: r.y, bottom: r.bottom, corner: parseFloat(getComputedStyle(p).borderTopLeftRadius) || 0 }; })()`) : null;
          if (clip && clip.y <= stageY && stageY < clip.bottom) {
            // The clip's corners blend it with the canvas: the columns they round are left out.
            const inset = Math.ceil(clip.corner) + 1;
            lines.push({ name: "stage", y: stageY, x0: v.x + 12, x1: clip.x - 1 },
              { name: "stage, across the clip", y: stageY, x0: clip.x + inset, x1: clip.right - inset, rgb: CLIP_RGB, tol: CLIP_TOL },
              { name: "stage, after the clip", y: stageY, x0: clip.right + 1, x1: v.right - 12 });
          } else if (kind !== "guide") lines.push({ name: "stage", y: stageY, x0: v.x + 12, x1: v.right - 12 });
          const scanned = await scan(png, lines, canvas);
          const sh = await sheet();
          row(`${tag}: the sheet's rim and ground end where the viewer does, on the canvas`,
            !!sh.viewer && Math.abs(sh.rimRight - sh.viewer.right) <= 1.5 && Math.abs(sh.groundRight - sh.viewer.right) <= 1.5 && Math.abs(sh.rimBottom - sh.viewer.bottom) <= 1.5, sh);
          row(`${tag}: no rim, strip or window inside the viewer along the head${kind === "guide" ? "" : " and the stage's top"}`, scanned.every((s) => s.pass), { canvas, scanned });
          await ev(`document.getElementById("no-dots")?.remove() ?? true`);
          await sleep(100);
          fs.writeFileSync(path.join(OUT, `${tag}.png`), Buffer.from(await shoot(), "base64"));

          // Opaque: a patch of the stage under the head, at two stripe positions.
          // Beside the file, at the stage's left: a video's own frames would move between the two captures.
          const patch = { x: v.x + 12, y: head.bottom + 24, width: 64, height: 64 };
          await desktop("stripes", false); await sleep(200); const a = await shoot(null, patch);
          await desktop("stripes", true); await sleep(200); const b = await shoot(null, patch);
          await desktop("grey");
          const moved = await diff(a, b);
          row(`${tag}: the stage under the head is opaque (reads the same over two stripe positions)`, moved <= 2, { maxDelta: moved, patch });

          if (kind === "video") {
            await ev(`(async () => { const v = document.querySelector(".media-viewer video"); v.muted = true; v.currentTime = 0; await v.play().catch(() => {}); return true; })()`);
            await sleep(1200);
            const play = await ev(`(() => { const v = document.querySelector(".media-viewer video"); const q = v.getVideoPlaybackQuality?.();
              return { paused: v.paused, time: +v.currentTime.toFixed(2), readyState: v.readyState, size: [v.videoWidth, v.videoHeight], decoded: q?.totalVideoFrames ?? null, dropped: q?.droppedVideoFrames ?? null }; })()`);
            await ev(`(() => { const v = document.querySelector(".media-viewer video"); v.pause(); v.currentTime = 1; return true; })()`);
            await sleep(500);
            const vr = await rectOf(`document.querySelector(".media-viewer video")`);
            const still = await shoot(`${tag}-paused-1s.png`);
            const drawn = vr ? await spread(still, vr) : null;
            const log = await frames();
            const steps = log.filter((f, i) => f.player && (i === 0 || !log[i - 1].player || log[i - 1].player.join() !== f.player.join())).map((f) => ({ t: f.t - log[0].t, size: f.player.join("x"), playing: f.playing }));
            row(`${tag}: the player keeps one size from its first frame through playing`, steps.length === 1, { steps, play });
            const shown = await ev(`(() => { const v = document.querySelector(".media-viewer video"); return { visibility: getComputedStyle(v).visibility, opacity: getComputedStyle(v).opacity }; })()`);
            row(`${tag}: the clip's picture is drawn in the player (paused at 1 s)`, !!drawn && drawn.sd >= 40 && shown.visibility === "visible", { drawn, shown, video: vr, play });
          }
          if (kind === "audio") {
            const name = await ev(`(() => { const n = document.querySelector(".media-viewer .media-audio-name"); return n ? { text: n.textContent, scrollWidth: n.scrollWidth, clientWidth: n.clientWidth } : null; })()`);
            row(`${tag}: the sound's whole name shows`, !!name && name.scrollWidth <= name.clientWidth, name);
          }
          if (kind === "video" || kind === "audio") {
            // A click on the stage beside the clip, inside the player and outside the media's own box, closes the viewer.
            const media = kind === "video" ? ".media-viewer .video-player" : ".media-viewer .media-audio";
            const spot = await ev(`(() => { const P = document.querySelector(".media-viewer-player")?.getBoundingClientRect(), M = document.querySelector(${js(media)})?.getBoundingClientRect();
              if (!P || !M) return null; const g = 6;
              if (M.left - P.left > 2 * g) return { x: (P.left + M.left) / 2, y: (M.top + M.bottom) / 2 };
              if (P.right - M.right > 2 * g) return { x: (M.right + P.right) / 2, y: (M.top + M.bottom) / 2 };
              if (M.top - P.top > 2 * g) return { x: (M.left + M.right) / 2, y: (P.top + M.top) / 2 };
              if (P.bottom - M.bottom > 2 * g) return { x: (M.left + M.right) / 2, y: (M.bottom + P.bottom) / 2 };
              return null; })()`);
            let gone = false;
            if (spot) {
              for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: spot.x, y: spot.y, button: "left", clickCount: 1 });
              gone = await until(() => ev(`!document.querySelector(".media-viewer")`), 3_000, "the viewer closed by a click beside the clip").then(() => true, () => false);
            }
            row(`${tag}: a click on the stage beside the clip closes the viewer`, gone, { spot });
            if (gone) {
              await ev(`(() => { const s = ${STORE}; s.getState().openViewer({ files: [{ path: ${js(files[kind])} }], spaceId: s.getState().activeSpaceId }); return true; })()`);
              await opened(kind);
            }
          }
          // Closing: the first frame without the viewer is the split again.
          await watchFrames();
          await ev(`(() => { ${S}.closeViewer(); return true; })()`);
          await until(() => ev(`!document.querySelector(".media-viewer")`), 5_000, "the viewer closed");
          await sleep(300);
          const closed = (await frames()).find((f) => !f.viewer);
          row(`${tag}: closing, the first frame without the viewer has the panes back`, !!closed && !closed.one && closed.panes === "visible", closed);
        }
        const openLog = rows.filter((r) => r.name.startsWith(`${l.name}-${layout}-${side}`));
        console.log(`${l.name} ${layout} ${side}: ${openLog.filter((r) => r.pass).length}/${openLog.filter((r) => r.pass !== null).length}`);
      }
    }

    // The other full-window surfaces over the panel: the quick chat, Settings and the Library.
    await arrange("panel");
    if (await folded()) { await ev(`(async () => { await ${S}.toggleSidebar(); return true; })()`); await sleep(900); }
    await desktop("grey");
    for (const [name, open, close, sel] of [
      ["settings", `${S}.openSettingsPage()`, `${S}.closePageOverlay()`, ".page-overlay"],
      ["library", `${S}.openDestinationPage("library-page")`, `${S}.closePageOverlay()`, ".page-overlay"],
      ["quick-chat", `${S}.openQuickChat()`, `${S}.closeQuickChat()`, ".quick-chat"],
    ]) {
      await ev(`(async () => { await ${open}; return true; })()`).catch((e) => row(`${l.name} ${name} opens`, false, String(e)));
      const there = await until(() => ev(`!!document.querySelector(${js(sel)})`), 10_000, name).then(() => true, () => false);
      await sleep(1300);
      await stub();
      fs.writeFileSync(path.join(OUT, `${l.name}-surface-${name}.png`), Buffer.from(await shoot(), "base64"));
      const sh = await sheet();
      const box = await rectOf(`document.querySelector(${js(sel)})`);
      console.log(`SURFACE ${l.name} ${name} ${js({ there, sheet: sh, box })}`);
      if (sel === ".page-overlay") row(`${l.name}: the ${name} page's sheet runs to its edge`, there && !!box && Math.abs(sh.rimRight - box.right) <= 1.5, { sheet: sh, box });
      await ev(`(async () => { await ${close}; return true; })()`).catch(() => {});
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(800);
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
} finally {
  const graded = rows.filter((r) => r.pass !== null);
  console.log(`${graded.filter((r) => r.pass).length}/${graded.length} passed`);
  await app.stop();
}
