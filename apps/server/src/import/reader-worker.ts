import { parentPort, workerData } from "node:worker_threads";
import { findSessions, loadForImport, scanSession } from "./discover";
import type { ReaderJob } from "./reader";

/** The import's reading on a thread of its own (`reader.ts`). A scan sends every file as it is read; a
 *  load sends the next transcript each time it is asked, so only one waits in memory. */
const job = workerData as ReaderJob;
const port = parentPort!;
if (job.op === "scan") {
  for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
    const item = scanSession(found, job.now);
    if (item) port.postMessage({ item });
  }
  port.postMessage({ done: true });
} else {
  let next = 0;
  port.on("message", () => {
    const found = job.found[next++];
    port.postMessage(found ? { item: loadForImport(found, job.now) } : { done: true });
  });
}
