import { defineConfig } from "vitest/config";

/** Runs `perf-bench.ts` alone, one file in one worker: see that file. */
export default defineConfig({ test: { name: "perf-bench", environment: "node", include: ["scripts/perf-bench.ts"], maxWorkers: 1, minWorkers: 1, silent: false } });
