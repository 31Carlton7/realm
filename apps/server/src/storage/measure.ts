import { spawn } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** One question: what deleting `targets` gives back, counting blocks `keep` also uses as kept. */
export type DiskQuery = { targets: string[]; keep: string[] };
export type DiskMeasure = { allocated: number; physical: number; freed: number; unreadable: number };
export type Measurer = { method: "extents" | "allocated"; measure(queries: DiskQuery[]): Promise<DiskMeasure[]> };

/**
 * The `diskusage` helper (apps/desktop/native/DiskUsage.swift): every file's physical extents, so a
 * clone is counted once and a block another path keeps is not counted as freed. Every query goes in
 * one run, which walks each path once however many queries name it.
 */
export function extentMeasurer(bin: string): Measurer {
  return {
    method: "extents",
    measure: (queries) => new Promise((resolve, reject) => {
      const child = spawn(bin, [], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "", err = "";
      child.stdout.on("data", (b: Buffer) => { out += b.toString("utf8"); });
      child.stderr.on("data", (b: Buffer) => { err += b.toString("utf8"); });
      child.on("error", reject);
      // A helper that exits before reading its queries makes the write fail with EPIPE, an uncaught
      // exception in the server without a listener. Its exit code is reported on close.
      child.stdin.on("error", () => {});
      child.on("close", (code) => {
        if (code !== 0) { reject(new Error(`diskusage exited ${code}: ${err.trim()}`)); return; }
        try { resolve((JSON.parse(out) as { results: DiskMeasure[] }).results); } catch (e) { reject(e); }
      });
      child.stdin.end(JSON.stringify({ queries }));
    }),
  };
}

/**
 * Where there is no helper: each file's allocation, a hard link once. It cannot see that two clones
 * share their blocks, so physical and freed are both the allocation and `keep` changes nothing; the
 * page says the sizes are allocated. iCloud Drive and File Provider folders are skipped as the helper
 * skips them, and no file is ever opened.
 */
export function allocationMeasurer(): Measurer {
  const cache = new Map<string, { key: string; bytes: number }[]>();
  const files = (root: string) => {
    let hit = cache.get(root);
    if (!hit) { hit = walkAllocated(root); cache.set(root, hit); }
    return hit;
  };
  return {
    method: "allocated",
    measure: async (queries) => {
      cache.clear();
      return queries.map((q) => {
        const seen = new Set<string>();
        let bytes = 0;
        for (const root of q.targets) for (const f of files(root)) if (!seen.has(f.key)) { seen.add(f.key); bytes += f.bytes; }
        return { allocated: bytes, physical: bytes, freed: bytes, unreadable: 0 };
      });
    },
  };
}

function walkAllocated(root: string): { key: string; bytes: number }[] {
  let st;
  try { st = lstatSync(root); } catch { return []; }
  const file = (s: { ino: number; dev: number; blocks: number; size: number }) => ({ key: `${s.dev}:${s.ino}`, bytes: s.blocks * 512 });
  if (st.isFile()) return st.size > 0 ? [file(st)] : [];
  if (!st.isDirectory()) return [];
  const out: { key: string; bytes: number }[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const path = join(dir, name);
      let s;
      try { s = lstatSync(path); } catch { continue; }
      if (s.isDirectory()) {
        if (s.dev === st.dev && !((name === "Mobile Documents" || name === "CloudStorage") && dir.endsWith("/Library"))) stack.push(path);
      } else if (s.isFile() && s.size > 0) {
        out.push(file(s));
      }
    }
  }
  return out;
}
