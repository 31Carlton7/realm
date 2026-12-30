import { type ImportSource } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../rpc/client";
import { useApp } from "../state/store";
import { OnboardingAgentMark } from "./OnboardingGlyph";
import { Spinner } from "./Spinner";

export const SOURCE_NAMES: Record<ImportSource, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };

/** What setup found of the agents' past sessions on this Mac: still looking, the sources that hold
 *  some, or none. The scan is a pure read of their folders; nothing is brought over until Continue. */
export type PastWork = { state: "looking" } | { state: "found"; sources: ImportSource[] } | { state: "none" };

/** Starts looking as setup opens, on Welcome, so Bring your work with you is ready when it is reached. */
export function usePastWork(): PastWork {
  const importScan = useApp((s) => s.importScan);
  const [work, setWork] = useState<PastWork>({ state: "looking" });
  useEffect(() => {
    let live = true;
    importScan().then((scan) => {
      const sources = scan.sources.filter((s) => s.available && s.sessions > 0).map((s) => s.source);
      if (live) setWork(sources.length ? { state: "found", sources } : { state: "none" });
    }, (e: unknown) => {
      // A scan that fails finds nothing: setup goes on without the step rather than showing the error.
      console.error(e);
      if (live) setWork({ state: "none" });
    });
    return () => { live = false; };
  }, [importScan]);
  return work;
}

/** Brings the past sessions over in the daemon, which carries on after setup moves to the next step.
 *  A failure goes to the console; setup never shows it as a popup. */
export function useImportStart(profileId: string) {
  const keepOnboardingPending = useApp((s) => s.keepOnboardingPending);
  const [started, setStarted] = useState(false);
  const start = () => {
    if (started) return;
    setStarted(true);
    void (async () => {
      // The import makes spaces as it goes, and setup must still open on the next launch.
      await keepOnboardingPending();
      await rpc().call("import.sessions.start", { profileId: profileId || undefined });
    })().catch((e: unknown) => console.error(e));
  };
  return { started, start };
}

export function ImportStep({ work, started }: { work: PastWork; started: boolean }) {
  if (work.state === "looking") {
    return <div className="import-found" aria-busy="true">
      <div className="import-row sq-lg"><Spinner size={14} /><span className="row-copy"><strong>Looking for past sessions</strong></span></div>
    </div>;
  }
  if (work.state === "none") return null;
  return <ul className="import-found" aria-label="Past sessions found">
    {work.sources.map((source) => (
      <li key={source} className="import-row sq-lg">
        <span className="agent-mark"><OnboardingAgentMark kind={source === "cursor" ? "acp:cursor" : source} size={21} /></span>
        <span className="row-copy"><strong>{SOURCE_NAMES[source]}</strong><small>{started ? "Coming over in the background" : "Past sessions on this Mac"}</small></span>
      </li>
    ))}
  </ul>;
}
