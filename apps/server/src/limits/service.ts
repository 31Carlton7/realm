import { codexRateLimitsReading } from "@realm/adapters";
import {
  PLAN_LIMIT_REPORTING, PlanLimitsSchema, defaultAccountId, mergeWindows,
  type AgentKind, type PlanAccount, type PlanLimits, type SessionEventPayload,
} from "@realm/contracts";
import { codexLogin } from "../accounts/probe";
import type { RpcServer } from "../rpc/server";
import type { SettingsStore } from "../store/settings";
import { latestCodexRateLimits } from "./codex-rollout";

/** `settings` row holding the last reading per kind, and per account for Codex. Generic table, so no
 *  migration. */
export const PLAN_LIMITS_KEY = "limits.last";

/** A Codex folder Realm runs sessions in, by the Realm account it belongs to (`default-codex` for
 *  Codex's own `~/.codex`). */
export type CodexHome = { id: string; home: string };

/** How often Antigravity is asked for its limits at most. Each ask starts a CLI. */
export const ANTIGRAVITY_ASK_EVERY_MS = 60_000;

/**
 * What each provider says about the account's plan quota.
 *
 * Keyed by AGENT KIND, not by session, and that is the whole design: a rate limit belongs to the
 * account behind every session of that kind, so two Claude sessions running side by side are looking
 * at one number. Folding per-session readings into per-kind state is what stops the panel from
 * showing the same window twice with different values because one session heard about it later.
 *
 * Codex is the exception that proves it: one Mac runs it on more than one ChatGPT account (a paid
 * workspace and a free personal account, say), each with a quota of its own, so its readings are kept
 * per ACCOUNT. A reading is filed under the account the session was signed in as, read from the
 * folder it ran in (`codexLogin`), and replaces only that account's last one.
 *
 * The last reading is KEPT, with the time it was taken. It used to live in memory only, on the
 * argument that a figure restored at boot would be presented as current — and so after every launch
 * the one question the page exists for, "how much is left", had no answer until a session happened
 * to run. The reading carries its `ts` and every window its `resetsAt`, so the panel can say "as of
 * 40 minutes ago" and can tell a window that has since reset from one that has not; that is a stale
 * figure presented honestly, which beats no figure.
 *
 * Codex is also read from its own rollouts on disk (`latestCodexRateLimits`), which costs nothing and
 * covers Codex run outside Realm. Claude has no such file; its reading comes from sessions only.
 */
export class PlanLimitsService {
  private rows = new Map<string, PlanLimits>();

  private antigravityAskedAt = 0;

  constructor(private d: {
    rpc: RpcServer; settings?: SettingsStore; codexHomes?: () => CodexHome[];
    /** Asks Antigravity's CLI for its limits (`readAntigravityLimits`): null when it is not installed. Absent: never asked. */
    antigravityLimits?: () => Promise<SessionEventPayload<"rate_limit"> | null>;
    now?: () => number;
  }) {
    for (const row of restore(d.settings?.get(PLAN_LIMITS_KEY))) this.rows.set(rowKey(row.agentKind as AgentKind, row.account), row);
  }

  /**
   * Fold one adapter reading into its account's state.
   *
   * Claude's windows are MERGED rather than replaced (`mergeWindows`): the two things it can report
   * carry different amounts — a full control-request answer lists every window, a stream event names
   * only the one that moved — and replacing wholesale would blank four windows every time the fifth
   * changed.
   *
   * The scalars replace, because each is the newest thing anybody knows: `alert` in particular must
   * be able to fall back to `none` when a provider stops warning, which an accumulate-only rule
   * would make impossible.
   *
   * `accountId` is the Realm account the session ran on, which says which folder's login to file a
   * Codex reading under; `account` names the login outright, as a rollout does.
   */
  apply(kind: AgentKind, reading: SessionEventPayload<"rate_limit">, o: { now?: number; accountId?: string | null; account?: PlanAccount | null } = {}): void {
    // A Codex snapshot is always the account's whole picture, so it replaces that account's last one.
    const whole = PLAN_LIMIT_REPORTING[kind].source === "codex-app-server";
    // A rollout names its account or says it cannot (`null`); only a session's reading is filed under
    // the login of the folder it ran in.
    const account = !whole ? null : o.account !== undefined ? o.account : this.loginOf(o.accountId ?? defaultAccountId("codex"));
    const key = rowKey(kind, account);
    const prior = this.rows.get(key);
    this.rows.set(key, {
      agentKind: kind,
      subscriptionType: whole ? reading.subscriptionType : reading.subscriptionType ?? prior?.subscriptionType ?? null,
      organization: reading.organization ?? prior?.organization ?? null,
      windows: whole ? reading.windows : mergeWindows(prior?.windows ?? [], reading.windows),
      alert: reading.alert,
      alertWindow: reading.alertWindow,
      unavailable: reading.unavailable,
      detail: reading.detail,
      ts: o.now ?? Date.now(),
      // Codex rows always say whose they are, if only "nobody known", so a row from before accounts
      // (no `account` at all) can be told apart on restore.
      ...(whole ? { account: account && { id: account.id, email: account.email ?? prior?.account?.email ?? null } } : {}),
    });
    this.d.settings?.set(PLAN_LIMITS_KEY, [...this.rows.values()]);
    this.d.rpc.broadcast("limits.changed", { limits: this.list() });
  }

  /**
   * Catch up on what Codex wrote to disk since the last reading, in every folder Realm runs it in.
   * Only a NEWER reading is taken for each account: the rollout of a session Realm itself ran repeats
   * what the app-server already pushed, and an older one must never roll a fresher bar back.
   */
  async readLocal(): Promise<void> {
    const logins = this.logins();
    for (const { home } of this.d.codexHomes?.() ?? []) {
      for (const found of await latestCodexRateLimits(home).catch(() => [])) {
        const account = found.accountId ? { id: found.accountId, email: logins.get(found.accountId)?.email ?? null } : null;
        if (found.ts <= (this.rows.get(rowKey("codex", account))?.ts ?? 0)) continue;
        const reading = codexRateLimitsReading(found.rateLimits);
        if (reading && reading.windows.length > 0) this.apply("codex", reading, { now: found.ts, account });
      }
    }
    /* Not waited for: agy can take seconds, and the other plans are ready now. Its answer goes out on
       `limits.changed`. One that lands during shutdown has nowhere to be stored, which is fine. */
    void this.askAntigravity().catch(() => {});
  }

  /**
   * Antigravity has no limits on the wire of a session, so its CLI is asked, at most once a minute.
   * An answer that could not be read keeps the last good reading, which carries its own age; only
   * with nothing better is the card told it is unreadable.
   */
  private async askAntigravity(): Promise<void> {
    const now = this.d.now?.() ?? Date.now();
    if (!this.d.antigravityLimits || now - this.antigravityAskedAt < ANTIGRAVITY_ASK_EVERY_MS) return;
    this.antigravityAskedAt = now;
    const reading = await this.d.antigravityLimits().catch(() => null);
    if (!reading) return;
    if (reading.unavailable && (this.rows.get("acp:antigravity")?.windows.length ?? 0) > 0) return;
    this.apply("acp:antigravity", reading, { now });
  }

  /**
   * Every kind's state, including the kinds that have nothing to say, and a row per Codex account.
   *
   * A row for a silent kind is the point: the panel has to distinguish "Cursor cannot report this"
   * from "Cursor is fine", and only a row carrying `unsupported` does that. `not-yet-known` is the
   * other half — a kind that reports but has not run, which is a waiting state rather than a refusal.
   * A Codex account signed in on this Mac and not yet heard from is one of those, under its own name.
   * Codex's rows come freshest first, so a reader that wants one row for the kind gets the account
   * used last.
   */
  list(): PlanLimits[] {
    const logins = this.logins();
    return (Object.keys(PLAN_LIMIT_REPORTING) as AgentKind[]).flatMap((kind) => {
      if (kind !== "codex") return [this.rows.get(kind) ?? waiting(kind, null)];
      const heard = [...this.rows.values()].filter((r) => r.agentKind === "codex")
        .sort((a, b) => b.ts - a.ts)
        .map((r) => {
          const email = r.account && !r.account.email ? logins.get(r.account.id)?.email : null;
          return email ? { ...r, account: { ...r.account!, email } } : r;
        });
      const known = new Set(heard.map((r) => r.account?.id));
      const unheard = [...logins.values()].filter((a) => !known.has(a.id)).map((a) => waiting(kind, a));
      return heard.length + unheard.length > 0 ? [...heard, ...unheard] : [waiting(kind, null)];
    });
  }

  /** The login a Realm account's Codex folder is signed in as, or null for one with none. */
  private loginOf(realmAccountId: string): PlanAccount | null {
    const home = this.d.codexHomes?.().find((h) => h.id === realmAccountId)?.home;
    const login = home ? codexLogin(home) : null;
    return login?.accountId ? { id: login.accountId, email: login.email } : null;
  }

  /** Every Codex login on this Mac's folders, by ChatGPT account. */
  private logins(): Map<string, PlanAccount> {
    const out = new Map<string, PlanAccount>();
    for (const { id } of this.d.codexHomes?.() ?? []) {
      const a = this.loginOf(id);
      if (a && !out.has(a.id)) out.set(a.id, a);
    }
    return out;
  }
}

const rowKey = (kind: AgentKind, account: PlanAccount | null | undefined): string =>
  PLAN_LIMIT_REPORTING[kind].source === "codex-app-server" ? `${kind}:${account?.id ?? ""}` : kind;

function waiting(kind: AgentKind, account: PlanAccount | null): PlanLimits {
  return {
    agentKind: kind,
    subscriptionType: null,
    organization: null,
    windows: [],
    alert: "none",
    alertWindow: null,
    unavailable: PLAN_LIMIT_REPORTING[kind].source === "none" ? "unsupported" : "not-yet-known",
    detail: null,
    ts: 0,
    ...(account ? { account } : {}),
  };
}

/** A stored list, parsed row by row: the settings table is user-editable JSON, and one bad row must
 *  not cost the others. A kind this build does not know is dropped, as the usage page drops one, and
 *  so is a Codex row stored before readings named their account: it may be any account's, and the
 *  rollouts on disk say whose each one is. */
function restore(raw: unknown): PlanLimits[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const p = PlanLimitsSchema.safeParse(r);
    if (!p.success || !(p.data.agentKind in PLAN_LIMIT_REPORTING)) return [];
    return p.data.agentKind === "codex" && p.data.account === undefined ? [] : [p.data];
  });
}
