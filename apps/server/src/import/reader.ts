import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { ImportSource } from "@realm/contracts";
import type { PreparedEvent } from "../store/event-payload";
import { findSessions, scanSession, streamTranscriptBatches, type FoundSession, type ScannedSession, type TranscriptChunk } from "./discover";
import type { ImportRoots } from "./sources";
import type { InitialMeta, TranscriptMeta } from "./transcript";

/**
 * Scan and import transcript reading, off the server's thread.
 *
 * A first launch on a Mac with a long history reads gigabytes, and parsed or compressed on the
 * thread that answers every request, each file held it for as long as the file took. The build puts
 * `import-reader.js` beside the server, and each scan or import starts a thread there and stops it
 * when done, cancelled or abandoned. Run from source (the tests) there is no such file, and the
 * same reading happens here, yielding to the event loop between files or batches.
 */
export type ScanJob = { kind?: "scan"; roots: ImportRoots; sources?: ImportSource[]; now: number };
export type ImportJob = {
  kind: "import";
  sessions: FoundSession[];
  now: number;
  batchEvents?: number;
  batchBytes?: number;
  inFlightMax?: number;
};
export type WorkerJob = ScanJob | ImportJob;

export type ImportStreamItem = { index: number; chunk: TranscriptChunk };

type WirePreparedEvent = Omit<PreparedEvent, "payload"> & (
  | { payload: string }
  | { payload: null; blobOffset: number; blobLength: number }
);

export type WireImportChunk =
  | { kind: "unreadable"; index: number }
  | { kind: "complete"; index: number; meta: TranscriptMeta; events: WirePreparedEvent[]; blobs: ArrayBuffer | null }
  | { kind: "batch"; index: number; first: true; initial: InitialMeta; events: WirePreparedEvent[]; blobs: ArrayBuffer | null }
  | { kind: "batch"; index: number; first: false; events: WirePreparedEvent[]; blobs: ArrayBuffer | null }
  | { kind: "end"; index: number; meta: TranscriptMeta | null; events: WirePreparedEvent[]; blobs: ArrayBuffer | null };

const BUILT = new URL("./import-reader.js", import.meta.url);

/** The worker the build made, or null when there is none to start. */
export function builtReader(): URL | null {
  return existsSync(fileURLToPath(BUILT)) ? BUILT : null;
}

/** Pack compressed event payloads into one transferable ArrayBuffer so batches cross threads zero-copy
 *  without detaching Node's shared Buffer slab pool. */
export function packChunk(index: number, chunk: TranscriptChunk): { wire: WireImportChunk; transfer: ArrayBuffer[] } {
  if (chunk.kind === "unreadable") return { wire: { kind: "unreadable", index }, transfer: [] };
  const { events, blobs } = packEvents(chunk.events);
  const transfer = blobs ? [blobs] : [];
  if (chunk.kind === "complete") return { wire: { kind: "complete", index, meta: chunk.meta, events, blobs }, transfer };
  if (chunk.kind === "end") return { wire: { kind: "end", index, meta: chunk.meta, events, blobs }, transfer };
  return chunk.first
    ? { wire: { kind: "batch", index, first: true, initial: chunk.initial, events, blobs }, transfer }
    : { wire: { kind: "batch", index, first: false, events, blobs }, transfer };
}

function packEvents(events: PreparedEvent[]): { events: WirePreparedEvent[]; blobs: ArrayBuffer | null } {
  let total = 0;
  for (const e of events) if (typeof e.payload !== "string") total += e.payload.byteLength;
  if (total === 0) return { events: events as WirePreparedEvent[], blobs: null };
  const blobs = new ArrayBuffer(total);
  const view = new Uint8Array(blobs);
  let offset = 0;
  const wire: WirePreparedEvent[] = events.map((e) => {
    if (typeof e.payload === "string") return { ...e, payload: e.payload };
    view.set(e.payload, offset);
    const len = e.payload.byteLength;
    const out: WirePreparedEvent = { ...e, payload: null, blobOffset: offset, blobLength: len };
    offset += len;
    return out;
  });
  return { events: wire, blobs };
}

function unpackEvents(events: WirePreparedEvent[], blobs: ArrayBuffer | null): PreparedEvent[] {
  if (!blobs) return events as PreparedEvent[];
  return events.map((e) => {
    if (e.payload !== null) return e;
    const { blobOffset, blobLength, ...rest } = e;
    return { ...rest, payload: new Uint8Array(blobs, blobOffset, blobLength) };
  });
}

function unpackChunk(raw: WireImportChunk): ImportStreamItem {
  if (raw.kind === "unreadable") return { index: raw.index, chunk: { kind: "unreadable" } };
  const events = unpackEvents(raw.events, raw.blobs);
  if (raw.kind === "complete") return { index: raw.index, chunk: { kind: "complete", meta: raw.meta, events } };
  if (raw.kind === "end") return { index: raw.index, chunk: { kind: "end", meta: raw.meta, events } };
  return raw.first
    ? { index: raw.index, chunk: { kind: "batch", first: true, initial: raw.initial, events } }
    : { index: raw.index, chunk: { kind: "batch", first: false, events } };
}

/** Every transcript on disk, in listing order, read but without its events. */
export function scanTranscripts(file: URL | null, job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  return file ? onThreadScan(file, job, signal) : hereScan(job, signal);
}

/** Every listed transcript, parsed and payload-encoded in bounded batches. */
export function streamImport(file: URL | null, job: Omit<ImportJob, "kind">, signal: AbortSignal): AsyncGenerator<ImportStreamItem> {
  return file ? onThreadImport(file, job, signal) : hereImport(job, signal);
}

async function* hereScan(job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
    await setImmediate(undefined, { signal });
    const item = scanSession(found, job.now);
    if (item) yield item;
  }
}

async function* hereImport(job: Omit<ImportJob, "kind">, signal: AbortSignal): AsyncGenerator<ImportStreamItem> {
  const opts = { batchEvents: job.batchEvents, batchBytes: job.batchBytes };
  for (let index = 0; index < job.sessions.length; index++) {
    for (const chunk of streamTranscriptBatches(job.sessions[index]!, job.now, opts)) {
      await setImmediate(undefined, { signal });
      yield { index, chunk };
    }
  }
}

/** The thread is stopped when the caller stops reading, for whatever reason. One that fails or exits
 *  before it is done ends the scan with an error rather than leaving it waiting. */
async function* onThreadScan(file: URL, job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  signal.throwIfAborted();
  const worker = new Worker(file, { workerData: { kind: "scan", ...job } satisfies ScanJob });
  const queue: ScannedSession[] = [];
  let done = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const poke = () => { wake?.(); wake = null; };
  worker.on("message", (m: { item: ScannedSession } | { done: true }) => {
    if ("done" in m) done = true;
    else queue.push(m.item);
    poke();
  });
  worker.on("error", (e) => { failure ??= new Error(`the import scan failed: ${e.message}`); poke(); });
  worker.on("exit", (code) => { if (!done) failure ??= new Error(`the import scan stopped (${code})`); poke(); });
  signal.addEventListener("abort", poke);
  try {
    for (;;) {
      signal.throwIfAborted();
      if (queue.length > 0) yield queue.shift()!;
      else if (done) return;
      else if (failure) throw failure;
      else await new Promise<void>((resolve) => { wake = resolve; });
    }
  } finally {
    signal.removeEventListener("abort", poke);
    await worker.terminate();
  }
}

/** Credit-based backpressure keeps at most `inFlightMax` batches alive across both threads. */
async function* onThreadImport(file: URL, job: Omit<ImportJob, "kind">, signal: AbortSignal): AsyncGenerator<ImportStreamItem> {
  signal.throwIfAborted();
  if (job.sessions.length === 0) return;
  const worker = new Worker(file, { workerData: { kind: "import", ...job } satisfies ImportJob });
  const queue: WireImportChunk[] = [];
  let done = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const poke = () => { wake?.(); wake = null; };
  worker.on("message", (m: WireImportChunk | { kind: "done" }) => {
    if (m.kind === "done") done = true;
    else queue.push(m);
    poke();
  });
  worker.on("error", (e) => { failure ??= new Error(`the session import failed: ${e.message}`); poke(); });
  worker.on("exit", (code) => { if (!done) failure ??= new Error(`the session import stopped (${code})`); poke(); });
  signal.addEventListener("abort", poke);
  try {
    for (;;) {
      signal.throwIfAborted();
      if (queue.length > 0) {
        yield unpackChunk(queue.shift()!);
        if (!done && !failure) worker.postMessage({ type: "ack" });
      } else if (failure) {
        throw failure;
      } else if (done) {
        return;
      } else {
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    }
  } finally {
    signal.removeEventListener("abort", poke);
    await worker.terminate();
  }
}
