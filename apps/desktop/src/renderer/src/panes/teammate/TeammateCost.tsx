import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  TEAMMATE_USAGE_RANGES, addUsageParts, formatTokens, teammateUsageWindow, usageAmount, usageGap, usageIdle, wakeCount, wakesBy,
  type Teammate, type TeammateHeavyTurn, type TeammateUsage, type TeammateUsageRangeId,
} from "@realm/contracts";
import { Card } from "../../components/Card";
import { useApp } from "../../state/store";
import { basisLine } from "../settings/usage/basis-line";

/** What each range is called inside a sentence. */
const IN_RANGE: Record<TeammateUsageRangeId, string> = { today: "today", "7d": "in the last 7 days", "30d": "in the last 30 days" };

const times = (n: number): string => (n === 1 ? "Once" : `${n} times`);
const taskCount = (n: number): string => `${n} ${n === 1 ? "session" : "sessions"} it started`;
const wholeOf = (u: TeammateUsage) => addUsageParts(u.chat, u.tasks);

/** The figures for a space's teammates, or for one of them, over a range that ends now. Null until they
 *  are in, and again when the range changes: another range's figures are not shown under its name.
 *  `refresh` reads them again when it moves. */
function useTeammateUsage(spaceId: string, id: string | null, range: TeammateUsageRangeId, refresh: unknown): TeammateUsage[] | "failed" | null {
  const teammateUsage = useApp((s) => s.teammateUsage);
  const [read, setRead] = useState<{ range: TeammateUsageRangeId; rows: TeammateUsage[] | "failed" } | null>(null);
  useEffect(() => {
    let live = true;
    const { days } = TEAMMATE_USAGE_RANGES.find((r) => r.id === range)!;
    teammateUsage({ spaceId, id, ...teammateUsageWindow(days, Date.now()) })
      .then((rows) => { if (live) setRead({ range, rows }); }, () => { if (live) setRead({ range, rows: "failed" }); });
    return () => { live = false; };
  }, [teammateUsage, spaceId, id, range, refresh]);
  return read?.range === range ? read.rows : null;
}

function RangeControl({ range, onRange }: { range: TeammateUsageRangeId; onRange: (r: TeammateUsageRangeId) => void }) {
  const name = useId();
  return (
    <fieldset className="sf-seg tm-cost-range">
      <legend className="visually-hidden">Time range</legend>
      {TEAMMATE_USAGE_RANGES.map((r) => (
        <label key={r.id} data-on={r.id === range || undefined}>
          <input type="radio" name={name} value={r.id} checked={r.id === range} onChange={() => onRange(r.id)} />{r.label}
        </label>
      ))}
    </fieldset>
  );
}

/** What a dollar here is, behind the same mark the Usage page puts its own under. */
function Basis() {
  const claudePlan = useApp((s) => s.planLimits.find((r) => r.agentKind === "claude")?.subscriptionType ?? null);
  const line = basisLine(claudePlan);
  return <span className="tm-cost-basis" role="img" aria-label={line} title={line}><Icon name="info" size={14} /></span>;
}

function CostRow({ label, detail, value, total }: { label: string; detail?: string; value: ReactNode; total?: boolean }) {
  return (
    <li className="tm-cost-row" data-total={total || undefined}>
      <span className="tm-cost-label"><span>{label}</span>{detail && <span className="tm-cost-detail">{detail}</span>}</span>
      <span className="tm-cost-value">{value}</span>
    </li>
  );
}

/** Who a turn with no words of anyone's came from. */
const HEAVY_FROM: Record<TeammateHeavyTurn["by"], string> = {
  person: "Your message", teammate: "A teammate's message", reports: "Its sub-agents' reports",
  clock: "Its clock", session: "Another session's message", goal: "Its own goal",
};

/** The one turn that took in most of a day's new text, opening its chat there. */
function HeavyTurnRow({ turn, spaceId, range }: { turn: TeammateHeavyTurn; spaceId: string; range: TeammateUsageRangeId }) {
  const revealPrompt = useApp((s) => s.revealPrompt);
  const run = useApp((s) => s.run);
  const day = range === "today" ? "today's" : `${new Date(turn.ts).toLocaleDateString([], { month: "short", day: "numeric" })}'s`;
  return (
    <li>
      <button type="button" className="tm-cost-heavy" onClick={() => run(async () => { await revealPrompt(turn.sessionId, spaceId, turn.seq); })}>
        <span className="tm-cost-label">
          <span>One turn took in {formatTokens(turn.newTokens)} of {day} {formatTokens(turn.dayTokens)} tokens</span>
          <span className="tm-cost-detail">{turn.text ?? HEAVY_FROM[turn.by]}</span>
        </span>
        <Icon name="chevronRight" size={16} />
      </button>
    </li>
  );
}

/** A teammate's own meter, on its computer: its chat, the sessions it started, who woke it and how much
 *  new text that put in front of its model. `now` is the panel's clock, which reads it again. */
export function CostSection({ teammate, now }: { teammate: Teammate; now: number }) {
  const [range, setRange] = useState<TeammateUsageRangeId>("today");
  const rows = useTeammateUsage(teammate.spaceId, teammate.id, range, now);
  const u = rows === "failed" ? undefined : rows?.[0];
  const gap = u ? usageGap(wholeOf(u)) : null;
  const wakes = u ? wakeCount(u) : 0;
  return (
    <section className="tm-section" aria-label="Cost">
      <div className="tm-cost-head"><h3 className="tm-caption">Cost</h3><Basis /><RangeControl range={range} onRange={setRange} /></div>
      {rows === "failed" ? <p className="tm-empty">Realm could not read what {teammate.name} cost.</p>
      : u && usageIdle(u) ? <p className="tm-empty">{teammate.name} did nothing {IN_RANGE[range]}, so it cost nothing.</p>
      : (
        <>
          <Card as="ul" className="tm-card tm-cost" aria-busy={u ? undefined : true}>
            <CostRow label="Total" total value={u ? usageAmount(wholeOf(u)) : "–"} />
            <CostRow label="Its chat" value={u ? usageAmount(u.chat) : "–"} />
            <CostRow label={u ? taskCount(u.tasks.sessions) : "Sessions it started"} value={u ? usageAmount(u.tasks) : "–"} />
            <CostRow label="Woken" detail={wakes > 0 ? wakesBy(u!, "you") : undefined} value={u ? (wakes === 0 ? "Not once" : times(wakes)) : "–"} />
            <CostRow label="New text its chat took in" value={!u ? "–" : u.newTokens === null ? "not reported" : `${formatTokens(u.newTokens)} tokens${u.newTokensPartial ? " or more" : ""}`} />
            {u?.heavyTurn && <HeavyTurnRow turn={u.heavyTurn} spaceId={teammate.spaceId} range={range} />}
          </Card>
          {gap && <p className="tm-machine-note">{gap}</p>}
        </>
      )}
    </section>
  );
}

/** A space's teammates by what they cost, the dearest first, on its Team page. */
export function TeamCost({ spaceId, members }: { spaceId: string; members: readonly Teammate[] }) {
  const openTeammate = useApp((s) => s.openTeammate);
  const run = useApp((s) => s.run);
  const [range, setRange] = useState<TeammateUsageRangeId>("today");
  const rows = useTeammateUsage(spaceId, null, range, members.length);
  const byId = new Map(members.map((t) => [t.id, t]));
  const ranked = rows === null || rows === "failed" ? [] : rows.filter((u) => byId.has(u.teammateId))
    .sort((a, b) => wholeOf(b).costUsd - wholeOf(a).costUsd || Number(usageIdle(a)) - Number(usageIdle(b)));
  return (
    <>
      <div className="sf-sec">
        <span className="t">Cost</span><Basis />
        <span className="end"><RangeControl range={range} onRange={setRange} /></span>
      </div>
      <div className="sf-card group tm-cost-rank" aria-busy={rows === null || undefined}>
        {rows === "failed" ? <p className="tm-empty">Realm could not read what the team cost.</p>
        : rows === null ? members.map((t) => <RankRow key={t.id} t={t} detail="Reading…" value="–" onOpen={() => run(() => openTeammate(t.id))} />)
        : ranked.map((u) => {
          const t = byId.get(u.teammateId)!;
          const detail = usageIdle(u) ? `Did nothing ${IN_RANGE[range]}` : [
            `Chat ${usageAmount(u.chat)}`,
            ...(u.tasks.sessions > 0 ? [`${u.tasks.sessions} ${u.tasks.sessions === 1 ? "session" : "sessions"} ${usageAmount(u.tasks)}`] : []),
            ...(wakeCount(u) > 0 ? [`woken ${times(wakeCount(u)).toLowerCase()}`] : []),
          ].join(" · ");
          return <RankRow key={t.id} t={t} detail={detail} title={usageGap(wholeOf(u)) ?? undefined} value={usageAmount(wholeOf(u))} onOpen={() => run(() => openTeammate(t.id))} />;
        })}
      </div>
    </>
  );
}

function RankRow({ t, detail, title, value, onOpen }: { t: Teammate; detail: string; title?: string; value: string; onOpen: () => void }) {
  return (
    <button type="button" className="sf-row sf-set" aria-label={`Open ${t.name}, ${value}`} title={title} onClick={onOpen}>
      <TeammateIcon icon={t.icon} size={24} lead={t.lead} />
      <span className="txt"><span className="lbl"><b>{t.name}</b></span><span className="cap">{detail}</span></span>
      <span className="tm-cost-value">{value}</span>
      <Icon className="go" name="chevronRight" size={16} />
    </button>
  );
}
