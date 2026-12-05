import type { CloudMachine, CloudMachineState, CloudSpendFigure } from "@realm/contracts";
import type { Fetch } from "./aws";
import type { KeychainItem } from "./keychain";

/**
 * Blaxel, read only: its sandbox list for machines and its billing metrics for spend.
 * https://docs.blaxel.ai/api-reference/compute/list-sandboxes, https://docs.blaxel.ai/api-reference/billing
 *
 * The `bl` CLI keeps its sign-in in the system credential store under a name it does not document,
 * so Realm reads a key of its own: the environment, or the `realm-cloud-blaxel` Keychain item
 * (account = workspace, comment = billing account id).
 */
const API = "https://api.blaxel.ai/v0";
const API_VERSION = "2026-04-28";

export type BlaxelKey = { apiKey: string; workspace: string; accountId: string | null };

export function readBlaxelKey(env: NodeJS.ProcessEnv, item: KeychainItem | null): BlaxelKey | null {
  if (env.BL_API_KEY && env.BL_WORKSPACE) return { apiKey: env.BL_API_KEY, workspace: env.BL_WORKSPACE, accountId: env.BL_ACCOUNT_ID ?? null };
  return item ? { apiKey: item.secret, workspace: item.account, accountId: item.comment } : null;
}

type Ctx = { key: BlaxelKey; fetch: Fetch; now: () => number };

async function getJson<T>(ctx: Ctx, path: string): Promise<T> {
  const res = await ctx.fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${ctx.key.apiKey}`, "x-blaxel-workspace": ctx.key.workspace, "blaxel-version": API_VERSION },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try { const j = JSON.parse(text) as { error?: string; message?: string }; msg = j.message ?? j.error ?? msg; } catch { /* plain text body */ }
    throw new Error(`Blaxel answered ${res.status}: ${msg}`);
  }
  return JSON.parse(text) as T;
}

type Sandbox = {
  metadata: { name: string; displayName?: string };
  spec?: { region?: string };
  status?: string;
  state?: "RUNNING" | "STANDBY";
};

/** DEPLOYED covers both a sandbox that is up and one in standby; `state` tells them apart. */
function sandboxState(s: Sandbox): CloudMachineState {
  if (s.status === "DEPLOYED") return s.state === "RUNNING" ? "up" : "down";
  if (s.status === "FAILED" || s.status === "DEACTIVATED" || s.status === "ARCHIVED") return "down";
  return "changing";
}

export function blaxelMachines(sandboxes: Sandbox[]): CloudMachine[] {
  return sandboxes.map((s) => ({
    provider: "blaxel" as const, kind: "sandbox" as const,
    id: s.metadata.name, name: s.metadata.displayName || s.metadata.name,
    region: s.spec?.region ?? "",
    state: sandboxState(s),
    status: s.status === "DEPLOYED" ? s.state ?? s.status : s.status ?? "UNKNOWN",
    // Blaxel reports when a sandbox was last used, not when it woke, so there is no uptime to state.
    upSince: null,
  }));
}

export async function blaxelSandboxes(ctx: Ctx): Promise<CloudMachine[]> {
  const out: Sandbox[] = [];
  let cursor: string | null = null;
  do {
    const page: Sandbox[] | { data: Sandbox[]; meta?: { hasMore?: boolean; nextCursor?: string } } =
      await getJson(ctx, `/sandboxes?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (Array.isArray(page)) { out.push(...page); break; }
    out.push(...page.data);
    cursor = page.meta?.hasMore && page.meta.nextCursor ? page.meta.nextCursor : null;
  } while (cursor);
  return blaxelMachines(out);
}

/** The billing account id: the Keychain item's comment, else the first account the key can see. */
export async function blaxelAccountId(ctx: Ctx): Promise<string | null> {
  if (ctx.key.accountId) return ctx.key.accountId;
  const body = await getJson<unknown>(ctx, "/accounts");
  const list = Array.isArray(body) ? body : (body as { data?: unknown[] }).data ?? [];
  const first = list[0] as { id?: string; accountId?: string } | undefined;
  return first?.id ?? first?.accountId ?? null;
}

export async function blaxelSpend(ctx: Ctx, accountId: string): Promise<CloudSpendFigure> {
  const now = new Date(ctx.now());
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Math.ceil(ctx.now() / 3_600_000) * 3_600_000;
  const q = new URLSearchParams({ startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(), resolution: "monthly" });
  const body = await getJson<{ summary?: { totalCost?: number } }>(ctx, `/accounts/${encodeURIComponent(accountId)}/metrics?${q}`);
  return { amount: body.summary?.totalCost ?? 0, currency: "USD", periodStart: start, asOf: ctx.now(), source: "Blaxel billing metrics" };
}
