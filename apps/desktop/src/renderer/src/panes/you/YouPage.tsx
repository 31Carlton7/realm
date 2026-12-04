import { dayKey, formatTokens, USAGE_CALENDAR_DAYS, type UsageDay, type UsageRecords, type UsageStreakRun } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useId, useMemo, useState } from "react";
import { Avatar } from "../../components/Avatar";
import { PageScroll } from "../../components/ScrollFades";
import { useApp } from "../../state/store";
import type { PaneProps } from "../registry";
import { formatEffort } from "../session/ModelPicker";
import { formatDuration } from "../session/tool-group";
import { calendarWeeks, cellLabel, monthLabels, readableDay, shortDay, type CalendarMode } from "../settings/usage/ActivityCalendar";

const days = (n: number) => `${n.toLocaleString()} ${n === 1 ? "day" : "days"}`;

/** "Aug 2–19, 2026", "Aug 30 – Sep 2, 2026", "Dec 30, 2025 – Jan 2, 2026": as short as the two ends
 *  allow, and one date when the run was a single day. */
export function dayRangeLabel(from: string, to: string): string {
  if (from === to) return readableDay(from);
  const year = to.slice(0, 4);
  if (from.slice(0, 4) !== year) return `${readableDay(from)} – ${readableDay(to)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${shortDay(from)}–${Number(to.slice(8))}, ${year}`;
  return `${shortDay(from)} – ${shortDay(to)}, ${year}`;
}

/** The current streak's line: when it began, or that today has not counted yet. */
function currentNote(run: UsageStreakRun, today: string): string {
  if (run.days === 0 || run.from === null) return "No messages yesterday or today";
  if (run.to !== today) return "Through yesterday";
  return run.days === 1 ? "Today" : `Since ${readableDay(run.from)}`;
}

/**
 * A page about you: your name and picture, the figures every session you ran adds up to, the days
 * you used Realm, and what you reached for most.
 *
 * Not the Profile page. That one is a scope — a profile's skills, connections and memory — and this
 * is the person, across every profile and every space. It reads from nothing the overlay's vantage
 * space would narrow.
 *
 * A figure that cannot be stated is not drawn. Tokens come only from engines that report them, so a
 * person who has only ever run an engine that reports none sees no token figures and one sentence
 * saying why, rather than a zero that would claim they used nothing.
 */
export function YouPage(_props: PaneProps) {
  const userName = useApp((s) => s.userName);
  const avatarPath = useApp((s) => s.avatarPath);
  const chooseAvatar = useApp((s) => s.chooseAvatar);
  const removeAvatar = useApp((s) => s.removeAvatar);
  const usageRecords = useApp((s) => s.usageRecords);
  const run = useApp((s) => s.run);
  const since = useApp((s) => s.profiles.reduce<number | null>((first, p) => (first === null || p.createdAt < first ? p.createdAt : first), null));
  const [records, setRecords] = useState<UsageRecords | null>(null);
  useEffect(() => {
    let live = true;
    void run(async () => { const r = await usageRecords(); if (live) setRecords(r); });
    return () => { live = false; };
  }, [usageRecords, run]);

  return (
    <div className="page you-page">
      <div className="page-body">
        <PageScroll>
          <>
            <header className="page-head sf-head">
              {avatarPath ? <Avatar size={56} /> : <span className="sf-me" aria-hidden="true">{(userName.trim() || "You").slice(0, 1).toUpperCase()}</span>}
              <div className="txt">
                <h1>{userName.trim() || "You"}</h1>
                {since !== null && <div className="sf-lede">Using Realm since {new Date(since).toLocaleDateString("en-US", { month: "short", year: "numeric" })}</div>}
              </div>
              <button type="button" className="sf-btn secondary" onClick={() => run(chooseAvatar)}
                title="Realm keeps its own copy in its home folder and never reads the original again">
                {avatarPath ? "Change picture…" : "Choose a picture…"}
              </button>
              {avatarPath && <button type="button" className="sf-btn ghost" onClick={() => run(removeAvatar)}>Remove picture</button>}
            </header>
            <div className="sf-page">
            {records === null ? <p className="sf-lede-note">Reading…</p> : <Figures records={records} />}
            <YouHeat />
            {records !== null && <MostUsed records={records} />}
            </div>
          </>
        </PageScroll>
      </div>
    </div>
  );
}

const Info = ({ title }: { title: string }) => <span className="sf-info" title={title}><Icon name="info" size={14} /></span>;

/** "4.2M" as a figure and its unit: the number large, the letter small beside it. */
function figure(text: string) {
  const m = /^([\d.,]+)\s*(.*)$/.exec(text);
  return m && m[2] ? <>{m[1]}<small>{m[2]}</small></> : text;
}

function Figures({ records }: { records: UsageRecords }) {
  const [today] = useState(() => dayKey(Date.now()));
  const { tokens, peakDay, longestTurn, streak, unmeasuredSessions } = records;
  const total = tokens.input + tokens.output;
  const longest = streak.longest.from && streak.longest.to ? `Longest: ${days(streak.longest.days)}, ${dayRangeLabel(streak.longest.from, streak.longest.to)}` : "Longest: none yet";
  return (
    <>
      {streak.longest.days === 0 && (
        <p className="sf-lede-note">Nothing to count yet. This page fills in as you send messages, in any space.</p>
      )}
      <div className="sf-card sf-stats" aria-label="Your figures">
        {total > 0 && (
          <div className="sf-stat"><div className="k">Lifetime tokens<Info title={unmeasuredSessions > 0
            ? `${formatTokens(tokens.input)} in · ${formatTokens(tokens.output)} out. ${unmeasuredSessions.toLocaleString()} ${unmeasuredSessions === 1 ? "session" : "sessions"} on engines that report none are not in this figure.`
            : `${formatTokens(tokens.input)} in · ${formatTokens(tokens.output)} out`} /></div>
            <div className="v">{figure(formatTokens(total))}</div></div>
        )}
        {peakDay && <div className="sf-stat"><div className="k">Peak day<Info title={readableDay(peakDay.day)} /></div><div className="v">{figure(formatTokens(peakDay.tokens))}</div></div>}
        {longestTurn && <div className="sf-stat"><div className="k">Longest turn<Info title={`The longest an agent worked on one message, not counting time spent waiting on you: ${longestTurn.title}`} /></div><div className="v">{figure(formatDuration(longestTurn.ms))}</div></div>}
        <div className="sf-stat"><div className="k">Streak<Info title={`${currentNote(streak.current, today)}. ${longest}`} /></div>
          <div className="v">{streak.current.days}<small>{streak.current.days === 1 ? "day" : "days"}</small></div></div>
      </div>
      {total === 0 && unmeasuredSessions > 0 && (
        <p className="sf-lede-note">The engines your sessions ran on report no token usage, so there are no token figures to show.</p>
      )}
    </>
  );
}

const MODES: { id: CalendarMode; label: string; hint: string }[] = [
  { id: "daily", label: "Daily", hint: "Each day by the messages sent that day" },
  { id: "weekly", label: "Weekly", hint: "Each week by the messages sent that week" },
  { id: "cumulative", label: "Cumulative", hint: "Each day by every message sent from the first day shown up to it" },
];

/** The year of days as the mockup's heat grid, read from the same rows the Usage calendar reads. */
function YouHeat() {
  const usageActiveDays = useApp((s) => s.usageActiveDays);
  const run = useApp((s) => s.run);
  const [rows, setRows] = useState<UsageDay[] | null>(null);
  const [now] = useState(() => Date.now());
  const [mode, setMode] = useState<CalendarMode>("daily");
  const name = useId();
  useEffect(() => {
    let live = true;
    void run(async () => {
      const from = new Date(now - (USAGE_CALENDAR_DAYS + 7) * 86_400_000).setHours(0, 0, 0, 0);
      const found = await usageActiveDays({ from, to: now });
      if (live) setRows(found);
    });
    return () => { live = false; };
  }, [usageActiveDays, run, now]);
  // Mockup 21 draws 53 columns; the calendar pads a partial week at the start.
  const weeks = useMemo(() => calendarWeeks(rows ?? [], now, mode).slice(-53), [rows, now, mode]);
  const months = useMemo(() => monthLabels(weeks), [weeks]);
  const active = (rows ?? []).filter((d) => d.messages > 0);
  const messages = active.reduce((n, d) => n + d.messages, 0);
  return (
    <>
      <div className="sf-sec"><span className="t">Days you used Realm</span>
        <span className="n">{rows === null ? "Reading…" : active.length === 0 ? "No sent messages in the last year" : `${days(active.length)} · ${messages.toLocaleString()} messages`}</span>
        <span className="end">
          <fieldset className="sf-seg" style={{ height: "var(--h-sm)" }}>
            <legend className="visually-hidden">Count by</legend>
            {MODES.map((m) => (
              <label key={m.id} data-on={m.id === mode || undefined} title={m.hint} style={{ font: "var(--t-weight-regular) var(--t-small)/var(--t-small-line) var(--font-ui)", padding: "0 10px" }}>
                <input type="radio" name={name} value={m.id} checked={m.id === mode} onChange={() => setMode(m.id)} />{m.label}
              </label>
            ))}
          </fieldset>
        </span>
      </div>
      <div className="sf-card sf-chart">
        <div className="sf-heat" role="img" aria-label="Messages sent over the last year">
          {weeks.flat().map((cell, i) => {
            const label = cellLabel(cell, mode, weeks[Math.floor(i / 7)]!, weeks[0]![0]!.day);
            return <i key={cell.day} className={cell.level ? `l${cell.level}` : undefined} title={label} />;
          })}
        </div>
        <div className="sf-months" aria-hidden="true">
          {months.map((m) => <span key={`${m.index}-${m.label}`} style={{ left: `${(m.index / weeks.length) * 100}%` }}>{m.label}</span>)}
        </div>
      </div>
    </>
  );
}

function MostUsed({ records }: { records: UsageRecords }) {
  const count = (n: number) => n.toLocaleString();
  const lists: { title: string; empty: string; rows: { key: string; label: string; n: number }[] }[] = [
    { title: "Models", empty: "No messages sent yet.", rows: records.models.map((m) => ({ key: m.key, label: m.label, n: m.messages })) },
    { title: "Efforts", empty: records.models.length > 0 ? "Every session ran at its engine's default." : "No messages sent yet.",
      rows: records.efforts.map((e) => ({ key: e.effort, label: formatEffort(e.effort), n: e.messages })) },
    ...(records.skills.length > 0 ? [{ title: "Skills", empty: "", rows: records.skills.map((k) => ({ key: k.name, label: k.name, n: k.uses })) }] : []),
    { title: "Tools", empty: "No tool calls yet.", rows: records.tools.map((t) => ({ key: t.name, label: t.name, n: t.calls })) },
  ];
  return (
    <>
      <div className="sf-sec"><span className="t">Most used</span><Info title="Models and efforts by messages sent, skills by loads, tools by calls." /></div>
      <div className="sf-card sf-used">
        {lists.map((l) => {
          const top = l.rows.slice(0, 3);
          const max = Math.max(1, ...top.map((r) => r.n));
          return (
            <div key={l.title}><h3>{l.title}</h3>
              {top.length === 0 ? <p className="sf-empty">{l.empty}</p> : top.map((r) => (
                <div className="sf-bar" key={r.key}><div className="l"><span title={r.label}>{r.label}</span><span>{count(r.n)}</span></div>
                  <div className="sf-meter"><span style={{ width: `${Math.round((r.n / max) * 100)}%` }} /></div></div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}
