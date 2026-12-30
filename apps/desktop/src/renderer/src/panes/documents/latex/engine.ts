import { useSyncExternalStore } from "react";
import type { LatexCompileParams, LatexCompileResult, LatexEngineState, LatexEngineStatus, LatexExportPaper, LatexExportPaperParams, LatexMainFile, LatexMainFileParams, LatexNewDocumentParams, LatexPaperFiles, LatexPaperFilesParams, LatexPdfPlace, LatexSourcePlace, LatexSyncToPdfParams, LatexSyncToSourceParams } from "@realm/contracts";
import { rpc } from "../../../rpc/client";

/** The four calls and two events of the server's LaTeX engine (`latex.*`). */
export interface LatexClient {
  status(): Promise<LatexEngineStatus>;
  install(): Promise<LatexEngineStatus>;
  cancelInstall(): Promise<LatexEngineStatus>;
  compile(p: LatexCompileParams): Promise<LatexCompileResult>;
  mainFile(p: LatexMainFileParams): Promise<LatexMainFile | null>;
  syncToPdf(p: LatexSyncToPdfParams): Promise<LatexPdfPlace | null>;
  syncToSource(p: LatexSyncToSourceParams): Promise<LatexSourcePlace | null>;
  /** Optional so a fake server for the compile alone need not answer it. */
  paperFiles?(p: LatexPaperFilesParams): Promise<LatexPaperFiles>;
  newDocument?(p: LatexNewDocumentParams): Promise<{ path: string }>;
  exportPaper?(p: LatexExportPaperParams): Promise<LatexExportPaper>;
  onChanged(fn: (status: LatexEngineStatus) => void): () => void;
  /** Every compile that finished, whoever asked for it. */
  onCompiled(fn: (result: LatexCompileResult) => void): () => void;
  /** Each time the connection to the server comes back. */
  onReconnected(fn: () => void): () => void;
}

function liveClient(): LatexClient {
  const c = rpc();
  return {
    status: () => c.call("latex.status", {}),
    install: () => c.call("latex.install", {}),
    cancelInstall: () => c.call("latex.cancelInstall", {}),
    compile: (p) => c.call("latex.compile", p),
    mainFile: (p) => c.call("latex.mainFile", p),
    syncToPdf: (p) => c.call("latex.syncToPdf", p),
    syncToSource: (p) => c.call("latex.syncToSource", p),
    paperFiles: (p) => c.call("latex.paperFiles", p),
    newDocument: (p) => c.call("latex.newDocument", p),
    exportPaper: (p) => c.call("latex.exportPaper", p),
    onChanged: (fn) => c.on("latex.changed", fn),
    onCompiled: (fn) => c.on("latex.compiled", fn),
    onReconnected: (fn) => c.onStatusChange((state) => { if (state === "connected") fn(); }),
  };
}

/* One status for the window, kept by `latex.changed` and read again each time the connection comes
   back, since an event sent while it was down is lost. Null until the server has answered, and for
   as long as it cannot (an older server, or no server at all): a `.tex` then opens as the plain text
   it always did. */
let client: LatexClient | null = null;
let started = false;
let current: LatexEngineStatus | null = null;
/** Counts events and status reads, so a read is applied only when nothing newer came after it
 *  started: neither an event nor a later read (a reconnect's, answered before the first). */
let latest = 0;
const listeners = new Set<() => void>();

function set(status: LatexEngineStatus): void {
  current = status;
  for (const fn of listeners) fn();
}

function read(c: LatexClient): void {
  const mine = ++latest;
  void c.status().then((status) => { if (latest === mine) set(status); }, () => {});
}

function start(): void {
  if (started) return;
  started = true;
  try {
    const c = client ??= liveClient();
    c.onChanged((status) => { latest++; set(status); });
    c.onReconnected(() => read(c));
    read(c);
  } catch {
    client = null;
  }
}

function subscribe(fn: () => void): () => void {
  start();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const off = () => () => {};

/** The engine's state alone, for whoever only decides WHAT to show. It changes a handful of times per
 *  install, so a download's progress never re-renders the documents pane. */
export function useLatexEngineState(enabled: boolean): LatexEngineState | null {
  return useSyncExternalStore(enabled ? subscribe : off, () => (enabled ? current?.state ?? null : null));
}

/** The whole status, progress included, for the first-use screen. */
export function useLatexEngine(): LatexEngineStatus | null {
  return useSyncExternalStore(subscribe, () => current);
}

/* What the two calls answer is not kept: the server publishes every change as `latex.changed`, and
   a reply can arrive after the event it predates. Cancel answers "installing" while the abort is
   still settling, and kept, that reply would cover the "missing" that already came. */

/** Starts the download. Nothing else in the renderer does. */
export async function installLatex(): Promise<void> {
  if (client) await client.install();
}

export async function cancelLatexInstall(): Promise<void> {
  if (client) await client.cancelInstall();
}

/** One compile runs per project, and a newer one asked for by another pane or an agent stops this one:
 *  the answer is then the newer one's. The server publishes every compile that finishes, but an answer
 *  sent while the connection was down is lost, so a reconnect asks again. `signal` ends the wait when
 *  the pane no longer wants the answer, and the promise then never settles. */
export async function compileLatex(p: LatexCompileParams, signal?: AbortSignal): Promise<LatexCompileResult> {
  const c = client;
  if (!c) throw new Error("Realm's server cannot make PDFs.");
  const result = await c.compile(p);
  if (result.state !== "superseded") return result;
  return new Promise((resolve, reject) => {
    const stop = () => {
      offCompiled();
      offReconnected();
      signal?.removeEventListener("abort", stop);
    };
    const offCompiled = c.onCompiled((newer) => {
      if (newer.project !== result.project || newer.main !== result.main) return;
      stop();
      resolve(newer);
    });
    const offReconnected = c.onReconnected(() => {
      stop();
      compileLatex(p, signal).then(resolve, reject);
    });
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop);
  });
}

/** The paper `p.path` is part of, or null when none was found or there is no server: the file is then
 *  compiled alone. Throws when the call itself failed (a dropped connection, an older server). */
export async function findLatexMain(p: LatexMainFileParams): Promise<LatexMainFile | null> {
  return client ? client.mainFile(p) : null;
}

/** Where a source line is in the paper's last good PDF. Null for no place, a server that could not be
 *  asked, or one too old to know the call: a jump never fails louder than doing nothing. */
export async function latexToPdf(p: LatexSyncToPdfParams): Promise<LatexPdfPlace | null> {
  return client ? client.syncToPdf(p).catch(() => null) : null;
}

/** The source line under a point of the paper's last good PDF, or null as `latexToPdf` is. */
export async function latexToSource(p: LatexSyncToSourceParams): Promise<LatexSourcePlace | null> {
  return client ? client.syncToSource(p).catch(() => null) : null;
}

/** The paper's files and outline as on disk, or null when the server could not say. */
export async function latexPaperFiles(p: LatexPaperFilesParams): Promise<LatexPaperFiles | null> {
  return client?.paperFiles ? client.paperFiles(p).catch(() => null) : null;
}

/** Makes a paper from a template and opens it in the pane; throws what the server said when it could
 *  not. Asked from the New menu too, where no `.tex` may have started the client yet. */
export async function newLatexDocument(p: LatexNewDocumentParams): Promise<{ path: string }> {
  const c = client ??= liveClient();
  if (!c.newDocument) throw new Error("This version of Realm's server cannot make LaTeX documents.");
  return c.newDocument(p);
}

/** The paper as a ZIP in its build folder, for the save dialog; throws what the server said. */
export async function exportLatexPaper(p: LatexExportPaperParams): Promise<LatexExportPaper> {
  const c = client ??= liveClient();
  if (!c.exportPaper) throw new Error("This version of Realm's server cannot export a paper.");
  return c.exportPaper(p);
}

/** Each time the connection to the server comes back. */
export function onLatexReconnected(fn: () => void): () => void {
  return client ? client.onReconnected(fn) : () => {};
}

/** A compile's PDF, as a path inside the builds folder, which the preview server serves under its
 *  `_latex` owner (documents/preview.ts). Null for a path anywhere else. */
export function latexBuildPath(pdfPath: string): string | null {
  const path = pdfPath.replaceAll("\\", "/");
  const at = path.lastIndexOf("/latex/builds/");
  return at < 0 ? null : path.slice(at + "/latex/builds/".length);
}

/** Test seam: a fake server, and a fresh start. */
export function setLatexClient(fake: LatexClient | null): void {
  client = fake;
  started = false;
  current = null;
  latest = 0;
}
