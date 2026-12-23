#!/usr/bin/env node
/** Run by `pnpm dist` before anything is built: stops unless the install hashes for this version are in
 *  apps/desktop/release/server (see requireServerHashes in release-server.mjs). */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireServerHashes } from "./release-server.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version;
try {
  requireServerHashes(join(root, "apps", "desktop", "release", "server"), version);
} catch (e) {
  console.error(`[dist] ${e?.message ?? e}`);
  process.exit(1);
}
