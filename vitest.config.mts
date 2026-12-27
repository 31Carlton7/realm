import { defineConfig } from "vitest/config";
import { CiSlices } from "./scripts/ci-slices";
export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts", "apps/*/vitest.config.ts", "scripts/vitest.config.ts"],
    sequence: { sequencer: CiSlices },
  },
});
