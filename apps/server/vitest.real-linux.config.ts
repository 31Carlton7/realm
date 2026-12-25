import { defineConfig } from "vitest/config";
// The checks that start and signal real processes, for the GitHub Linux job alone (build-desktop.yml).
export default defineConfig({ test: { name: "server-real-linux", environment: "node", include: ["src/**/*.real-linux.test.ts"] } });
