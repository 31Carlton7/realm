import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  bucketRange, bucketStart, estimateCostUsd, totalTokens,
  type UsageBucketKind, type UsageOutside, type UsagePrice,
} from "@realm/contracts";
import { zeroTotals } from "./aggregate";

/**
 * Codex run outside Realm, read from the rollouts Codex writes for every client
 * (`$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`).
 *
 * Each model request is one `token_usage_record` line whose `usage` is that request's own tokens, so
 * a day's total is a plain sum, with no running totals to difference. `input_tokens` includes the
 * cached part (OpenAI's convention), so uncached input is what is left once `cached_input_tokens` is
 * taken out. The model is the latest `turn_context` before the record.
 *
 * A rollout is outside Realm when no Realm session is its thread AND Codex was not started by a Realm
 * (`session_meta.originator` "realm"): a thread another Realm home ran, a dev build or a live check,
 * is Realm's work and not the person's own Codex use.
 *
 * Read-only. Parsed files are kept by path and only read again when their size or mtime moves.
 */

export type RolloutRecord = { ts: number; model: string | null; inputTokens: number; cacheReadTokens: number; outputTokens: number };
export type Rollout = { threadId: string | null; originator: string; records: RolloutRecord[] };

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function parseRollout(text: string): Rollout {
  let threadId: string | null = null;
  let originator = "";
  let model: string | null = null;
  const records: RolloutRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.includes("\"session_meta\"") && !line.includes("\"turn_context\"") && !line.includes("\"token_usage_record\"")) continue;
    let rec: { timestamp?: unknown; type?: unknown; payload?: Record<string, unknown> };
    try { rec = JSON.parse(line); } catch { continue; }
    const p = rec.payload ?? {};
    if (rec.type === "session_meta" && threadId === null) {
      threadId = typeof p.id === "string" ? p.id : null;
      originator = typeof p.originator === "string" ? p.originator : "";
    } else if (rec.type === "turn_context" && typeof p.model === "string") {
      model = p.model;
    } else if (rec.type === "token_usage_record") {
      const u = (p.usage ?? {}) as Record<string, unknown>;
      const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
      if (Number.isNaN(ts)) continue;
      const cached = num(u.cached_input_tokens);
      records.push({ ts, model, inputTokens: Math.max(0, num(u.input_tokens) - cached), cacheReadTokens: cached, outputTokens: num(u.output_tokens) });
    }
  }
  return { threadId, originator, records };
}

/** How each client names itself in `originator`, as the page names it. */
const SOURCE_LABEL: Record<string, string> = {
  "Codex Desktop": "Codex app",
  codex_exec: "codex exec",
  "codex-tui": "Codex CLI",
  codex_cli_rs: "Codex CLI",
  codex_vscode: "Codex in VS Code",
};

export function summarizeOutside(input: {
  rollouts: readonly Rollout[]; realmThreads: ReadonlySet<string>;
  from: number; to: number; bucket: UsageBucketKind;
  priceFor: (model: string | null) => UsagePrice | null;
}): UsageOutside | null {
  const { from, to, bucket } = input;
  const buckets = bucketRange(from, to, bucket);
  const cells = new Map<number, { costUsd: number; tokens: number }>();
  const sources = new Map<string, { key: string; label: string; sessions: number; costUsd: number; tokens: number }>();
  const totals = zeroTotals();
  for (const r of input.rollouts) {
    if (r.originator === "realm" || (r.threadId !== null && input.realmThreads.has(r.threadId))) continue;
    const inRange = r.records.filter((x) => x.ts >= from && x.ts <= to);
    if (inRange.length === 0) continue;
    const key = r.originator || "unknown";
    const source = sources.get(key) ?? { key, label: SOURCE_LABEL[key] ?? (r.originator || "Other"), sessions: 0, costUsd: 0, tokens: 0 };
    source.sessions += 1;
    totals.sessions += 1;
    for (const x of inRange) {
      const usd = estimateCostUsd(x.inputTokens, x.outputTokens, input.priceFor(x.model), { read: x.cacheReadTokens, write: 0 }) ?? 0;
      const tokens = totalTokens(x);
      totals.estimatedUsd += usd;
      totals.inputTokens += x.inputTokens; totals.cacheReadTokens += x.cacheReadTokens; totals.outputTokens += x.outputTokens;
      totals.turns += 1;
      source.costUsd += usd; source.tokens += tokens;
      const b = bucketStart(x.ts, bucket);
      const cell = cells.get(b) ?? { costUsd: 0, tokens: 0 };
      cell.costUsd += usd; cell.tokens += tokens;
      cells.set(b, cell);
    }
    sources.set(key, source);
  }
  if (totals.sessions === 0) return null;
  totals.costUsd = totals.estimatedUsd;
  return {
    totals,
    buckets: buckets.map((b) => cells.get(b) ?? { costUsd: 0, tokens: 0 }),
    sources: [...sources.values()].sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens),
  };
}

/** Reads `$CODEX_HOME/sessions` for rollouts written to since `from`, each parsed once per change. */
export class CodexRolloutReader {
  private readonly cache = new Map<string, { size: number; mtimeMs: number; rollout: Rollout }>();
  constructor(private readonly codexHome: string) {}

  async since(from: number): Promise<Rollout[]> {
    const out: Rollout[] = [];
    for (const path of await this.files()) {
      const st = await stat(path).catch(() => null);
      // A rollout's mtime is its last write, so one untouched since `from` holds nothing in range.
      if (!st || st.mtimeMs < from) continue;
      const hit = this.cache.get(path);
      if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) { out.push(hit.rollout); continue; }
      const text = await readFile(path, "utf8").catch(() => null);
      if (text === null) continue;
      const rollout = parseRollout(text);
      this.cache.set(path, { size: st.size, mtimeMs: st.mtimeMs, rollout });
      out.push(rollout);
    }
    return out;
  }

  private async files(): Promise<string[]> {
    const root = join(this.codexHome, "sessions");
    const list = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((n) => !n.startsWith("."));
    const out: string[] = [];
    for (const y of await list(root)) {
      for (const m of await list(join(root, y))) {
        for (const d of await list(join(root, y, m))) {
          for (const f of await list(join(root, y, m, d))) {
            if (f.startsWith("rollout-") && f.endsWith(".jsonl")) out.push(join(root, y, m, d, f));
          }
        }
      }
    }
    return out;
  }
}
