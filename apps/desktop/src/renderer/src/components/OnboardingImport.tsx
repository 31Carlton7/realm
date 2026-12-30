import { type ImportSource, type SessionImportProgress } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../rpc/client";
import { useApp } from "../state/store";
import { OnboardingAgentMark, OnboardingGlyph as Glyph } from "./OnboardingGlyph";
import { Spinner } from "./Spinner";

export const SOURCE_NAMES: Record<ImportSource, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };

/** The app's own import page, where a source left out or a session that did not come over is brought later. */
const IMPORT_PAGE = "Settings ▸ Import";
export const IMPORT_FAILED = `Some past sessions could not be brought over. Try again from ${IMPORT_PAGE}.`;

const sessions = (n: number, past = "") => `${n.toLocaleString("en-US")} ${past}${n === 1 ? "session" : "sessions"}`;

/** A source with past sessions to bring, and how many an import would bring now. */
type FoundSource = { source: ImportSource; sessions: number };

/** What setup found of the agents' past sessions on this Mac: still looking, the sources that hold
 *  some, or none. The scan is a pure read of their folders; nothing is brought over until Continue. */
export type PastWork = { state: "looking" } | { state: "found"; sources: FoundSource[] } | { state: "none" };

/** Starts looking as setup opens, on Welcome, so Bring your work with you is ready when it is reached.
 *  A new `again` looks once more, keeping the last answer up until the new one is in. */
export function usePastWork(again = ""): PastWork {
  const importScan = useApp((s) => s.importScan);
  const [work, setWork] = useState<PastWork>({ state: "looking" });
  useEffect(() => {
    let live = true;
    importScan().then((scan) => {
      const sources = scan.sources.filter((s) => s.available && s.pending > 0).map((s) => ({ source: s.source, sessions: s.pending }));
      if (live) setWork(sources.length ? { state: "found", sources } : { state: "none" });
    }, (e: unknown) => {
      // A scan that fails finds nothing: setup goes on without the step rather than showing the error.
      console.error(e);
      if (live) setWork({ state: "none" });
    });
    return () => { live = false; };
  }, [importScan, again]);
  return work;
}

/** How the import setup started stands. `total` is null until the daemon has counted what it brings. */
export type ImportRun =
  | { phase: "idle" }
  | { phase: "running"; total: number | null; done: number }
  | { phase: "done"; brought: number }
  | { phase: "failed" };

const active = (job: SessionImportProgress) => job.phase === "scanning" || job.phase === "importing";

function importRun(job: SessionImportProgress | null): ImportRun {
  if (!job || job.phase === "cancelled") return { phase: "idle" };
  const total = job.sources.reduce((n, s) => n + s.total, 0);
  const failed = job.sources.reduce((n, s) => n + s.failed, 0);
  if (job.phase === "failed" || (job.phase === "completed" && failed > 0)) return { phase: "failed" };
  if (job.phase === "completed") return { phase: "done", brought: job.imported };
  return { phase: "running", total: job.phase === "scanning" ? null : total, done: job.sources.reduce((n, s) => n + s.done, 0) };
}

/**
 * The daemon's import of past sessions, which carries on after setup moves on. It is read on mount and
 * followed through its broadcasts, so a reload shows where it really is; a job the daemon lost when it
 * went away reads as failed, and starting again brings only what is still missing. A failure goes to
 * the console; setup never shows it as a popup.
 */
export function useSessionImport(profileId: string, enabled = true) {
  const keepOnboardingPending = useApp((s) => s.keepOnboardingPending);
  const connected = useApp((s) => s.connectionState === "connected");
  const [job, setJob] = useState<SessionImportProgress | null>(null);
  const [asked, setAsked] = useState<ImportSource[] | null>(null);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    return rpc().on("import.sessions.progress", setJob);
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !connected) return;
    let live = true;
    rpc().call("import.sessions.status", {}).then((status) => {
      if (live) setJob((had) => status ?? (had && active(had) ? { ...had, phase: "failed" } : had));
    }, (e: unknown) => console.error(e));
    return () => { live = false; };
  }, [enabled, connected]);

  // The job that was current when Continue was pressed: until the daemon answers with another, the
  // import is under way with nothing counted yet.
  const [waiting, setWaiting] = useState<string | null | undefined>(undefined);
  const start = (sources: ImportSource[]) => {
    setAsked(sources);
    setRefused(false);
    setWaiting(job?.jobId ?? null);
    void (async () => {
      // The import makes spaces as it goes, and setup must still open on the next launch.
      await keepOnboardingPending();
      const answer = await rpc().call("import.sessions.start", { profileId: profileId || undefined, sources });
      // A broadcast of the same job that got here first is the newer word on it.
      setJob((had) => had?.jobId === answer.jobId ? had : answer);
      // Answered, even when it is with the job that was already there.
      setWaiting(undefined);
    })().catch((e: unknown) => { console.error(e); setRefused(true); });
  };
  const run: ImportRun = refused ? { phase: "failed" }
    : waiting !== undefined && (job?.jobId ?? null) === waiting ? { phase: "running", total: null, done: 0 }
    : importRun(job);
  return { run, asked, jobId: job?.jobId ?? null, start };
}

/** The step's own row in the sidebar of steps while the import runs, once it is done, or when it failed. */
export function ImportProgressRow({ run, current }: { run: Exclude<ImportRun, { phase: "idle" }>; current: boolean }) {
  const className = `sb-row import-progress${current ? " on" : ""}`;
  if (run.phase === "failed") {
    return <li className={className} data-failed aria-current={current ? "step" : undefined}>
      <Glyph name="Alert02" size={15} className="failed" /><span className="t">{IMPORT_FAILED}</span>
    </li>;
  }
  if (run.phase === "done") {
    return <li className={className} aria-current={current ? "step" : undefined}>
      <Glyph name="Tick02" size={15} className="complete" />
      <span className="t">{run.brought ? `${sessions(run.brought)} brought over` : "Past sessions brought over"}</span>
    </li>;
  }
  const share = run.total ? run.done / run.total : 0;
  return <li className={className} aria-current={current ? "step" : undefined}>
    {run.total === null ? <Spinner size={14} /> : <ProgressRing share={share} />}
    <span className="t">{run.total === null ? "Bringing over past sessions" : `Bringing over ${sessions(run.total)}`}</span>
  </li>;
}

/** A quiet ring that fills with the accent as the sessions come over. */
function ProgressRing({ share }: { share: number }) {
  return <svg className="import-ring" width={15} height={15} viewBox="0 0 16 16" aria-hidden="true">
    <circle cx={8} cy={8} r={6} pathLength={100} />
    <circle cx={8} cy={8} r={6} pathLength={100} className="fill" strokeDashoffset={100 - Math.round(share * 100)} />
  </svg>;
}

/**
 * A card for each source found, ticked to begin with. The whole card is the checkbox's label, so a
 * click anywhere on it or Space on its box unticks it, and Tab reaches each one. Once the import has
 * started the cards say so and hold still.
 */
export function ImportStep({ work, run, asked, left, onToggle }: {
  work: PastWork; run: ImportRun; asked: ImportSource[] | null; left: readonly ImportSource[];
  onToggle: (source: ImportSource, bring: boolean) => void;
}) {
  if (work.state === "looking") {
    return <div className="import-found" aria-busy="true">
      <div className="import-row sq-lg"><Spinner size={14} /><span className="row-copy"><strong>Looking for past sessions</strong></span></div>
    </div>;
  }
  if (work.state === "none") return null;
  const underway = run.phase === "running" || run.phase === "done";
  return <fieldset className="import-found" aria-label="Past sessions to bring" disabled={underway || undefined}>
    {work.sources.map(({ source, sessions: n }) => {
      const bring = underway ? !asked || asked.includes(source) : !left.includes(source);
      const words = !underway ? sessions(n, "past ")
        : !bring ? `Left here. ${IMPORT_PAGE} can bring them later.`
        : run.phase === "done" ? "Brought over" : "Coming over in the background";
      return <label key={source} className="import-row import-card sq-lg">
        <span className="agent-mark"><OnboardingAgentMark kind={source === "cursor" ? "acp:cursor" : source} size={23} /></span>
        <span className="row-copy"><strong>{SOURCE_NAMES[source]}</strong><small>{words}</small></span>
        <input type="checkbox" className="checkbox" name="import-source" value={source} checked={bring}
          onChange={(e) => onToggle(source, e.currentTarget.checked)} />
      </label>;
    })}
  </fieldset>;
}
