import { LAYA_MODES, type LayaAutoInstall, type LayaMode, type LayaStatus } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { CommandCopy } from "../../components/CommandCopy";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { useDissolve } from "../../components/ScrollFades";

/**
 * Laya (local decisions): the local model Realm can ask about every computer step, and the log of
 * what it said (docs/superpowers/specs/2026-09-29-laya-local-decisions.md).
 *
 * A status card, then three rows. The card says what the runtime is actually doing with the one action
 * that moves it on (Install, Try again), and under it the active checkpoint's accuracy as bars, which is
 * what Assist is earned by, beside the one action that can change it, Train. The rows are the request
 * (Off, Shadow or Assist; a request, because the runtime can differ from it) and what Train learns from
 * beyond what Realm ships: the recordings and the log. The long explanations fold into Details.
 *
 * Every state is the server's. Nothing here decides whether an install may start or whether Shadow is
 * allowed; a click that the server would refuse is simply not offered.
 */

const MODE_LABEL: Record<LayaMode, string> = { off: "Off", shadow: "Shadow", assist: "Assist" };

/** The checkpoint's size in MB, for the one step with a real denominator. `LAYA_CHECKPOINT_BYTES`. */
const CHECKPOINT_MB = 846;

export function LayaSection() {
  const laya = useApp((s) => s.laya);
  const loadLaya = useApp((s) => s.loadLaya);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => loadLaya()); }, [run, loadLaya]);
  // Null is "not read yet": a card drawn "Not installed" against an unread status would lie for a frame.
  if (!laya) return <p className="env-empty">Checking…</p>;
  return (
    <div className="sp-laya">
      <div className="sp-card sp-pad sp-laya-card">
        <StateBlock laya={laya} />
        <div className="sp-divide" />
        <AccuracyBlock laya={laya} />
      </div>
      <ul className="sp-card group sp-laya-rows">
        <ModeRow laya={laya} />
        <RecordingsRow laya={laya} />
        <LogRow laya={laya} />
      </ul>
      <details className="sp-twin sp-laya-details">
        <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />Details</summary>
        <p>Shadow asks Laya on every computer step and logs the answer beside what the agent did. Nothing it says reaches the agent, a permission card or the transcript.</p>
        <p>Assist also lets an agent name an element in words and uses Laya's pick when it is sure, never for a purchase, a deletion, a message or a password.</p>
        <p>Train makes a new checkpoint on this Mac from the screens Realm ships, your recordings and your decision log, half an hour to an hour on its GPU with Laya paused, and keeps it only if it scores better.</p>
        <p>To record, open an app on a device, choose Record my use of this app under it, and use the app yourself. Realm reads each new screen of that app and taps nothing.</p>
        <p>The log and the recordings hold the names of what was on screen; a recording keeps no text anyone typed and no long text. Both are kept in {laya.dir || "Realm's folder"} and never leave this Mac.</p>
      </details>
    </div>
  );
}

/** A process's own output under a failure, capped like every job's and dissolving where it scrolls. */
function JobOutput({ text }: { text: string }) {
  const scroller = useRef<HTMLPreElement>(null);
  useDissolve(scroller);
  return <pre className="cli-job-output" ref={scroller}>{text}</pre>;
}

/** A meter, drawn only where a denominator exists: an empty one would be a claim nobody measured. */
function Meter({ label, fraction }: { label: string; fraction: number }) {
  const value = Math.round(fraction * 100);
  return (
    <div className="sp-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span style={{ width: `${value}%` }} />
    </div>
  );
}

function StateBlock({ laya }: { laya: LayaStatus }) {
  const installLaya = useApp((s) => s.installLaya);
  const loadLaya = useApp((s) => s.loadLaya);
  const setLayaMode = useApp((s) => s.setLayaMode);
  const run = useApp((s) => s.run);
  const r = laya.runtime;
  const name = {
    unavailable: "Not available", "needs-python": "Needs Python", "not-installed": "Not installed", installing: "Installing",
    off: "Installed, not running", standby: "Starts when a step needs it", starting: "Starting", ready: "Running",
    failed: r.state === "failed" && r.during === "install" ? "Install failed" : "Stopped after failing to start",
  }[r.state];
  return (
    <div className="sp-laya-block" role="group" data-state={r.state} aria-label={`Laya: ${name}`}>
      <div className="sp-laya-head">
        <span className="sp-dot" data-state={r.state} aria-hidden="true" />
        <span className="lbl">{name}</span>
        <span className="end">
          {/* Plain, like an engine's Install: the Engines page's one accent is Update all. */}
          {r.state === "not-installed" && <button type="button" className="btn" onClick={() => run(() => installLaya())}>Install</button>}
          {r.state === "installing" && <Spinner size={12} />}
          {r.state === "failed" && r.during === "install" && <button type="button" className="btn" onClick={() => run(() => installLaya())}>Install again</button>}
          {r.state === "failed" && r.during === "start" && <button type="button" className="btn" onClick={() => run(() => setLayaMode("shadow"))}>Try again</button>}
          {r.state === "needs-python" && <button type="button" className="btn" onClick={() => run(() => loadLaya())}>Check again</button>}
        </span>
      </div>
      {r.state === "unavailable" && <p className="sp-laya-line">{r.reason}</p>}
      {r.state === "needs-python" && (
        <>
          <p className="sp-laya-line">
            Laya runs under Python 3.10 to 3.14 built for Apple silicon, and Realm found none it can use.
            {r.rejected.length > 0 && ` Turned down: ${r.rejected.map((x) => `${x.path} (${x.why})`).join("; ")}.`}
          </p>
          <CommandCopy command="brew install python@3.13" />
        </>
      )}
      {r.state === "not-installed" && (
        <p className="sp-laya-line">Downloads about 1 GB of PyTorch and 0.8 GB of model weights into {laya.dir}, with Python {r.python.version}.</p>
      )}
      {r.state === "installing" && (
        <>
          <p className="sp-laya-line laya-facts">
            {r.step === "model" && r.fraction !== null ? `Downloading the checkpoint: ${Math.round(r.fraction * CHECKPOINT_MB)} of ${CHECKPOINT_MB} MB` : r.detail}
          </p>
          {r.step === "model" && r.fraction !== null && <Meter label="Checkpoint download" fraction={r.fraction} />}
        </>
      )}
      {r.state === "standby" && (
        <p className="sp-laya-line">
          Stopped after {r.idleMinutes} {r.idleMinutes === 1 ? "minute" : "minutes"} with no step, to give back its memory. The next step loads it again.
        </p>
      )}
      {r.state === "starting" && <p className="sp-laya-line">Loading the checkpoint.</p>}
      {laya.auto && <p className="sp-laya-line laya-auto">{autoLine(laya.auto)}</p>}
      {r.state === "ready" && (
        <p className="sp-laya-line laya-facts" title="Where the checkpoint computes (mps is this Mac's GPU; cpu means it fell back), the median round trip of the recent questions, and the checkpoint every logged row names.">
          <code>{r.device}</code> · {r.p50Ms === null ? "no steps asked yet" : `p50 ${r.p50Ms} ms`} · <code>{r.checkpoint}</code>
        </p>
      )}
      {r.state === "failed" && (
        <>
          {/* The process's or the installer's own last line, verbatim — the words that go into a search. */}
          <p className="sp-laya-line laya-reason">{r.reason}</p>
          {r.detail && (
            <details className="laya-output">
              <summary>Output</summary>
              <JobOutput text={r.detail} />
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** The auto-install's one line: what it waits for, when it tries again, or that it stopped trying. */
export function autoLine(a: LayaAutoInstall): string {
  if (a.state === "waiting") return a.why;
  if (a.state === "retrying") return `Trying again on its own at ${new Date(a.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.`;
  return `Stopped trying on its own after ${a.attempts} attempts.`;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The active checkpoint's held-out evaluation as three bars, and Train. A run replaces the active
 * checkpoint only when it scores better, so the block says afterwards which way it went and why — a
 * run that did not win is a result, not a failure.
 */
function AccuracyBlock({ laya }: { laya: LayaStatus }) {
  const trainLaya = useApp((s) => s.trainLaya);
  const cancelLayaTraining = useApp((s) => s.cancelLayaTraining);
  const run = useApp((s) => s.run);
  const e = laya.evaluation ?? null;
  const t = laya.training ?? { state: "idle" as const };
  const bars = e ? [
    { label: "Picks the right element", value: e.targetAccuracy,
      tip: e.targetNotCopying !== null ? `${pct(e.targetNotCopying)} when the words differ from its label` : undefined },
    { label: "Flags sensitive steps", value: e.sensitiveRecall },
    { label: "Judges steps right", value: e.verifyAccuracy },
  ] : [];
  return (
    <div className="sp-laya-block" role="group" aria-label="Accuracy" data-training={t.state}>
      <div className="sp-laya-head">
        <span className="lbl">Accuracy</span>
        {e && <code className="sp-hash" title={`Scored on ${e.benchmark}: iOS screens and steps this checkpoint never trained on, some of them in apps it never saw.`}>{e.checkpoint}</code>}
        <span className="end">
          {t.state === "running"
            ? <button type="button" className="btn" onClick={() => run(() => cancelLayaTraining())}>Stop</button>
            : <button type="button" className="btn" disabled={!laya.installed} title={laya.installed ? "Make a new checkpoint on this Mac, and keep it only if it scores better." : "Install Laya first."}
                onClick={() => run(() => trainLaya())}>Train</button>}
        </span>
      </div>
      {e ? (
        <div className="sp-laya-bars">
          {bars.map((b) => (
            <div key={b.label} className="sp-laya-bar" title={b.tip}>
              <span className="k">{b.label}</span>
              <Meter label={b.label} fraction={b.value} />
              <span className="sp-num">{pct(b.value)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="sp-laya-line">The active checkpoint has not been scored.</p>
      )}
      {t.state === "running" && (
        <>
          <p className="sp-laya-line laya-facts">{t.detail}</p>
          {t.fraction !== null && <Meter label="Training" fraction={t.fraction} />}
        </>
      )}
      {t.state === "done" && (
        <p className="sp-laya-line laya-train-result">
          {t.activated ? `Now running ${t.checkpoint}. ` : `Kept the checkpoint Laya was running; ${t.checkpoint} was discarded. `}{t.reason}
        </p>
      )}
      {t.state === "failed" && (
        <>
          <p className="sp-laya-line laya-reason">Training failed: {t.reason}</p>
          {t.detail && (
            <details className="laya-output">
              <summary>Output</summary>
              <JobOutput text={t.detail} />
            </details>
          )}
        </>
      )}
      {t.state === "cancelled" && <p className="sp-laya-line">Training stopped. Nothing it made was kept.</p>}
    </div>
  );
}

function ModeRow({ laya }: { laya: LayaStatus }) {
  const setLayaMode = useApp((s) => s.setLayaMode);
  const run = useApp((s) => s.run);
  return (
    <li className="sp-row sp-set">
      <span className="txt">
        <span className="lbl">Ask Laya about each step</span>
        {/* Why Assist is locked, where the locked option can be seen: earned by a measurement, never
            chosen, and the sentence says which measurement. */}
        <span className="cap laya-assist-lock" title={laya.assist.reason ?? undefined}>
          {laya.assist.available ? "Shadow only logs its answers. Assist uses them when it is sure." : laya.assist.reason}
        </span>
      </span>
      {/* Off and Shadow are choices before an install too: Shadow is the default, and the install
          answers it; Off stops the install that starts on its own. Assist waits for a checkpoint. */}
      <fieldset className="sp-seg" aria-label="Laya" disabled={laya.runtime.state === "unavailable"}>
        {LAYA_MODES.map((m) => {
          // Assist stays selectable only while it is already on or the gate is open; the server
          // refuses it otherwise with the same reason shown beside it.
          const locked = m === "assist" && (!laya.installed || (!laya.assist.available && laya.mode !== "assist"));
          return (
            <label key={m} data-on={laya.mode === m || undefined}
              title={locked ? (laya.installed ? laya.assist.reason ?? undefined : "Install Laya first.") : undefined}>
              <input type="radio" name="settings-laya-mode" value={m} checked={laya.mode === m} disabled={locked}
                onChange={() => run(() => setLayaMode(m))} />
              {MODE_LABEL[m]}
            </label>
          );
        })}
      </fieldset>
    </li>
  );
}

/**
 * Screens kept while a person used an app on a device pane — started from under that pane's device,
 * which is why the how-to in Details says where, rather than this row offering a Record of its own with
 * no device to point it at. A recording under way is shown with a Stop, as it is under the device.
 */
function RecordingsRow({ laya }: { laya: LayaStatus }) {
  const stopLayaRecording = useApp((s) => s.stopLayaRecording);
  const deleteLayaRecordings = useApp((s) => s.deleteLayaRecordings);
  const confirmDelete = useApp((s) => s.confirmDelete);
  const run = useApp((s) => s.run);
  // Two steps, as for the log: a recording is an hour of someone using an app, and cannot be re-made.
  const [confirming, setConfirming] = useState(false);
  const rec = laya.recording ?? null;
  const kept = laya.recorded ?? { recordings: 0, screens: 0, apps: [] };
  const count = (n: number) => `${n.toLocaleString()} ${n === 1 ? "screen" : "screens"}`;
  return (
    <li className="sp-row sp-set laya-recordings" data-recording={rec ? "" : undefined}>
      <span className="txt">
        <span className="lbl">Recordings</span>
        <span className="cap laya-facts">
          {rec ? `Recording ${rec.apps.join(", ") || "every app"} on ${rec.device} · ${count(rec.screens)} kept`
            : kept.screens === 0 ? "No screens recorded" : `${count(kept.screens)} of ${kept.apps.join(", ")}`}
        </span>
        {/* The device's own words for why nothing is being kept — a locked phone says so. */}
        {rec?.lastError && <span className="cap laya-reason">Not reading the device: {rec.lastError}</span>}
      </span>
      {rec
        ? <button type="button" className="btn" onClick={() => run(() => stopLayaRecording())}>Stop</button>
        : confirming
          ? <button type="button" className="btn-quiet danger" autoFocus onBlur={() => setConfirming(false)}
              onClick={() => { setConfirming(false); void run(() => deleteLayaRecordings()); }}>Delete {count(kept.screens)}</button>
          : <button type="button" className="btn-quiet danger" disabled={kept.screens === 0}
              onClick={() => (confirmDelete ? setConfirming(true) : run(() => deleteLayaRecordings()))}>Delete recordings</button>}
    </li>
  );
}

function LogRow({ laya }: { laya: LayaStatus }) {
  const deleteLayaLog = useApp((s) => s.deleteLayaLog);
  const confirmDelete = useApp((s) => s.confirmDelete);
  const run = useApp((s) => s.run);
  // Two steps, the pattern the schedules page and the sidebar use: this is the training set, and a
  // stray click would cost every step logged so far.
  const [confirming, setConfirming] = useState(false);
  const n = laya.stepsLogged;
  const steps = `${n.toLocaleString()} ${n === 1 ? "step" : "steps"}`;
  return (
    <li className="sp-row sp-set">
      <span className="txt">
        <span className="lbl">Decision log</span>
        <span className="cap laya-facts">{n === 0 ? "No steps logged" : `${steps} logged`}</span>
      </span>
      {confirming
        ? <button type="button" className="btn-quiet danger" autoFocus onBlur={() => setConfirming(false)}
            onClick={() => { setConfirming(false); void run(() => deleteLayaLog()); }}>Delete {steps}</button>
        : <button type="button" className="btn-quiet danger" disabled={n === 0}
            onClick={() => (confirmDelete ? setConfirming(true) : run(() => deleteLayaLog()))}>Delete log</button>}
    </li>
  );
}
