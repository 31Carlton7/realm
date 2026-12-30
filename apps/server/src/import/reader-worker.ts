import { parentPort, workerData } from "node:worker_threads";
import { findSessions, scanSession } from "./discover";
import type { ScanJob } from "./reader";

/** A scan's reading on a thread of its own (`reader.ts`): every file sent as it is read, then done. */
const job = workerData as ScanJob;
for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
  const item = scanSession(found, job.now);
  if (item) parentPort!.postMessage({ item });
}
parentPort!.postMessage({ done: true });
