import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The built quiet-windows module, beside main's own bundle (it is its own entry in
 * electron.vite.config). The server preloads it into each app it runs hidden (`viewers/launcher.ts`),
 * so an app shown in the App pane never puts a window in front of anyone.
 */
export function quietAppEnv(dir = __dirname): { REALM_QUIET_MAIN?: string } {
  const module = join(dir, "quiet-windows.js");
  return existsSync(module) ? { REALM_QUIET_MAIN: module } : {};
}
