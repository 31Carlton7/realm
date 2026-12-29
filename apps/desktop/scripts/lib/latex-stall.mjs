/**
 * What a LaTeX live check prints when the pane does not catch up with a write from outside, so the
 * link that broke can be named: the server's watcher (documents.fileChanged), the pane's buffer (disk
 * against editor text, dirty or in conflict), the paper lookup, the compile sent, its answer, and the
 * state shown.
 *
 * `traceLatexRpc` records, in the page, the calls the pane makes and the events it hears. It is added
 * for every new document as well, so it lasts through a reload.
 */
import fs from "node:fs";
import path from "node:path";

const TRACE = String.raw`(() => {
  if (window.__latexTrace) return true;
  const trace = window.__latexTrace = [];
  const add = (e) => { trace.push({ at: Date.now(), ...e }); if (trace.length > 300) trace.shift(); };
  const ids = new Map();
  const heard = new WeakSet();
  const watched = /^(documents\.(read|write|setTabs|detach|openPath|get)|latex\.(mainFile|compile))$/;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (frame) {
    if (!heard.has(this)) {
      heard.add(this);
      this.addEventListener("message", (m) => {
        let msg; try { msg = JSON.parse(m.data); } catch { return; }
        if (msg.event === "documents.fileChanged") add({ heard: msg.event, path: msg.payload.path, hash: String(msg.payload.hash).slice(0, 8) });
        else if (msg.event === "latex.compiled") add({ heard: msg.event, main: msg.payload.main, state: msg.payload.state });
        else if (msg.event === "documents.openRequested") add({ heard: msg.event, path: msg.payload.path });
        else if (msg.id !== undefined && ids.has(String(msg.id))) {
          const call = ids.get(String(msg.id)); ids.delete(String(msg.id));
          const r = msg.result;
          add({ answer: call, ok: msg.ok, hash: r?.hash ? String(r.hash).slice(0, 8) : undefined, state: r?.state, main: r?.main ?? undefined, err: msg.ok ? undefined : msg.error?.message });
        }
      });
    }
    try {
      const msg = JSON.parse(frame);
      if (watched.test(msg.method)) {
        const p = msg.params ?? {};
        ids.set(String(msg.id), msg.method);
        add({ call: msg.method, path: p.path ?? p.main ?? undefined, tabs: p.openPaths ?? undefined, active: p.activePath ?? undefined });
      }
    } catch {}
    return send.call(this, frame);
  };
  return true;
})()`;

/** Start recording; `c` is the page's CDP connection, `evalIn(c, expr)` the script's own. */
export async function traceLatexRpc(c, evalIn) {
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: TRACE });
  await evalIn(c, TRACE);
}

/**
 * The report, printed as one `STALL` line. `root` is the folder the pane's tab paths are relative to,
 * and `view` the expression for the source's CodeMirror view.
 */
export async function latexStall(c, evalIn, api, { root, view }) {
  const now = Date.now();
  const page = await evalIn(c, `(() => {
    const v = ${view};
    return {
      name: document.querySelector('.documents-pane .documents-name')?.textContent ?? null,
      tab: document.querySelector('.documents-tab[data-active]')?.dataset.path ?? null,
      state: document.querySelector('.documents-state')?.textContent ?? null,
      row: document.querySelector('.latex-view [role=alert]')?.textContent ?? null,
      conflict: !!document.querySelector('.documents-bar.conflict'),
      dots: [...document.querySelectorAll('.documents-dot')].map((d) => d.closest('.documents-tab')?.dataset.path + ':' + d.getAttribute('aria-label')),
      editor: v ? v.state.doc.toString() : null,
      trace: (window.__latexTrace ?? []).slice(-40),
    };
  })()`).catch((e) => ({ error: String(e) }));
  const file = page.tab ? path.resolve(root, page.tab) : null;
  const disk = file && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  let text = null;
  if (page.editor !== undefined) {
    const ed = page.editor;
    const lines = [disk ?? "", ed ?? ""].map((t) => t.split("\n"));
    const at = lines[0].findIndex((l, i) => l !== lines[1][i]);
    text = { file, same: disk === ed, diskLen: disk?.length ?? null, editorLen: ed?.length ?? null,
      firstDiff: disk === ed ? null : { line: at + 1, disk: lines[0][at] ?? null, editor: lines[1][at] ?? null } };
  }
  const ago = (e) => ({ ...e, at: undefined, ago: now - e.at });
  const server = api.events.filter((e) => e.event === "documents.fileChanged" || e.event === "latex.compiled").slice(-12)
    .map((e) => ({ event: e.event, ago: now - e.at, path: e.payload.path, hash: e.payload.hash ? String(e.payload.hash).slice(0, 8) : e.payload.hash,
      main: e.payload.main, state: e.payload.state, error: e.payload.errors?.[0] ? `${e.payload.errors[0].file}:${e.payload.errors[0].line}` : undefined }));
  const { editor: _editor, trace = [], ...shown } = page;
  console.log("STALL " + JSON.stringify({ shown, text, server, pane: trace.map(ago) }));
}
