import { ImportSourceSchema, SYSTEM_BROWSER_FRAME, type ImportSource, type SessionImportProgress } from "@realm/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PairingCode, PairSheet, useClock, usePhonePairing } from "../panes/settings/DevicesPanel";
import { qrCode } from "../panes/settings/devices";
import { rpc } from "../rpc/client";
import { createPortal } from "react-dom";
import { useApp } from "../state/store";
import { OnboardingAgentMark, OnboardingGlyph as Glyph } from "./OnboardingGlyph";

const TESTFLIGHT_INVITE = "https://testflight.apple.com/join/YJEqF6ZM";
const testFlightCode = qrCode(TESTFLIGHT_INVITE);

function OnboardingDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal?.();
    return () => { panel?.close?.(); };
  }, []);
  return createPortal(
    <dialog ref={dialog} className="onboarding-sheet ob-dialog" aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      {...(typeof HTMLDialogElement.prototype.showModal !== "function" ? { open: true } : {})}>
      {children}
    </dialog>, document.body);
}

function PairProgress({ step }: { step: number }) {
  return <ol className="flow-steps" aria-label="Pairing progress">
    {["Install Realm", "Pair iPhone", "Done"].map((label, i) =>
      <li key={label} aria-current={step === i ? "step" : undefined}>
        {i < step ? <Glyph name="Tick02" size={14} /> : i + 1}<span>{label}</span>
      </li>)}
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
  const now = useClock(1000);
  const live = !!shown && remote?.pairing?.windowId === shown.windowId;
  const asked = shown && request?.windowId === shown.windowId ? request : null;

  if (shown && asked) {
    return <PairSheet pairing={shown} request={asked} live={live}
      offline={remote?.state === "offline"} starting={starting} answering={answering}
      onClose={close} onRestart={pair} onBack={closeSheet} className="onboarding-sheet" progress={<PairProgress step={1} />}
      onAnswer={(accept) => answer(asked, accept, onPaired)} />;
  }

  const title = paired ? "iPhone paired" : shown ? "Scan the pairing code" : "Get Realm on your iPhone";
  const usable = shown && live && shown.expiresAt > now;
  return <OnboardingDialog title={title} onClose={close}>
    <PairProgress step={paired ? 2 : shown ? 1 : 0} />
    <div className="pair-body">
      {paired ? <div className="paired-mark"><Glyph name="SmartPhone01" size={38} /><span><Glyph name="Tick02" size={15} /></span></div>
        : usable ? <PairingCode code={qrCode(shown.url)} target={148} />
        : shown ? <div className="pair-code-gone">
          <p>This code no longer works.</p>
          <button type="button" className="ob-btn lg secondary" disabled={starting} onClick={pair}>Show a new code</button>
        </div>
        : <a href={TESTFLIGHT_INVITE} target={SYSTEM_BROWSER_FRAME} title="Open TestFlight invite">
          <PairingCode code={testFlightCode} label="QR code for Realm’s public TestFlight invite" target={148} />
        </a>}
      <h2>{title}</h2>
      <p>{paired ? "You can now follow sessions and reply from Realm on your iPhone."
        : shown ? "Open Realm on your iPhone and tap Scan QR Code. Then approve the request on this Mac."
        : "Scan with Camera to open the Realm beta invite. Install TestFlight first if you don’t have it."}</p>
      {usable && <span className="pair-wait" role="status"><span className="waiting" />
        {remote?.state === "offline" ? "Can’t reach the relay" : "Waiting for iPhone"}</span>}
    </div>
    <footer className="dialog-actions">
      {paired ? <button type="button" className="ob-btn lg primary" onClick={close}>Done</button>
        : shown ? <button type="button" className="ob-btn lg ghost" onClick={closeSheet}>Back</button>
        : <>
          <button type="button" className="ob-btn lg ghost" onClick={() => run(async () => {
            await navigator.clipboard.writeText(TESTFLIGHT_INVITE);
            setCopied(true);
          })}>Copy link<Glyph name="Copy01" size={15} /></button>
          <span className="copy-status" role="status">{copied ? "Copied" : ""}</span>
          <button type="button" className="ob-btn lg primary" disabled={starting} onClick={pair}>
            {starting ? "Making a code…" : "Realm is installed"}
          </button>
        </>}
    </footer>
  </OnboardingDialog>;
}

const SOURCE_NAMES: Record<ImportSource, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };

export function OnboardingExtras({ visible, profileId, onOpenLibrary }: { visible: boolean; profileId: string; onOpenLibrary: () => void }) {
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
  const done = progress?.phase === "completed";
  const title = failure ? "Couldn’t import past sessions"
    : done ? `Imported ${progress.imported} ${progress.imported === 1 ? "session" : "sessions"} from ${progress.projectsImported} ${progress.projectsImported === 1 ? "project" : "projects"}`
    : progress?.phase === "cancelled" ? "Import cancelled"
    : scanning ? "Finding past sessions" : "Importing past sessions";

  if (!visible) return null;
  return (
    <>
      <div className="extras-list">
        <div className="onboarding-extra sq-lg">
          <span className="row-glyph"><Glyph name="SmartPhone01" size={21} /></span>
          <span className="row-copy"><strong>Pair an iPhone</strong><small>{paired ? "iPhone paired" : "Read sessions and reply from your phone."}</small></span>
          <button type="button" className="ob-btn lg secondary" onClick={() => setSheet("pair")}>{paired ? "View" : "Pair…"}</button>
        </div>
        <div className="onboarding-extra sq-lg">
          <span className="row-glyph"><Glyph name="Download01" size={21} /></span>
          <span className="row-copy"><strong>Import past sessions</strong><small>
            {done ? `${progress.imported} sessions imported` : progress?.phase === "importing" ? "Importing in the background…" : "Bring over history from coding agents on this Mac."}
          </small></span>
          <button type="button" className="ob-btn lg secondary" onClick={() => void start()}>
            {progress && (active || done) ? "View progress" : "Import…"}
          </button>
        </div>
      </div>
      {sheet === "pair" && <PairPhone onClose={close} paired={paired} onPaired={() => setPaired(true)} />}
      {sheet === "import" && (
        <OnboardingDialog title={title} onClose={close}>
          <span className={done ? "import-glyph done" : "import-glyph"}><Glyph name={done ? "Tick02" : "Download01"} size={23} /></span>
          <h2>{title}</h2>
          {failure ? <p role="alert">{failure}</p> : <p>{
            scanning ? "Looking for coding agent history on this Mac. Source files are read-only."
              : done ? "Your past sessions are ready to open in Library."
              : active ? "You can keep setting up Realm while the import finishes." : ""
          }</p>}
          <section className="import-sources" aria-label="Import sources">
            {ImportSourceSchema.options.map((source) => {
              const entry = progress?.sources.find((row) => row.source === source);
              return <div className="import-source" key={source}>
                <OnboardingAgentMark kind={source === "cursor" ? "acp:cursor" : source} size={20} />
                <div className="source-progress">
                  <div><strong>{SOURCE_NAMES[source]}</strong>
                    <span>{active && scanning ? "Checking…" : !entry?.available ? "No history found" : active ? `${entry.done} of ${entry.total}` : `${entry.imported} sessions`}</span>
                  </div>
                  {active && !scanning && entry && entry.total > 0 &&
                    <progress aria-label={`${SOURCE_NAMES[source]} import`} max={entry.total} value={entry.done} />}
                </div>
              </div>;
            })}
          </section>
          <footer className="dialog-actions">
            <span className="import-total" role="status">{active && !scanning ? `${progress?.imported ?? 0} of ${progress?.sources.reduce((total, source) => total + source.total, 0) ?? 0} sessions imported` : ""}</span>
            {active ? <>
              {jobId && <button type="button" className="ob-btn lg ghost" disabled={cancelling} onClick={() => void cancel()}>
                {cancelling ? "Cancelling…" : "Cancel import"}
              </button>}
              <button type="button" className="ob-btn lg secondary" onClick={close}>Continue in background</button>
            </> : done ? <>
              <button type="button" className="ob-btn lg ghost" onClick={close}>Done</button>
              <button type="button" className="ob-btn lg primary" onClick={() => { close(); onOpenLibrary(); }}>Open Library</button>
            </> : <button type="button" className="ob-btn lg primary" onClick={close}>Done</button>}
          </footer>
        </OnboardingDialog>
      )}
    </>
  );
}
