import { Icon } from "@realm/ui";
import {
  RESOURCE_CATEGORY_LABEL, WINDOWS_OPENED_AT_LAUNCH,
  type FreeAction, type MemoryPressure, type ResourceCategory, type ResourcePart, type ResourcePolicies, type ResourcePolicyKey, type ResourceReport,
} from "@realm/contracts";
import { useCallback, useEffect, useState } from "react";
import { capabilities } from "../../platform";
import { useApp } from "../../state/store";

/**
 * Settings ▸ RAM, in the order a person asks the questions — named RAM because Memory, everywhere else
 * in Realm, is what agents remember:
 *
 *   1. **How short is the Mac, and how much is Realm holding?** — a gauge of the memory in use in the
 *      pressure's colour, Realm's total cut into windows, GPU, agents and the rest, and swap and load
 *      as meters.
 *   2. **Where does it go?** — by category, each folding open to what it is made of: a session's
 *      engine, a terminal, a browser pane, a simulator Realm booted.
 *   3. **Can I have some back now?** — one button per kind of idle thing, each saying what it would
 *      let go of. None stops anything mid-work.
 *   4. **How many sub-agents work at once?** — worked out from the Mac, or a number.
 *   5. **What happens on its own?** — the idle windows, and whether they shrink when memory is short.
 *   6. **What else is heavy?** — other apps, by name and size, which Realm never touches.
 *
 * Sizes are footprints (`apps/server/src/resources/machine.ts`): RSS reads small for exactly the
 * processes macOS has compressed or swapped out, which on a Mac short of memory is most of them.
 *
 * Off a Mac: Linux reads the same parts at their resident size, without Laya's or the simulators'
 * rows (neither exists there). Windows' processes are not read at all (`measure: "none"`), so the
 * page says so and keeps only the idle windows, which apply there as anywhere.
 */

const REFRESH_MS = 10_000;

/** "2.4 GB", "312 MB": a size as Activity Monitor writes it. */
export function bytesLabel(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} GB`;
  const mb = bytes / 1024 ** 2;
  return mb >= 1 ? `${Math.round(mb)} MB` : "under 1 MB";
}

const sizeOf = (s: { footprintBytes: number | null; residentBytes: number }) => s.footprintBytes ?? s.residentBytes;

const PRESSURE_WORD: Record<MemoryPressure, string> = { normal: "Memory pressure is normal", warn: "Memory is short", critical: "Memory is critically short", unknown: "Memory pressure is not reported here" };

/** The numbers offered for how many sub-agents work at once, beside Automatic. */
const AGENTS_AT_ONCE = [2, 4, 6, 8, 12, 16, 24, 32];

/** "10 minutes", "1 hour", "Never". */
export function windowLabel(minutes: number): string {
  if (minutes === 0) return "Never";
  if (minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

type WindowRow = {
  id: string; key: ResourcePolicyKey; label: string; title: string;
  value: (p: ResourcePolicies) => number; effective: (p: ResourcePolicies) => number; choices: number[];
  /** Whether this OS has the thing at all (Laya and the simulators are the Mac's). */
  available?: () => boolean;
  /** Whether the window applies as things are set; a window that does not is shown, and cannot be changed. */
  applies?: (p: ResourcePolicies) => boolean;
};

const WINDOWS: WindowRow[] = [
  { id: "ram-engine-idle", key: "sessions.engineIdleMinutes", label: "Stop an idle engine after", value: (p) => p.engineIdleMinutes, effective: (p) => p.effective.engines, choices: [5, 10, 15, 30, 60, 120, 0],
    title: "An engine is idle when its turn has settled, nothing is queued for it, it is not waiting on you, and no goal, run, sub-agent, backgrounded command, loop or schedule it set depends on it. Its next message starts it again on the same conversation." },
  { id: "ram-mcp-idle", key: "mcp.idleStopMinutes", label: "Stop an idle MCP server after", value: (p) => p.mcpIdleMinutes, effective: (p) => p.effective.mcp, choices: [5, 10, 15, 30, 60, 120, 0],
    title: "Only servers Realm runs as a process here whose Stop when idle is on (off by default for one holding a browser or a device), and never one with a call open. Sessions keep seeing its tools; the next call starts it again." },
  { id: "ram-laya-idle", key: "laya.idleStopMinutes", label: "Stop Laya after", value: (p) => p.layaIdleMinutes, effective: (p) => p.effective.laya, choices: [2, 5, 10, 30, 60, 0],
    title: "In Shadow, Laya starts when a step asks it and stops after this long with none. Steps that arrive while it starts are asked once it is up. Assist keeps it loaded.",
    available: () => capabilities().laya },
  { id: "ram-simulator-idle", key: "simulators.idleShutdownMinutes", label: "Shut down a simulator Realm booted after", value: (p) => p.simulatorIdleMinutes, effective: (p) => p.effective.simulators, choices: [10, 15, 30, 60, 120, 0],
    title: "Counted from the last time a pane showed it, anything acted on it, or Realm started. A simulator that was already running when Realm showed it is never shut down, nor one an xcodebuild, an agent's own mirror or anything else is using, nor any while Simulator.app or Xcode has been in front, or a debugger has run, in the last 30 minutes: Realm cannot tell which simulator was meant.",
    available: () => capabilities().simulators },
  { id: "ram-browser-idle", key: "browser.discardHiddenMinutes", label: "Discard a hidden browser pane after", value: (p) => p.browserHiddenMinutes, effective: (p) => p.effective.browsers, choices: [5, 10, 20, 30, 60, 0],
    title: "Counted while its pane is not the one showing — a page like this one open over it does not count. The page and where it was scrolled are kept, and it loads again when the pane is shown. Never one an agent drove within the window, or one playing media, typed into since it loaded, holding text you have not sent or a session of its own, or showing a sign-in window. One still loading is kept for up to 2 hours." },
  { id: "ram-window-idle", key: "windows.idleUnloadMinutes", label: "Unload a window not focused for", value: (p) => p.windowIdleMinutes, effective: (p) => p.effective.windows, choices: [30, 60, 120, 240, 480, 0],
    title: "The window stays open and gives up its page. Focused again, it loads on the space, panes and place you left. Never the window in front or the one used last, one on another display, one an agent is driving, one whose space has a session working or waiting on you, one playing audio or taking dictation, or one holding a prompt, commit message, review or edit you have not sent or saved, or an open sheet.",
    applies: (p) => p.unloadIdleWindows },
];

const FREE_ROWS: { id: string; action: FreeAction; label: string; verb: string; noun: [string, string]; none: string; available?: () => boolean }[] = [
  { id: "ram-free-engines", action: "engines", label: "Stop idle engines", verb: "Stop", noun: ["engine", "engines"], none: "No engine is idle" },
  { id: "ram-free-simulators", action: "simulators", label: "Shut down simulators Realm booted", verb: "Shut down", noun: ["simulator", "simulators"], none: "None that nothing is showing",
    available: () => capabilities().simulators },
  { id: "ram-free-browsers", action: "browsers", label: "Discard hidden browser panes", verb: "Discard", noun: ["pane", "panes"], none: "No pane is hidden" },
  { id: "ram-free-laya", action: "laya", label: "Stop Laya", verb: "Stop", noun: ["process", "processes"], none: "Not running, or in the middle of a step",
    available: () => capabilities().laya },
];

const offered = <T extends { available?: () => boolean }>(rows: T[]): T[] => rows.filter((r) => r.available?.() !== false);

export function RamPanel() {
  const resourcesSnapshot = useApp((s) => s.resourcesSnapshot);
  const resourcesPolicies = useApp((s) => s.resourcesPolicies);
  const resourcesSetPolicy = useApp((s) => s.resourcesSetPolicy);
  const resourcesFree = useApp((s) => s.resourcesFree);
  const run = useApp((s) => s.run);
  const [report, setReport] = useState<ResourceReport | null>(null);
  const [policies, setPolicies] = useState<ResourcePolicies | null>(null);
  const [freed, setFreed] = useState<{ action: FreeAction; count: number } | null>(null);

  const load = useCallback(async (fresh: boolean) => {
    const [r, p] = await Promise.all([resourcesSnapshot(fresh), resourcesPolicies()]);
    setReport(r);
    setPolicies(p);
  }, [resourcesSnapshot, resourcesPolicies]);
  useEffect(() => {
    void run(() => load(false));
    const t = setInterval(() => { void load(false).catch(() => {}); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [run, load]);

  // Null is "not read yet": a total drawn against an unread report would lie for a frame.
  if (!report || !policies) return <p className="env-empty">Measuring…</p>;
  const machine = capabilities().machine;
  // Windows: Realm reads neither its processes nor the pressure there (`machine.ts`), so there is no
  // total to give, nothing priced to free, and no pressure for the windows to shrink under.
  const unread = report.measure === "none";
  const free = async (action: FreeAction) => {
    const r = await resourcesFree(action);
    setFreed({ action, count: r.freed });
    await load(true);
  };
  const setPolicy = async (key: ResourcePolicyKey, value: number | boolean) => setPolicies(await resourcesSetPolicy(key, value));

  return (
    <>
      {unread ? (
        <ul className="settings-list">
          <li className="settings-row ram-total">
            <div className="settings-row-main">
              <span className="settings-row-name">Realm does not measure its memory here yet</span>
              <span className="settings-row-detail">{`It reads its processes on macOS and Linux. On this ${machine}, idle work still goes after the windows below.`}</span>
            </div>
          </li>
        </ul>
      ) : <Health report={report} machine={machine} />}

      {report.categories.length > 0 && <h3 className="settings-head">Where it goes</h3>}
      {report.categories.length > 0 && (
        <ul className="sp-card ram-categories">
          {report.categories.map((c) => (
            <Category key={c.category} category={c.category} size={sizeOf(c)} parts={report.parts.filter((p) => p.category === c.category)} />
          ))}
        </ul>
      )}

      {!unread && <h3 className="settings-head">Free memory now</h3>}
      {!unread && <ul className="settings-list">
        {offered(FREE_ROWS).map((r) => {
          const f = report.freeable?.[r.action] ?? { count: 0, bytes: 0 };
          const done = freed?.action === r.action ? freed.count : null;
          return (
            <li key={r.id} className="settings-row" data-setting={r.id}>
              <div className="settings-row-main">
                <span className="settings-row-name">{r.label}</span>
                <span className="settings-row-detail" aria-live="polite">
                  {done !== null
                    ? (done === 0 ? "Nothing could go: it was in use" : `${r.verb === "Shut down" ? "Shut down" : r.verb === "Discard" ? "Discarded" : "Stopped"} ${done} ${done === 1 ? r.noun[0] : r.noun[1]}`)
                    : f.count === 0 ? r.none : `${f.count} ${f.count === 1 ? r.noun[0] : r.noun[1]}${f.bytes > 0 ? `, ${bytesLabel(f.bytes)}` : ""}`}
                </span>
              </div>
              <button type="button" className="btn" disabled={f.count === 0}
                title={f.count === 0 ? r.none : undefined}
                onClick={() => run(() => free(r.action))}>{r.verb}</button>
            </li>
          );
        })}
      </ul>}

      <h3 className="settings-head">Sub-agents</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="ram-agents" title={`Automatic goes by this ${machine}'s memory and cores, and starts fewer while memory is short. One already working is never stopped for it.`}>
          <div className="settings-row-main">
            <span className="settings-row-name">Working at once</span>
            <span className="settings-row-detail">{policies.agentsAtOnce === 0 ? `${policies.agentsNow} right now. The rest wait their turn` : "The rest wait their turn"}</span>
          </div>
          <select aria-label="Sub-agents working at once" value={policies.agentsAtOnce} onChange={(e) => run(() => setPolicy("agents.atOnce", Number(e.target.value)))}>
            {[...new Set([0, ...AGENTS_AT_ONCE, policies.agentsAtOnce])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v === 0 ? "Automatic" : String(v)}</option>)}
          </select>
        </li>
      </ul>

      <h3 className="settings-head">Let go of idle work</h3>
      <ul className="settings-list">
        {offered(WINDOWS).map((w) => {
          const value = w.value(policies);
          const now = w.effective(policies);
          return (
            <li key={w.id} className="settings-row" data-setting={w.id} title={w.title}>
              <div className="settings-row-main">
                <span className="settings-row-name">{w.label}</span>
                {/* Said only when the two differ: the window in force is shorter while memory is short. */}
                {now !== value && <span className="settings-row-detail">{windowLabel(now)} while memory is short</span>}
              </div>
              <select aria-label={w.label} value={value} disabled={w.applies?.(policies) === false} onChange={(e) => run(() => setPolicy(w.key, Number(e.target.value)))}>
                {[...new Set([...w.choices, value])].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b)).map((v) => <option key={v} value={v}>{windowLabel(v)}</option>)}
              </select>
            </li>
          );
        })}
        <li className="settings-row" data-setting="ram-browser-keep" title="The panes hidden most recently, counted across every space, stay loaded for up to 2 hours even when the setting above is shorter, so switching back to them is instant.">
          <div className="settings-row-main"><span className="settings-row-name">Hidden browser panes kept loaded</span></div>
          <select aria-label="Hidden browser panes kept loaded" value={policies.browserKeepHidden}
            onChange={(e) => run(() => setPolicy("browser.keepHidden", Number(e.target.value)))}>
            {[...new Set([0, 1, 2, 3, 5, 8, policies.browserKeepHidden])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v === 0 ? "None" : String(v)}</option>)}
          </select>
        </li>
        <li className="settings-row" data-setting="ram-window-unload" title="Off, every window stays loaded and every window open at quit opens at launch.">
          <div className="settings-row-main">
            <span className="settings-row-name">Unload idle windows</span>
            <span className="settings-row-detail">{`Only the ${WINDOWS_OPENED_AT_LAUNCH} windows used last open at launch; the rest open when you go to their space`}</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Unload idle windows"
            checked={policies.unloadIdleWindows} onChange={(e) => run(() => setPolicy("windows.unloadIdle", e.target.checked))} />
        </li>
        {!unread && (
          <li className="settings-row" data-setting="ram-adaptive" title={`Only the waiting shrinks. Nothing mid-turn, waiting on you, or holding background work is stopped, however short of memory the ${machine} is.`}>
            <div className="settings-row-main">
              <span className="settings-row-name">Sooner when memory is short</span>
              <span className="settings-row-detail">Every window drops to 10 minutes under pressure, 5 when critical</span>
            </div>
            <input type="checkbox" role="switch" className="switch" aria-label="Sooner when memory is short"
              checked={policies.adaptive} onChange={(e) => run(() => setPolicy("resources.adaptive", e.target.checked))} />
          </li>
        )}
      </ul>

      {report.others.length > 0 && <h3 className="settings-head">{`Other apps on this ${machine}`}</h3>}
      {report.others.length > 0 && (
        <ul className="settings-list ram-others" title="Listed by name and size only. Realm never stops, slows or reads another app.">
          {report.others.map((o) => (
            <li key={o.name} className="settings-row">
              <div className="settings-row-main"><span className="settings-row-name">{o.name}</span></div>
              <span className="ram-size">{bytesLabel(sizeOf(o))}</span>
            </li>
          ))}
        </ul>
      )}

      {!unread && (
        <p className="settings-hint">
          {report.measure === "footprint"
            ? "Sizes are memory footprint, as Activity Monitor's Memory column shows it: what a process holds in RAM, in the compressor and in swap."
            : "Sizes are resident memory: this system does not report what was compressed or swapped out."}
        </p>
      )}
    </>
  );
}

/** The four slices of Realm's total the bar draws, each a series colour: identity, never state. */
const SLICES = [
  { id: "windows", label: "Realm's windows", colour: "var(--series-1)" },
  { id: "gpu", label: "GPU", colour: "var(--series-7)" },
  { id: "agents", label: "Agents", colour: "var(--series-2)" },
  { id: "other", label: "Everything else", colour: "var(--series-5)" },
] as const;
type SliceId = (typeof SLICES)[number]["id"];

/** Realm's total cut four ways: the windows less their GPU process, the GPU, the engines and MCP
 *  servers agents run, and the rest (terminals, browsers, Laya, simulators, the server). */
export function memorySlices(report: ResourceReport): Record<SliceId, number> {
  const gpu = report.parts.filter((p) => p.category === "app" && p.id.startsWith("app:gpu")).reduce((n, p) => n + sizeOf(p), 0);
  const out: Record<SliceId, number> = { windows: 0, gpu, agents: 0, other: 0 };
  for (const c of report.categories) {
    if (c.category === "app") out.windows += Math.max(0, sizeOf(c) - gpu);
    else if (c.category === "engines" || c.category === "mcp") out.agents += sizeOf(c);
    else out.other += sizeOf(c);
  }
  return out;
}

const PRESSURE_STATE: Record<MemoryPressure, string> = { normal: "ok", warn: "warn", critical: "over", unknown: "unknown" };

/** The ring's arc: three quarters of a circle, open at the foot. */
const GAUGE_R = 52, GAUGE_SWEEP = 0.75, GAUGE_LEN = 2 * Math.PI * GAUGE_R;

/** How the Mac is doing and what Realm holds of it: the pressure gauge, Realm's total split into a
 *  stacked bar, and swap and load as meters. */
function Health({ report, machine }: { report: ResourceReport; machine: string }) {
  const m = report.machine;
  // In use is what macOS does not call available. Where it cannot say, no arc is drawn: an empty
  // gauge would itself be a reading.
  const used = m.availablePercent === null ? null : 100 - m.availablePercent;
  const slices = memorySlices(report);
  const total = SLICES.reduce((n, s) => n + slices[s.id], 0);
  const swap = m.swap && m.swap.totalBytes > 0 ? m.swap : null;
  const load = m.load[0] / m.cpus;
  const meterState = (ratio: number) => (ratio >= 1 ? "over" : ratio >= 0.8 ? "warn" : undefined);
  return (
    <section className="sp-card ram-health">
      <div className="ram-health-top">
        <div className="ram-gauge" data-state={PRESSURE_STATE[m.pressure]} role="meter" aria-label="Memory in use"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={used ?? undefined} aria-valuetext={used === null ? PRESSURE_WORD[m.pressure] : `${used}% in use, ${PRESSURE_WORD[m.pressure]}`}
          title={capabilities().os === "mac"
            ? "Pressure is macOS's own reading, the one Activity Monitor colours, counted as short whenever the Mac is swapping out between two readings too."
            : "Pressure is the kernel's own reading: how much of the last ten seconds work spent waiting on memory."}>
          <svg viewBox="0 0 128 128" aria-hidden="true">
            <circle className="ram-gauge-track" cx="64" cy="64" r={GAUGE_R} strokeDasharray={`${GAUGE_LEN * GAUGE_SWEEP} ${GAUGE_LEN}`} />
            {used !== null && (
              <circle className="ram-gauge-fill" cx="64" cy="64" r={GAUGE_R}
                strokeDasharray={`${GAUGE_LEN * GAUGE_SWEEP * Math.min(100, Math.max(0, used)) / 100} ${GAUGE_LEN}`} />
            )}
          </svg>
          <span className="ram-gauge-value">{used === null ? "–" : `${used}%`}</span>
          <span className="ram-gauge-unit">in use</span>
        </div>
        <div className="ram-health-words">
          <span className="ram-pressure">{PRESSURE_WORD[m.pressure]}</span>
          {m.pressureWhy && <span className="settings-row-detail">{m.pressureWhy}</span>}
          <span className="ram-holding">Realm is holding <span className="ram-size">{bytesLabel(sizeOf(report.realm))}</span></span>
          <span className="settings-row-detail">
            {[
              m.totalBytes > 0 ? `of this ${machine}'s ${bytesLabel(m.totalBytes)}` : null,
              `${report.realm.processes} ${report.realm.processes === 1 ? "process" : "processes"}`,
            ].filter(Boolean).join(" · ")}
          </span>
        </div>
      </div>

      {total > 0 && (
        <div className="ram-split-wrap">
          <div className="ram-split" aria-hidden="true">
            {SLICES.filter((s) => slices[s.id] > 0).map((s) => <span key={s.id} style={{ flex: slices[s.id], background: s.colour }} />)}
          </div>
          <ul className="ram-key">
            {SLICES.filter((s) => slices[s.id] > 0).map((s) => (
              <li key={s.id}><b style={{ background: s.colour }} /><span>{s.label}</span><span className="ram-size">{bytesLabel(slices[s.id])}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className="ram-meters">
        {swap && (
          <div className="ram-meter">
            <div className="ram-meter-head"><span>Swap</span><span className="ram-size">{`${bytesLabel(swap.usedBytes)} of ${bytesLabel(swap.totalBytes)}`}</span></div>
            <div className="sp-meter" data-state={meterState(swap.usedBytes / swap.totalBytes)} role="meter" aria-label="Swap in use"
              aria-valuemin={0} aria-valuemax={swap.totalBytes} aria-valuenow={swap.usedBytes}>
              <span style={{ width: `${Math.min(100, (swap.usedBytes / swap.totalBytes) * 100)}%` }} />
            </div>
          </div>
        )}
        <div className="ram-meter" title="The one-minute load average against the cores it runs on: past 100%, work is queueing.">
          <div className="ram-meter-head"><span>Load</span><span className="ram-size">{`${m.load[0].toFixed(1)} on ${m.cpus} cores`}</span></div>
          <div className="sp-meter" data-state={meterState(load)} role="meter" aria-label="Load"
            aria-valuemin={0} aria-valuemax={m.cpus} aria-valuenow={m.load[0]}>
            <span style={{ width: `${Math.min(100, load * 100)}%` }} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** One category's total, folding open to its parts, heaviest first. */
function Category({ category, size, parts }: { category: ResourceCategory; size: number; parts: ResourcePart[] }) {
  const label = RESOURCE_CATEGORY_LABEL[category];
  return (
    <li className="ram-cat">
      <details>
        <summary aria-label={`${label}, ${bytesLabel(size)}`}>
          <Icon name="chevronRight" size={12} className="disclosure-mark" />
          <span className="settings-row-name">{label}</span>
          <span className="ram-size">{bytesLabel(size)}</span>
        </summary>
        <ul className="ram-cat-parts">
          {parts.map((p) => (
            <li key={p.id} className="ram-cat-part">
              <span className="ram-part-main">
                <span className="ram-part-name">{p.label}</span>
                {p.detail && <span className="settings-row-detail">{p.detail}</span>}
              </span>
              <span className="ram-size">{bytesLabel(sizeOf(p))}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
