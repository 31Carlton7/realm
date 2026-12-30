import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { ImportSource } from "@realm/contracts";
import { findSessions, scanSession, type ScannedSession } from "./discover";
import type { ImportRoots } from "./sources";

/**
 * A scan's reading and parsing, off the server's thread.
 *
 * A first launch on a Mac with a long history reads gigabytes, and parsed on the thread that answers
 * every request, each file held it for as long as the file took. The build puts `import-reader.js`
 * beside the server, and each scan starts a thread there that lists, reads and parses, sends back
 * what the scan needs of each file (never its events), and goes when the scan ends, is stopped or is
 * abandoned. Run from source (the tests) there is no such file, and the same reading happens here, a
 * file per turn of the event loop.
 */
export type ScanJob = { roots: ImportRoots; sources?: ImportSource[]; now: number };

const BUILT = new URL("./import-reader.js", import.meta.url);

/** The worker the build made, or null when there is none to start. */
export function builtReader(): URL | null {
  return existsSync(fileURLToPath(BUILT)) ? BUILT : null;
}

/** Every transcript on disk, in listing order, read but without its events. */
export function scanTranscripts(file: URL | null, job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  return file ? onThread(file, job, signal) : here(job, signal);
}

async function* here(job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
    await setImmediate(undefined, { signal });
    const item = scanSession(found, job.now);
    if (item) yield item;
  }
}

/** The thread is stopped when the caller stops reading, for whatever reason. One that fails or exits
 *  before it is done ends the scan with an error rather than leaving it waiting. */
async function* onThread(file: URL, job: ScanJob, signal: AbortSignal): AsyncGenerator<ScannedSession> {
  signal.throwIfAborted();
  const worker = new Worker(file, { workerData: job });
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
