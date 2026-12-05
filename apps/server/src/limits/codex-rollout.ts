import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * The newest plan reading Codex wrote to disk for each account it ran on, wherever it ran.
 *
 * Every `token_count` event in a rollout (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`) carries the
 * account's `rate_limits` snapshot beside the tokens — the same snapshot the app-server pushes as
 * `account/rateLimits/updated`, in snake_case. Reading it costs a directory listing and the ends of a
 * few files: no process, no request, nothing billed. It is also the only reading that covers Codex
 * run OUTSIDE Realm, which is usage the account's bars include and Realm otherwise never hears of.
 *
 * The snapshot does not say whose it is; the rollout's first line does (`session_meta`'s
 * `creator_account_id`, the ChatGPT account the session signed in with). One folder holds several
 * accounts' rollouts when its login changes, or when a conversation is carried into it from another
 * account's folder, so each reading is filed under the account its own rollout names.
 *
 * Read-only, like every other reader of `~/.codex` in this app.
 */
export type CodexRolloutReading = { ts: number; rateLimits: Record<string, unknown>; accountId: string | null };

/** How much of a rollout's end is read. A token_count lands after every model round trip, so the
 *  last one is never far from the end; rollouts themselves run to tens of megabytes. */
const TAIL_BYTES = 256 * 1024;
/** How much of its start is searched for the account. `session_meta` names it before the long
 *  instructions it also carries. */
const HEAD_BYTES = 16 * 1024;
/** How many of the newest rollouts are read. Enough to find an account used in the last few days
 *  beside the one used today; a reading once found is kept, so an older one is not lost. */
const FILES_TRIED = 24;

export async function latestCodexRateLimits(codexHome: string): Promise<CodexRolloutReading[]> {
  const newest = new Map<string | null, CodexRolloutReading>();
  for (const file of await newestRollouts(join(codexHome, "sessions"), FILES_TRIED)) {
    const reading = await lastReadingIn(file);
    if (reading && reading.ts > (newest.get(reading.accountId)?.ts ?? 0)) newest.set(reading.accountId, reading);
  }
  return [...newest.values()].sort((a, b) => b.ts - a.ts);
}

/** The newest rollout paths, newest first. Walks the date directories from the end, so a home with
 *  years of history costs a handful of listings rather than one of everything. */
async function newestRollouts(root: string, limit: number): Promise<string[]> {
  const out: string[] = [];
  const desc = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((n) => !n.startsWith(".")).sort().reverse();
  for (const y of await desc(root)) {
    for (const m of await desc(join(root, y))) {
      for (const d of await desc(join(root, y, m))) {
        for (const f of await desc(join(root, y, m, d))) {
          if (f.startsWith("rollout-") && f.endsWith(".jsonl")) out.push(join(root, y, m, d, f));
          if (out.length >= limit) return out;
        }
      }
    }
  }
  return out;
}

async function lastReadingIn(path: string): Promise<CodexRolloutReading | null> {
  let head: string, tail: string;
  try {
    const fh = await open(path, "r");
    try {
      const { size } = await fh.stat();
      const start = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      tail = buf.toString("utf8");
      const first = Buffer.alloc(Math.min(size, HEAD_BYTES));
      await fh.read(first, 0, first.length, 0);
      head = first.toString("utf8");
    } finally { await fh.close(); }
  } catch { return null; }
  const lines = tail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes("\"rate_limits\"")) continue;
    let rec: { timestamp?: unknown; payload?: { type?: unknown; rate_limits?: unknown } };
    try { rec = JSON.parse(line); } catch { continue; } // the first line of a tail is usually cut
    const limits = rec.payload?.type === "token_count" ? rec.payload.rate_limits : null;
    const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
    if (!limits || typeof limits !== "object" || Number.isNaN(ts)) continue;
    return { ts, rateLimits: camelSnapshot(limits as Record<string, unknown>), accountId: rolloutAccount(head) };
  }
  return null;
}

/** The account `session_meta` names, read with a pattern because the line is usually longer than
 *  the head that was read and does not parse. */
function rolloutAccount(head: string): string | null {
  return /"creator_account_id"\s*:\s*"([^"]+)"/.exec(head.split("\n", 1)[0]!)?.[1] ?? null;
}

/** The rollout's snake_case snapshot in the app-server's camelCase, so one mapper reads both. */
export function camelSnapshot(s: Record<string, unknown>): Record<string, unknown> {
  const win = (v: unknown) => {
    if (!v || typeof v !== "object") return v ?? null;
    const w = v as Record<string, unknown>;
    return { usedPercent: w.used_percent, windowDurationMins: w.window_minutes, resetsAt: w.resets_at };
  };
  return {
    limitId: s.limit_id ?? null, planType: s.plan_type ?? null,
    rateLimitReachedType: s.rate_limit_reached_type ?? null,
    primary: win(s.primary), secondary: win(s.secondary),
  };
}
