import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { ImportSource } from "@realm/contracts";
import { findSessions, loadForImport, scanSession, type FoundSession, type LoadedTranscript, type ScannedSession } from "./discover";
import type { ImportRoots } from "./sources";

/**
 * Reading and parsing the agents' transcripts, off the server's thread.
 *
 * A first launch on a Mac with a long history reads gigabytes, and parsed on the thread that answers
 * every request, each file held the window for as long as it took. The build puts
 * `import-reader.js` beside the server, and every scan and import starts one thread there that goes
 * when it is done, stopped or abandoned. Run from source (the tests) there is no such file, and the
 * same reading happens here, a file per turn of the event loop.
 */
export type ReaderJob =
  | { op: "scan"; roots: ImportRoots; sources?: ImportSource[]; now: number }
  | { op: "load"; found: FoundSession[]; now: number };

const BUILT = new URL("./import-reader.js", import.meta.url);

/** The worker the build made, or null when there is none to start. */
export function builtReader(): URL | null {
  return existsSync(fileURLToPath(BUILT)) ? BUILT : null;
}

/** Every transcript on disk, in listing order, read but without its events. */
export function scanTranscripts(file: URL | null, job: Omit<Extract<ReaderJob, { op: "scan" }>, "op">, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  if (file) return fromThread<ScannedSession>(file, { op: "scan", ...job }, signal, false);
  return (async function* () {
    for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
      await setImmediate(undefined, { signal });
      const item = scanSession(found, job.now);
      if (item) yield item;
    }
  })();
}

/** Each of `found` loaded for writing, in order; null where it could not be read. */
export function loadTranscripts(file: URL | null, found: FoundSession[], now: number, signal: AbortSignal): AsyncGenerator<LoadedTranscript | null> {
  if (file) return fromThread<LoadedTranscript | null>(file, { op: "load", found, now }, signal, true);
  return (async function* () {
    for (const f of found) {
      await setImmediate(undefined, { signal });
      yield loadForImport(f, now);
    }
  })();
}

/**
 * A job's items as the thread sends them. With `pull`, the thread reads one item each time it is asked,
 * and the next is asked for as this one is handed over, so it is read while this one is written.
 * The thread is stopped when the caller stops reading, for whatever reason, and a thread that fails or
 * exits early ends the job with an error rather than leaving it waiting.
 */
async function* fromThread<T>(file: URL, job: ReaderJob, signal: AbortSignal, pull: boolean): AsyncGenerator<T> {
  signal.throwIfAborted();
  const worker = new Worker(file, { workerData: job });
  const queue: T[] = [];
  let done = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const poke = () => { wake?.(); wake = null; };
  worker.on("message", (m: { item: T } | { done: true }) => {
    if ("done" in m) done = true;
    else queue.push(m.item);
    poke();
  });
  worker.on("error", (e) => { failure ??= new Error(`the import reader failed: ${e.message}`); poke(); });
  worker.on("exit", (code) => { if (!done) failure ??= new Error(`the import reader stopped (${code})`); poke(); });
  signal.addEventListener("abort", poke);
  try {
    if (pull) worker.postMessage("next");
    for (;;) {
      signal.throwIfAborted();
      if (queue.length > 0) {
        if (pull) worker.postMessage("next");
        yield queue.shift()!;
      }
      else if (done) return;
      else if (failure) throw failure;
      else await new Promise<void>((resolve) => { wake = resolve; });
    }
  } finally {
    signal.removeEventListener("abort", poke);
    await worker.terminate();
  }
}
