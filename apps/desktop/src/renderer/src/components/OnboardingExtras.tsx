import { SYSTEM_BROWSER_FRAME } from "@realm/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PairingCode, useClock, usePhonePairing } from "../panes/settings/DevicesPanel";
import testFlightCode from "../assets/onboarding/testflight.png";
import { phoneModelName, qrCode } from "../panes/settings/devices";
import { createPortal } from "react-dom";
import { useApp } from "../state/store";
import { OnboardingGlyph as Glyph } from "./OnboardingGlyph";

const TESTFLIGHT_INVITE = "https://testflight.apple.com/join/YJEqF6ZM";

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

export function PairPhone({ onClose, paired, onPaired }: { onClose: () => void; paired: boolean; onPaired: () => void }) {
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

  const code = useMemo(() => shown && qrCode(shown.url), [shown]);
  const usable = shown && live && shown.expiresAt > now;
  const title = paired ? "iPhone paired" : asked ? `Pair ${asked.name}?`
    : shown ? "Scan the pairing code" : "Get Realm on your iPhone";

  return <OnboardingDialog title={title} onClose={close}>
    <PairProgress step={paired ? 2 : shown ? 1 : 0} />
    <div className="pair-body">
      {paired ? <div className="paired-mark"><Glyph name="SmartPhone01" size={38} /><span><Glyph name="Tick02" size={15} /></span></div>
        : (usable || asked) && code ? <PairingCode code={code} className="pair-code" />
        : shown ? <div className="pair-code-placeholder">
          <p>This code no longer works.</p>
          <button type="button" className="ob-btn lg secondary" disabled={starting} onClick={pair}>Show a new code</button>
        </div>
        : <a href={TESTFLIGHT_INVITE} target={SYSTEM_BROWSER_FRAME} title="Open TestFlight invite">
          <img className="pair-code" src={testFlightCode} width={148} height={148} alt="QR code for Realm’s public TestFlight invite" />
        </a>}
      <h2>{title}</h2>
      <p>{paired ? "You can now follow sessions and reply from Realm on your iPhone."
        : asked ? `${phoneModelName(asked.model)}. It can read every session on this Mac and answer for you.`
        : usable ? "Open Realm on your iPhone and tap Scan QR Code. Then approve the request on this Mac."
        : shown ? "Open Realm on your iPhone when the new code is ready."
        : "Scan with Camera to open the Realm beta invite. Install TestFlight first if you don’t have it."}</p>
      {(usable || asked) && <span className="pair-wait" role="status"><span className="waiting" />
        {asked ? "Pairing request received" : remote?.state === "offline" ? "Can’t reach the relay" : "Waiting for iPhone"}</span>}
    </div>
    <footer className="dialog-actions">
      {paired ? <button type="button" className="ob-btn lg primary" onClick={close}>Done</button>
        : asked ? <>
          <button type="button" className="ob-btn lg ghost" disabled={answering !== null} onClick={() => answer(asked, false)}>Cancel</button>
          <button type="button" className="ob-btn lg primary" disabled={answering !== null} onClick={() => answer(asked, true, onPaired)}>
            {answering === true ? "Pairing…" : "Approve pairing"}
          </button>
        </> : shown ? <button type="button" className="ob-btn lg ghost" onClick={closeSheet}>Back</button>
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

/** Choose each step's last step until pairing moves to a card on Home: one card that opens the
 *  pairing dialog. */
export function OnboardingPhone() {
  const [open, setOpen] = useState(false);
  const [paired, setPaired] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <div className="onboarding-extra sq-lg">
        <span className="row-glyph"><Glyph name="SmartPhone01" size={21} /></span>
        <span className="row-copy"><strong>Pair an iPhone</strong><small>{paired ? "iPhone paired" : "Read sessions and reply from your phone."}</small></span>
        <button type="button" className="ob-btn lg secondary" onClick={() => setOpen(true)}>{paired ? "View" : "Pair…"}</button>
      </div>
      {open && <PairPhone onClose={close} paired={paired} onPaired={() => setPaired(true)} />}
    </>
  );
}
