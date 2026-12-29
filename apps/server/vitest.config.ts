import { configDefaults, defineConfig } from "vitest/config";
// `*.real-linux.test.ts` starts and signals real processes: it runs only in CI, under its own config.
export default defineConfig({ test: { name: "server", environment: "node", exclude: [...configDefaults.exclude, "**/*.real-linux.test.ts"] } });
