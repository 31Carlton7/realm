import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import {
  AGENT_META, SELECTABLE_AGENT_KINDS, currentAlert, formatSpan, planLabel, planUnavailableNote, reportsPlanLimits,
  windowHasReset, windowPace, windowsByUrgency,
  type AgentKind, type PlanLimits, type PlanWindow, type WindowPace,
} from "@realm/contracts";
import { useApp } from "../../../state/store";
import { whenLabel } from "../../schedules/schedule-model";

/**
 * Settings ▸ Usage ▸ Plan limits: how much of each plan is left, and when it comes back. Codex gets a
 * group per ChatGPT account, named by its email, because each account has a quota of its own.
 *
 * The page leads with this because it is the question a person opens Usage to ask. Everything else on
 * the page counts what REALM watched go past; this reports what the PROVIDER says about the account,
 * which nothing Realm sees can derive and most engines will not say at all.
 *
 * Honesty rules that shape it:
 *
 * - A window with no number is never drawn as an empty bar, and a provider that cannot report is never
 *   drawn at 0%. Both would read as "plenty left" — the most expensive wrong thing this could say.
 * - The reading is kept across launches (`PlanLimitsService`), so its age is stated, and a window
 *   whose reset time has passed since is drawn as reset, not at the figure it had before.
 * - The tone comes from the provider's verdict (`alert`), never from a threshold picked here. Pace is
 *   arithmetic on the provider's own numbers and the clock, and is worded as such.
 * - Every number is in words beside the bar and in the meter's accessible value; colour adds nothing
 *   a reader needs.
 */

/** The clock, a minute at a time, so countdowns move while the page is open. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const PACE_WORDS: Record<WindowPace, string> = {
  ahead: "ahead of pace",
  on: "on pace",
  under: "under pace",
};

/** "Resets in 1h 12m (Today at 4:30 PM)" — the countdown first, because that is the actionable half. */
export function resetPhrase(w: PlanWindow, now: number): string | null {
  if (w.resetsAt === null) return null;
  if (w.resetsAt <= now) return `Reset ${lower(whenLabel(w.resetsAt, now))}`;
  return `Resets in ${formatSpan(w.resetsAt - now)} · ${whenLabel(w.resetsAt, now)}`;
}

const lower = (s: string) => (/^(Today|Tomorrow|Yesterday)\b/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

/** How old a reading is, in the words a person uses. Null for one taken within the last minute. */
export function readingAge(ts: number, now: number): string | null {
  if (ts <= 0) return null;
  const ms = now - ts;
  if (ms < 90_000) return null;
  return `as of ${formatSpan(ms)} ago`;
}

/** The engine a plan row is drawn in: the two engines with identity colours wear them, the rest the accent. */
const engineVar = (kind: string): string => (kind === "claude" || kind === "codex" ? `var(--${kind})` : "var(--accent)");

function WindowLine({ window: w, kind, exceeded, now }: { window: PlanWindow; kind: AgentKind; exceeded: boolean; now: number }) {
  const reset = windowHasReset(w, now);
  const used = w.utilization === null ? null : Math.max(0, Math.min(100, w.utilization));
  const pace = reset ? null : windowPace(w, now);
  const when = resetPhrase(w, now);
  const left = used === null ? null : Math.round(100 - used);
  // The provider's own verdict, never a threshold picked here.
  const figure = reset ? "reset" : used === null ? "not reported" : exceeded ? "limit reached" : `${Math.round(used)} %`;
  // What the line used to say beside the bar, kept for a reader who asks: when it comes back, and the pace.
  const detail = [when, pace ? PACE_WORDS[pace.pace] : null].filter(Boolean).join(" · ");
  return (
    <>
      <div className="l" title={detail || undefined}>
        <span>{w.label}</span><span>{figure}</span>
      </div>
      {!reset && used !== null && (
        <div className={`sp-meter${kind === "codex" ? " c2" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)}
          aria-label={`${w.label} window`}
          aria-valuetext={`${Math.round(used)}% used, ${left}% left${when ? `. ${when}` : ""}${pace ? `, ${PACE_WORDS[pace.pace]}` : ""}`}>
          <span style={{ width: `${used}%`, background: kind === "claude" || kind === "codex" ? undefined : engineVar(kind) }} />
        </div>
      )}
    </>
  );
}

function AccountLines({ row, now }: { row: PlanLimits; now: number }) {
  const kind = row.agentKind as AgentKind;
  const plan = planLabel(kind, row.subscriptionType);
  const age = readingAge(row.ts, now);
  const alert = currentAlert(row, now);
  const windows = windowsByUrgency(row.windows);
  return (
    <>
      <div className="who" title={[plan, row.organization, age && windows.length > 0 && !row.unavailable ? age : null].filter(Boolean).join(" · ") || undefined}>
        {kind === "acp:antigravity"
          ? <Icon name={AGENT_META[kind].icon} size={12} colored />
          : <b className="dot" style={{ background: engineVar(kind) }} />}{AGENT_META[kind].label}
        {row.account && <span className="acct">{accountWords(row)}</span>}
      </div>
      {row.unavailable ? (
        <div className="l"><span>{planUnavailableNote(kind, row.unavailable)}{row.detail ? ` (${row.detail})` : ""}</span></div>
      ) : windows.length === 0 ? (
        <div className="l"><span>{planUnavailableNote(kind, "not-yet-known")}</span></div>
      ) : (
        // Fullest first: the question is "what stops me next", not whichever window the wire listed first.
        windows.map((w, i) => (
          <div key={w.id} style={i > 0 ? { marginTop: 10 } : undefined}><WindowLine window={w} kind={kind} now={now}
            exceeded={alert === "exceeded" && (row.alertWindow === w.id || row.alertWindow === null)} /></div>
        ))
      )}
    </>
  );
}

/** Which login a row is: its email, or, for an account Realm has not seen signed in, its plan. */
export function accountWords(row: PlanLimits): string {
  if (row.account?.email) return row.account.email;
  const tier = row.subscriptionType?.trim();
  return tier ? `${tier[0]!.toUpperCase()}${tier.slice(1)} account` : "Other account";
}

/** The kinds a person can actually run, as a set. `AgentKind` also carries `fake` — the harness the
 *  suite drives — and the service answers for every kind there is. */
const RUNNABLE = new Set<string>(SELECTABLE_AGENT_KINDS);

export function PlanCard() {
  const limits = useApp((s) => s.planLimits);
  const now = useMinuteClock();

  const rows = limits.filter((r) => RUNNABLE.has(r.agentKind));
  const reporting = rows.filter((r) => reportsPlanLimits(r.agentKind as AgentKind));
  const silent = rows.filter((r) => !reportsPlanLimits(r.agentKind as AgentKind));
  const silentNote = silent.length === 0 ? "" : ` ${silent.length === 1 ? AGENT_META[silent[0]!.agentKind as AgentKind].label : `${silent.length} other agents`} report no plan limits.`;

  return (
    <section className="sp-card pad" aria-labelledby="plan-card-head" data-setting="usage-plan">
      <div className="sp-chead">
        <span className="t" id="plan-card-head">Plan limits</span>
        <span className="sp-info" title={`What each provider says is left on your plan.${silentNote}`}><Icon name="info" size={14} /></span>
      </div>
      <div className="lim">
        {reporting.map((row) => <AccountLines key={`${row.agentKind}:${row.account?.id ?? ""}`} row={row} now={now} />)}
      </div>
    </section>
  );
}
