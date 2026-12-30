import { parentPort } from "node:worker_threads";
import { readPng } from "./png";
import { scorePictures } from "./score";
import type { ScoreJob } from "./fidelity";

/** The scorer on a thread of its own (`ScoreThread`): one pair of PNGs a message, answered by its id. */
parentPort?.on("message", (m: ScoreJob & { id: number }) => {
  try {
    parentPort!.postMessage({ id: m.id, score: scorePictures(readPng(m.ours), readPng(m.figma), { scale: m.scale, texts: m.texts }) });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
  }
});
