import { existsSync } from "node:fs";
import { join } from "node:path";

export function videoMetadataEnv(): { REALM_VIDEO_METADATA_BIN?: string } {
  if (process.platform !== "darwin") return {};
  const dev = join(__dirname, "../../native/bin/videometadata");
  const packaged = process.resourcesPath && join(process.resourcesPath, "videometadata");
  const bin = existsSync(dev) ? dev : packaged && existsSync(packaged) ? packaged : null;
  return bin ? { REALM_VIDEO_METADATA_BIN: bin } : {};
}
