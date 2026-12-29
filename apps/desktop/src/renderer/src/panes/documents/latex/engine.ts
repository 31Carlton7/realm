import { useSyncExternalStore } from "react";
import type { LatexCompileParams, LatexCompileResult, LatexEngineState, LatexEngineStatus } from "@realm/contracts";
import { rpc } from "../../../rpc/client";

/** The four calls and one event of the server's LaTeX engine (`latex.*`). */
export interface LatexClient {
  status(): Promise<LatexEngineStatus>;
  install(): Promise<LatexEngineStatus>;
  cancelInstall(): Promise<LatexEngineStatus>;
  compile(p: LatexCompileParams): Promise<LatexCompileResult>;
  onChanged(fn: (status: LatexEngineStatus) => void): () => void;
}

function liveClient(): LatexClient {
  const c = rpc();
  return {
    status: () => c.call("latex.status", {}),
    install: () => c.call("latex.install", {}),
    cancelInstall: () => c.call("latex.cancelInstall", {}),
    compile: (p) => c.call("latex.compile", p),
    onChanged: (fn) => c.on("latex.changed", fn),
  };
}

/* One status for the window, read once and then kept by `latex.changed`. Null until the server has
   answered, and for good when it cannot be asked (an older server, or no server at all): a `.tex`
   then opens as the plain text it always did. */
let client: LatexClient | null = null;
let started = false;
let current: LatexEngineStatus | null = null;
const listeners = new Set<() => void>();

function set(status: LatexEngineStatus): void {
  current = status;
  for (const fn of listeners) fn();
}

function start(): void {
  if (started) return;
  started = true;
  try {
    client ??= liveClient();
    client.onChanged(set);
    void client.status().then(set, () => {});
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

export function compileLatex(p: LatexCompileParams): Promise<LatexCompileResult> {
  if (!client) return Promise.reject(new Error("Realm's server cannot make PDFs."));
  return client.compile(p);
}

/** A compile's PDF, as a path inside the builds folder, which the preview server serves under its
 *  `_latex` owner (documents/preview.ts). Null for a path anywhere else. */
export function latexBuildPath(pdfPath: string): string | null {
  const at = pdfPath.replaceAll("\\", "/").lastIndexOf("/latex/builds/");
  return at < 0 ? null : pdfPath.replaceAll("\\", "/").slice(at + "/latex/builds/".length);
}

/** Test seam: a fake server, and a fresh start. */
export function setLatexClient(fake: LatexClient | null): void {
  client = fake;
  started = false;
  current = null;
}
