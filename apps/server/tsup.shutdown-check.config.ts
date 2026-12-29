import { defineConfig, type Options } from "tsup";
import server from "./tsup.config";

/** The Linux shutdown check's harness, bundled exactly as the shipped server is (CI only). */
export default defineConfig({ ...(server as Options), entry: ["src/shutdown-check/harness.ts"], outDir: "dist/shutdown-check", clean: false, sourcemap: false });
