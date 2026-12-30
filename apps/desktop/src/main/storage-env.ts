import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * What the server needs from the app to measure Settings ▸ Storage: the `diskusage` helper
 * (native/DiskUsage.swift), dev tree first and then the packaged Resources directory as for every
 * other helper, and the folder Chromium keeps the browser panes' partitions in. Without the helper the
 * page measures allocation and says so; without the folder it has no browser row.
 */
export function diskUsagePath(): string | null {
  if (process.platform !== "darwin") return null;
  if (process.env.REALM_DISKUSAGE_BIN) return process.env.REALM_DISKUSAGE_BIN;
  const dev = join(app.getAppPath(), "native", "bin", "diskusage");
  if (existsSync(dev)) return dev;
  const packaged = join(process.resourcesPath, "diskusage");
  return existsSync(packaged) ? packaged : null;
}

/**
 * The `symboldraw` helper (native/SymbolDraw.swift) that draws Apple's symbols on a board's
 * Apple-platform screens as they are served: the dev tree's beside the built main, as `videometadata`
 * is found, since a live run's app path is out/main; then the packaged Resources directory. Without it
 * they are stand-ins.
 */
export function symbolDrawEnv(): { REALM_SYMBOLDRAW_BIN?: string } {
  if (process.platform !== "darwin") return {};
  if (process.env.REALM_SYMBOLDRAW_BIN) return { REALM_SYMBOLDRAW_BIN: process.env.REALM_SYMBOLDRAW_BIN };
  const bin = [join(__dirname, "../../native/bin/symboldraw"), process.resourcesPath && join(process.resourcesPath, "symboldraw")].find((p) => p && existsSync(p));
  return bin ? { REALM_SYMBOLDRAW_BIN: bin } : {};
}

export function storageEnv(): { REALM_DISKUSAGE_BIN?: string; REALM_BROWSER_DATA: string } {
  const bin = diskUsagePath();
  return { ...(bin ? { REALM_DISKUSAGE_BIN: bin } : {}), REALM_BROWSER_DATA: app.getPath("userData") };
}
