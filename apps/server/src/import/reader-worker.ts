import { parentPort, workerData } from "node:worker_threads";
import { findSessions, scanSession, streamTranscriptBatches } from "./discover";
import { packChunk, type ImportJob, type WorkerJob } from "./reader";

/** Scan and import reading on a thread of its own (`reader.ts`). */
const job = workerData as WorkerJob;

if (job.kind === "import") {
  void runImport(job);
} else {
  for (const found of findSessions(job.roots, job.sources && new Set(job.sources))) {
    const item = scanSession(found, job.now);
    if (item) parentPort!.postMessage({ item });
  }
  parentPort!.postMessage({ done: true });
}

async function runImport(importJob: ImportJob): Promise<void> {
  const port = parentPort!;
  let credits = Math.max(1, importJob.inFlightMax ?? 2);
  let wake: (() => void) | null = null;
  port.on("message", (msg: { type?: string }) => {
    if (msg?.type === "ack") {
      credits++;
      wake?.();
      wake = null;
    }
  });
  const opts = { batchEvents: importJob.batchEvents, batchBytes: importJob.batchBytes };
  for (let index = 0; index < importJob.sessions.length; index++) {
    for (const chunk of streamTranscriptBatches(importJob.sessions[index]!, importJob.now, opts)) {
      while (credits <= 0) await new Promise<void>((resolve) => { wake = resolve; });
      credits--;
      const { wire, transfer } = packChunk(index, chunk);
      port.postMessage(wire, transfer);
    }
  }
  port.postMessage({ kind: "done" });
  port.close();
}
