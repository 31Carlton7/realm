import { AGENT_META, ImportSourceSchema, SYSTEM_BROWSER_FRAME, type ImportSource, type SessionImportProgress } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { PairingCode, PairSheet, usePhonePairing } from "../panes/settings/DevicesPanel";
import { qrCode } from "../panes/settings/devices";
import { rpc } from "../rpc/client";
import { useApp } from "../state/store";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";

const TESTFLIGHT_INVITE = "https://testflight.apple.com/join/YJEqF6ZM";
const testFlightCode = qrCode(TESTFLIGHT_INVITE);

function PairProgress({ step }: { step: number }) {
  return <ol className="onboarding-pair-progress" aria-label="Pairing progress">
    {["Install Realm", "Pair iPhone", "Done"].map((label, i) =>
      <li key={label} aria-current={step === i ? "step" : undefined}>{label}</li>)}
  </ol>;
}

function PairPhone({ onClose, paired, onPaired }: { onClose: () => void; paired: boolean; onPaired: () => void }) {
  const remote = useApp((s) => s.remote);
  const refreshRemote = useApp((s) => s.refreshRemote);
  const request = useApp((s) => s.pairRequest);
  const run = useApp((s) => s.run);
  const { shown, starting, answering, pair, answer, closeSheet } = usePhonePairing();
  const [copied, setCopied] = useState(false);
  const close = useCallback(() => { closeSheet(); onClose(); }, [closeSheet, onClose]);
  useEffect(() => { void refreshRemote(); }, [refreshRemote]);

  if (paired) {
    return (
      <Sheet title="iPhone paired" onClose={close} className="onboarding-sheet"
        footer={<button type="button" className="btn primary" onClick={close}>Done</button>}>
        <PairProgress step={2} />
        <div className="onboarding-testflight"><Icon name="simulator" size={20} /><p className="onboarding-note">You can now follow sessions and reply from Realm on your iPhone.</p></div>
      </Sheet>
    );
  }
  if (shown) {
    const asked = request?.windowId === shown.windowId ? request : null;
    return <PairSheet pairing={shown} request={asked} live={remote?.pairing?.windowId === shown.windowId}
      offline={remote?.state === "offline"} starting={starting} answering={answering}
      onClose={close} onRestart={pair} onBack={closeSheet} className="onboarding-sheet" progress={<PairProgress step={1} />}
      onAnswer={(accept) => { if (asked) answer(asked, accept, onPaired); }} />;
  }

  return (
    <Sheet title="Get Realm on your iPhone" onClose={close} width={440} className="onboarding-sheet"
      footer={<>
        <button type="button" className="btn" onClick={() => run(async () => {
          await navigator.clipboard.writeText(TESTFLIGHT_INVITE);
          setCopied(true);
        })}>{copied ? "Copied" : "Copy link"}</button>
        <button type="button" className="btn primary" disabled={starting} onClick={pair}>
          {starting ? "Making a code…" : "I have it installed"}
        </button>
      </>}>
      <PairProgress step={0} />
      <div className="onboarding-testflight">
        <PairingCode code={testFlightCode} label="QR code for Realm’s TestFlight invite" target={148} />
        <p className="onboarding-note">Scan with Camera to open the beta invite. Install TestFlight first if you need it.</p>
        <a href={TESTFLIGHT_INVITE} target={SYSTEM_BROWSER_FRAME}>Open TestFlight invite</a>
      </div>
    </Sheet>
  );
}

const SOURCE_NAMES: Record<ImportSource, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };

export function OnboardingExtras({ visible, profileId }: { visible: boolean; profileId: string }) {
  const keepOnboardingPending = useApp((s) => s.keepOnboardingPending);
  const [sheet, setSheet] = useState<"pair" | "import" | null>(null);
  const [paired, setPaired] = useState(false);
  const [progress, setProgress] = useState<SessionImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const starting = useRef(false);
  const close = useCallback(() => setSheet(null), []);
  const jobId = progress?.jobId;
  const scanning = !progress || progress.phase === "scanning";
  const active = !error && (scanning || progress?.phase === "importing");

  useEffect(() => {
    if (!jobId || !active) return;
    let current = true;
    let receivedEvent = false;
    const off = rpc().on("import.sessions.progress", (next) => {
      if (next.jobId !== jobId) return;
      receivedEvent = true;
      setProgress(next);
    });
    // The scan can finish before the start reply reaches the renderer.
    void rpc().call("import.sessions.status", {}).then((next) => {
      if (current && !receivedEvent && next?.jobId === jobId) setProgress(next);
    }, () => {});
    return () => { current = false; off(); };
  }, [jobId, active]);

  const start = async () => {
    setSheet("import");
    if (starting.current || (progress && progress.phase !== "failed" && progress.phase !== "cancelled")) return;
    starting.current = true;
    setProgress(null);
    setError(null);
    try {
      await keepOnboardingPending();
      setProgress(await rpc().call("import.sessions.start", { profileId: profileId || undefined }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      starting.current = false;
    }
  };

  const cancel = async () => {
    if (!jobId || cancelling) return;
    setCancelling(true);
    try {
      await rpc().call("import.sessions.cancel", { jobId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelling(false);
    }
  };

  const failure = error ?? progress?.error;
  const title = failure ? "Couldn’t import past sessions"
    : progress?.phase === "completed" ? "Past sessions imported"
    : progress?.phase === "cancelled" ? "Import cancelled"
    : scanning ? "Finding past sessions" : "Importing past sessions";

  if (!visible) return null;
  return (
    <>
      <div className="onboarding-extras">
        <div className="onboarding-extra">
          <Icon name="simulator" size={20} />
          <div><strong>Pair an iPhone</strong><p>{paired ? "iPhone paired" : "Read sessions and reply from your phone."}</p></div>
          <button type="button" className="btn" onClick={() => setSheet("pair")}>{paired ? "View" : "Pair…"}</button>
        </div>
        <div className="onboarding-extra">
          <Icon name="download" size={20} />
          <div><strong>Import past sessions</strong><p>Bring over history from coding agents on this Mac.</p></div>
          <button type="button" className="btn" onClick={() => void start()}>
            {progress && active ? "View progress" : progress?.phase === "completed" ? "View results" : "Import…"}
          </button>
        </div>
      </div>
      {sheet === "pair" && <PairPhone onClose={close} paired={paired} onPaired={() => setPaired(true)} />}
      {sheet === "import" && (
        <Sheet title={title} width={500} onClose={close} className="onboarding-sheet"
          footer={active ? <>
            <button type="button" className="btn" disabled={!jobId || cancelling} onClick={() => void cancel()}>
              {cancelling ? "Cancelling…" : "Cancel import"}
            </button>
            <button type="button" className="btn" onClick={close}>Continue in background</button>
          </> : <button type="button" className="btn primary" onClick={close}>Done</button>}>
          {failure && <p role="alert" className="onboarding-note">{failure}</p>}
          {active && scanning && <p className="onboarding-import-status" role="status"><Spinner size={14} /> Looking for coding agent history on this Mac. Source files are read-only.</p>}
          {!active && progress && <p className="onboarding-import-status" role="status">
            {progress.imported} {progress.imported === 1 ? "session" : "sessions"} imported from {progress.projectsImported} {progress.projectsImported === 1 ? "project" : "projects"}.
          </p>}
          <ul className="onboarding-import-list" aria-label="Import sources">
            {ImportSourceSchema.options.map((source) => {
              const result = progress?.sources.find((entry) => entry.source === source);
              return <li key={source}>
                <div><Icon name={AGENT_META[source === "cursor" ? "acp:cursor" : source].icon} size={16} colored />
                  <span>{SOURCE_NAMES[source]}</span></div>
                <span>{active && scanning ? "Checking…" : !result?.available ? "No history found" : active ? `${result.done} of ${result.total}` : `${result.imported} imported`}</span>
                {active && !scanning && result && result.total > 0 &&
                  <progress aria-label={`${SOURCE_NAMES[source]} import`} max={result.total} value={result.done} />}
              </li>;
            })}
          </ul>
        </Sheet>
      )}
    </>
  );
}
