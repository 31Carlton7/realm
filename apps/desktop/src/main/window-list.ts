import { execFile } from "node:child_process";
import type { ListedWindow } from "./quick-chat-panel";

/**
 * The windows on screen above the ordinary layer, each as its owning app and level, read from the
 * system's window list (CGWindowListCopyWindowInfo) through JavaScript for Automation. Owner names
 * and levels need no Screen Recording grant; window titles would, and are not read. About 130 ms.
 */
const SCRIPT = `ObjC.import("CoreGraphics");
const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0));
const out = [];
for (let i = 0; i < list.count; i++) {
  const w = list.objectAtIndex(i);
  const layer = ObjC.unwrap(w.objectForKey("kCGWindowLayer"));
  if (layer > 0) out.push({ owner: ObjC.unwrap(w.objectForKey("kCGWindowOwnerName")) ?? "", layer });
}
JSON.stringify(out);`;

export function windowsAboveOrdinary(): Promise<ListedWindow[]> {
  return new Promise((resolve) => {
    execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT], { timeout: 2000 }, (err, stdout) => {
      if (err) { resolve([]); return; }
      try {
        const parsed: unknown = JSON.parse(stdout);
        resolve(Array.isArray(parsed) ? parsed.filter((w): w is ListedWindow => typeof w?.owner === "string" && typeof w?.layer === "number") : []);
      } catch { resolve([]); }
    });
  });
}
