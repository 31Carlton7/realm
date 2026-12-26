/**
 * Live check: a file an agent rewrites shows its new version where it is open, without reopening it
 * (run with: pnpm build && node apps/desktop/scripts/docs-live-reload-live.mjs)
 *
 * The report was "whenever files are updated by an agent, they need to show the latest version in the
 * panel without having to close and reopen". Boots the BUILT app on a scratch home with the scripted
 * agent (nothing billed; the first-run Ready draft is never sent), opens a Markdown file, a code file,
 * a picture and a PDF in the Documents pane, then rewrites each on disk the three ways agent tools do:
 *
 *   - in place (`cat > f`, an editor's plain save, `sed -i` on most systems),
 *   - by atomic rename (a temp file renamed over it: Claude Code's Write, most editors),
 *   - by delete and recreate (`rm f && …`, a regenerated build output).
 *
 * After each, the new version must be on screen with nothing reopened. The picture and the PDF are past
 * the 2 MB text ceiling, which is how real screenshots and PDFs are: those were never reported. Then the
 * same for the full-window viewer a session's "files made" links open, which only looked at the disk
 * when its own chat turn ended. It also checks the scroll stays where the reader was, and that typing
 * not yet saved survives an agent's write (the pane's conflict bar, not an overwrite).
 *
 * Screenshots and results.json go to LIVE_OUT_DIR (default: $TMPDIR/realm-docs-live-reload).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { randomBytes } from "node:crypto";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-docs-live-reload");
fs.mkdirSync(OUT, { recursive: true });
/** How long a rewrite may take to reach the screen. The target is about a second; this is the line
 *  past which it counts as not live, on a Mac that may be badly overloaded. */
const LIVE_MS = 4000;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

// ---- files an agent would write --------------------------------------------------------------------

/** A PNG of random pixels: incompressible, so it is past the text ceiling, and its size names the version. */
function noisePng(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const rows = [];
  for (let y = 0; y < h; y++) rows.push(Buffer.concat([Buffer.from([0]), randomBytes(w * 3)]));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

/** A one-page PDF that says `text`, padded past the text ceiling with an unreferenced binary stream. */
function paddedPdf(text) {
  const content = `BT /F1 28 Tf 72 700 Td (${text}) Tj ET`;
  const pad = randomBytes(2.2 * 1024 * 1024);
  const objs = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"),
    Buffer.from(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.concat([Buffer.from(`<< /Length ${pad.length} >>\nstream\n`), pad, Buffer.from("\nendstream")]),
  ];
  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [];
  let at = parts[0].length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    offsets.push(at); at += b.length; parts.push(b);
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const markdown = (n) => [`# Report v${n}`, "", `marker-md-${n}`, "", ...Array.from({ length: 160 }, (_, i) => `Paragraph ${i + 1} of the report, long enough to need a scroll.`), ""].join("\n\n");
const code = (n) => [`// marker-code-${n}`, `export const version = ${n};`, ...Array.from({ length: 160 }, (_, i) => `export const line${i} = ${i};`), ""].join("\n");
/** Version n of the picture: its size is how the screen says which one it drew. */
const PICTURE_SIZES = [[1000, 800], [1100, 760], [960, 900], [1200, 700]];

const WAYS = {
  "in place": (file, data) => fs.writeFileSync(file, data),
  "atomic rename": (file, data) => {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}`);
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  },
  "delete and recreate": async (file, data) => { fs.unlinkSync(file); await sleep(60); fs.writeFileSync(file, data); },
};

// ---- the app ---------------------------------------------------------------------------------------

const app = await launchLiveApp({
  name: "docs-live-reload", timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = el && Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = k ? el[k] : null; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready, close: () => ws.close(),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

/** Stills are posted: the greeting's name (the Mac's account) comes off, and any address reads as a stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^(Good (?:morning|afternoon|evening)), [^\\u2014]+ \\u2014 /, "$1 \\u2014 ").replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com");
  return true; })()`);

const shot = async (name) => {
  await stub();
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
};

/** Wait for `probe` (a page expression) to return something `ok` accepts; the time it took, or null. */
async function seen(probe, ok, ms = LIVE_MS) {
  const t0 = Date.now();
  for (;;) {
    const v = await ev(probe).catch(() => null);
    if (ok(v)) return { ms: Date.now() - t0, v };
    if (Date.now() - t0 > ms) return { ms: null, v };
    await sleep(50);
  }
}

/** The scroller an element sits in. */
const SCROLLER = (sel) => `(() => { let e = document.querySelector(${js(sel)});
  for (; e; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1) return e; } return null; })()`;

let api = null;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await setupLiveSpace(page, "Reload");
  // The Ready draft goes to a real agent; the window is let out of first run without it.
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  await ev(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);

  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const dir = path.join(space.folderPath, "out");
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    md: path.join(dir, "report.md"), code: path.join(dir, "chart.ts"),
    picture: path.join(dir, "screenshot.png"), pdf: path.join(dir, "summary.pdf"),
  };
  const version = (kind, n) => kind === "md" ? markdown(n) : kind === "code" ? code(n)
    : kind === "picture" ? noisePng(...PICTURE_SIZES[n]) : paddedPdf(`marker-pdf-${n}`);
  for (const kind of Object.keys(files)) fs.writeFileSync(files[kind], version(kind, 0));
  row("the picture and the PDF are past the 2 MB text ceiling", fs.statSync(files.picture).size > 2 * 1024 * 1024 && fs.statSync(files.pdf).size > 2 * 1024 * 1024,
    { picture: fs.statSync(files.picture).size, pdf: fs.statSync(files.pdf).size });

  // ---- the Documents pane ----------------------------------------------------------------------------
  const PANE = ".documents-pane";
  const paneProbe = {
    md: `document.querySelector('${PANE} .ProseMirror')?.textContent ?? null`,
    code: `document.querySelector('${PANE} .cm-content')?.textContent ?? null`,
    picture: `(() => { const i = document.querySelector('${PANE} img.media-viewer-img'); return i && i.complete && i.naturalWidth > 0 ? i.naturalWidth + 'x' + i.naturalHeight : null; })()`,
    pdf: `document.querySelector('${PANE} .pdf-text')?.textContent ?? null`,
  };
  const shows = (kind, n) => (v) => typeof v === "string" && (kind === "picture" ? v === PICTURE_SIZES[n].join("x") : v.includes(`marker-${kind}-${n}`));

  for (const kind of Object.keys(files)) {
    await api.call("documents.openPath", { spaceId: space.id, path: files[kind] });
    const first = await seen(paneProbe[kind], shows(kind, 0), 30_000);
    row(`pane: ${kind} opens`, first.ms !== null, first.v?.slice?.(0, 60) ?? first.v);
    if (first.ms === null) continue;
    let scroller = null;
    if (kind === "md" || kind === "code") {
      // Scroll the reader into the middle; a reload must leave them there.
      const sel = kind === "md" ? `${PANE} .ProseMirror` : `${PANE} .cm-content`;
      scroller = SCROLLER(sel);
      await ev(`(() => { const s = ${scroller}; if (s) s.scrollTop = Math.round(s.scrollHeight / 3); return true; })()`);
      await sleep(300);
    }
    let n = 0;
    for (const [way, write] of Object.entries(WAYS)) {
      n += 1;
      const before = scroller ? await ev(`${scroller}?.scrollTop ?? null`) : null;
      await write(files[kind], version(kind, n));
      const got = await seen(paneProbe[kind], shows(kind, n));
      row(`pane: ${kind} shows the rewrite ${way}, without reopening`, got.ms !== null, { ms: got.ms, saw: got.v?.slice?.(0, 40) ?? got.v });
      if (scroller && got.ms !== null) {
        await sleep(300);
        const after = await ev(`${scroller}?.scrollTop ?? null`);
        row(`pane: ${kind} keeps its scroll through the rewrite ${way}`, before !== null && after !== null && Math.abs(after - before) < 120, { before, after });
      }
    }
    // Back to the top for the picture, so it shows which version is on screen.
    if (scroller) { await ev(`(() => { const s = ${scroller}; if (s) s.scrollTop = 0; return true; })()`); await sleep(300); }
    await shot(`pane-${kind}`);
  }

  // Typing not yet written survives an agent's write: the conflict bar, not an overwrite.
  await api.call("documents.openPath", { spaceId: space.id, path: files.md });
  await seen(paneProbe.md, shows("md", 3), 10_000);
  await ev(`(() => { const pm = document.querySelector('${PANE} .ProseMirror'); pm.focus();
    const sel = getSelection(); const p = pm.querySelector('p'); sel.selectAllChildren(p); sel.collapseToEnd(); return true; })()`);
  await page.send("Input.insertText", { text: " PERSON-TYPED" });
  WAYS["atomic rename"](files.md, markdown(4));
  const kept = await seen(`(() => ({ text: document.querySelector('${PANE} .ProseMirror')?.textContent ?? '', bar: !!document.querySelector('${PANE} .documents-bar.conflict') }))()`,
    (v) => v?.bar === true, 6000);
  row("pane: typing not yet saved stays, and the conflict bar asks", kept.ms !== null && kept.v.text.includes("PERSON-TYPED"), { ms: kept.ms, bar: kept.v?.bar, typed: kept.v?.text.includes("PERSON-TYPED") });
  row("pane: the agent's write is not lost either", fs.readFileSync(files.md, "utf8").includes("marker-md-4"), null);
  await shot("pane-md-conflict");

  // ---- the full-window viewer (a session's "files made") -----------------------------------------------
  const VIEW = ".media-viewer";
  const viewProbe = {
    md: `document.querySelector('${VIEW} .viewer-md')?.textContent ?? null`,
    code: `document.querySelector('${VIEW} .cm-content')?.textContent ?? null`,
    picture: `(() => { const i = document.querySelector('${VIEW} img.media-viewer-img'); return i && i.complete && i.naturalWidth > 0 ? i.naturalWidth + 'x' + i.naturalHeight : null; })()`,
  };
  for (const kind of ["md", "code", "picture"]) {
    // A fresh file per kind, so the pane's tab behind the viewer is not what is measured.
    const file = path.join(dir, `made-${path.basename(files[kind])}`);
    fs.writeFileSync(file, version(kind, 0));
    await ev(`(() => { const s = ${STORE}; s.getState().openViewer({ files: [{ path: ${js(file)} }], spaceId: s.getState().activeSpaceId }); return true; })()`);
    const first = await seen(viewProbe[kind], shows(kind, 0), 30_000);
    row(`viewer: ${kind} opens`, first.ms !== null, first.v?.slice?.(0, 60) ?? first.v);
    if (first.ms === null) { await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`); continue; }
    let scroller = null;
    if (kind === "md" || kind === "code") {
      scroller = SCROLLER(kind === "md" ? `${VIEW} .viewer-md` : `${VIEW} .cm-content`);
      await ev(`(() => { const s = ${scroller}; if (s) s.scrollTop = Math.round(s.scrollHeight / 3); return true; })()`);
      await sleep(300);
    }
    let n = 0;
    for (const [way, write] of Object.entries(WAYS)) {
      n += 1;
      const before = scroller ? await ev(`${scroller}?.scrollTop ?? null`) : null;
      await write(file, version(kind, n));
      const got = await seen(viewProbe[kind], shows(kind, n));
      row(`viewer: ${kind} shows the rewrite ${way}, without reopening`, got.ms !== null, { ms: got.ms, saw: got.v?.slice?.(0, 40) ?? got.v });
      if (scroller && got.ms !== null) {
        await sleep(300);
        const after = await ev(`${scroller}?.scrollTop ?? null`);
        row(`viewer: ${kind} keeps its scroll through the rewrite ${way}`, before !== null && after !== null && Math.abs(after - before) < 120, { before, after });
      }
    }
    if (scroller) { await ev(`(() => { const s = ${scroller}; if (s) s.scrollTop = 0; return true; })()`); await sleep(300); }
    await shot(`viewer-${kind}`);
    await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`);
    await sleep(300);
  }
} catch (e) {
  row("the check ran to the end", false, String(e?.stack ?? e));
  await shot("error").catch(() => {});
} finally {
  api?.close();
  await app.stop();
}
console.log(`results: ${path.join(OUT, "results.json")}`);
