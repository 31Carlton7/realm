import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import { realmRuns, type ComputerLabels, type ComputerState, type DriverOption, type HostKey, type HostKeyCheck, type RemovedThing, type SetupState } from "@realm/contracts";
import { useApp } from "../state/store";
import { HostMark } from "../panes/session/MachineChip";
import { Frame, Status } from "./AddComputerSheet";
import { IdleStopRow } from "./IdleStopRow";
import { Spinner } from "./Spinner";

/** How often Edit asks for the computer's state while it is open. */
export const EDIT_POLL_MS = 5_000;

const usd = (n: number) => `$${n.toFixed(2)}`;

/** "3 h 12 m", "2 days": how long it has been in its state, to the coarsest unit that says it. */
export function lasted(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} m`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day" : `${d} days`;
}

const SETUP: Record<SetupState, { word: string; tone: "ok" | "bad" | "you" | "neu" }> = {
  ready: { word: "Ready", tone: "ok" }, "not-set-up": { word: "Not set up", tone: "neu" }, "setting-up": { word: "Setting up", tone: "neu" },
  failed: { word: "Setup failed", tone: "bad" }, "needs-update": { word: "Out of date", tone: "you" }, "rolled-back": { word: "Rolled back", tone: "bad" },
};

const REMOVED_ICON: Record<RemovedThing["what"], string> = { machine: "serverStack", disk: "database", key: "key", token: "lock" };

/** `team=web, owner=me` as labels, or what is wrong with it. */
export function parseLabels(text: string): ComputerLabels | string {
  const labels: ComputerLabels = {};
  for (const pair of text.split(/[,\s]+/).filter(Boolean)) {
    const m = /^([a-z][a-z0-9_-]{0,62})=([a-z0-9_-]{0,63})$/.exec(pair);
    if (!m) return `"${pair}" is not key=value in lowercase letters, digits, - and _.`;
    labels[m[1]!] = m[2]!;
  }
  return labels;
}

const labelsText = (labels: ComputerLabels) => Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(", ");

/** An option's value as the read-only line says it. */
function shown(option: DriverOption, value: unknown): string | null {
  if (value === null || value === undefined || value === false || value === "") return null;
  if (option.type === "size") return `${String(value)} GB`;
  if (value === true) return "Yes";
  return option.choices?.find((c) => c.value === String(value))?.label ?? String(value);
}

type Draft = { name: string; labels: string; options: Record<string, string>; idle: number | null };


/**
 * Edit computer (SPEC.md section 1, "Edit computer"), ported from redesigns/68-cloud-computers.html: what
 * is true of it now, asked again every few seconds while the window is open; then only the fields its
 * driver lets change, a change that needs a restart said before Save; Start and Stop where the driver
 * can stop it; Update Realm on it when it is behind; and Remove, which names exactly what it deletes.
 */
export function EditComputerSheet() {
  const sheet = useApp((s) => s.sheet);
  const opened = sheet?.kind === "edit-computer" ? sheet : null;
  return opened ? <EditComputer hostId={opened.hostId} remove={opened.remove ?? false} hostKey={opened.hostKey ?? false} /> : null;
}

/** `remove` opens straight on Remove's confirm, and `hostKey` on Check the new key, whose Cancel then
 *  closes the window. */
function EditComputer({ hostId, remove, hostKey }: { hostId: string; remove: boolean; hostKey: boolean }) {
  const readComputer = useApp((s) => s.readComputer);
  const closeSheet = useApp((s) => s.closeSheet);
  const run = useApp((s) => s.run);
  const [computer, setComputer] = useState<ComputerState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState(remove);
  const [checkingKey, setCheckingKey] = useState(hostKey);

  useEffect(() => {
    let live = true;
    // Remove's confirm needs only what Realm keeps, so it opens even where the provider does not answer.
    const read = () => readComputer(hostId, !remove).then(
      (c) => { if (!live) return; setComputer(c); setProblem(null); setDraft((d) => d ?? draftOf(c)); },
      (e: unknown) => { if (live) setProblem(e instanceof Error ? e.message : String(e)); },
    );
    void read();
    const t = setInterval(() => void read(), EDIT_POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [hostId, remove, readComputer]);

  if (computer === null || draft === null) {
    return <Frame title="Edit computer" body={problem
      ? <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={problem} />
      : <Status tone="neu" glyph={<Spinner size={16} />} title="Asking for its state…" />} />;
  }
  if (removing) return <RemoveConfirm computer={computer} onCancel={remove ? closeSheet : () => setRemoving(false)} />;
  if (checkingKey) {
    const back = hostKey ? closeSheet : () => setCheckingKey(false);
    return <HostKeyStep computer={computer} onCancel={back} onTrusted={() => { setComputer({ ...computer, identityChanged: false }); back(); }} />;
  }
  return <EditBody computer={computer} problem={problem} draft={draft} setDraft={setDraft} onComputer={setComputer} onRemove={() => setRemoving(true)} onCheckKey={() => setCheckingKey(true)} onClose={closeSheet} run={run} />;
}

const idleOf = (c: ComputerState) => (typeof c.options.idleStopMinutes === "number" ? c.options.idleStopMinutes : null);

function draftOf(c: ComputerState): Draft {
  return { name: c.name, labels: labelsText(c.labels), options: Object.fromEntries(Object.entries(c.options).map(([k, v]) => [k, String(v)])), idle: idleOf(c) };
}

function EditBody({ computer, problem, draft, setDraft, onComputer, onRemove, onCheckKey, onClose, run }: {
  computer: ComputerState; problem: string | null; draft: Draft; setDraft: (d: Draft) => void;
  onComputer: (c: ComputerState) => void; onRemove: () => void; onCheckKey: () => void; onClose: () => void; run: (fn: () => Promise<unknown>) => void;
}) {
  const powerComputer = useApp((s) => s.powerComputer);
  const editComputer = useApp((s) => s.editComputer);
  const openComputerLog = useApp((s) => s.openComputerLog);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const [busy, setBusy] = useState<"start" | "stop" | "save" | null>(null);
  const { driver, name, status } = computer;
  const now = Date.now();

  const labelled = driver.options.find((o) => o.type === "labels" && o.mutable !== "no");
  const changeable = driver.options.filter((o) => o.mutable !== "no" && o.type !== "labels" && o.key !== "name" && o.key !== "idleStopMinutes" && o.key in computer.options);
  // Only a computer that stops itself, once Realm runs there to do it (SPEC 1).
  const idleOption = driver.capabilities.idleStop === "host" && realmRuns(computer.setup) && "idleStopMinutes" in computer.options
    ? driver.options.find((o) => o.key === "idleStopMinutes" && o.mutable !== "no") ?? null
    : null;
  const idleChanged = idleOption !== null && draft.idle !== idleOf(computer);
  const fixed = driver.options.flatMap((o) => {
    if (o.mutable !== "no") return [];
    const value = shown(o, computer.options[o.key]);
    return value === null ? [] : [{ label: o.label, value }];
  });
  const labels = labelled ? parseLabels(draft.labels) : computer.labels;
  const changed = changeable.filter((o) => draft.options[o.key] !== String(computer.options[o.key]));
  // A computer Realm stops and starts itself takes a new size while stopped, and stays stopped.
  const restarts = changed.some((o) => o.mutable === "restart") && !(driver.capabilities.stop && status === "stopped");
  const resized = changed.some((o) => o.key === "size") ? computer.price?.perHourBySize?.[draft.options.size ?? ""] ?? null : null;
  const renamed = driver.capabilities.rename && draft.name.trim() !== name && draft.name.trim() !== "";
  const relabelled = typeof labels !== "string" && labelsText(labels) !== labelsText(computer.labels);
  const dirty = renamed || relabelled || changed.length > 0 || idleChanged;

  const act = (what: "start" | "stop" | "save", fn: () => Promise<ComputerState>) => {
    setBusy(what);
    run(() => fn().then(onComputer).finally(() => setBusy(null)));
  };
  const save = () => act("save", async () => {
    const saved = await editComputer(computer.id, {
      ...(renamed ? { name: draft.name.trim() } : {}),
      ...(relabelled && typeof labels !== "string" ? { labels } : {}),
      ...(changed.length > 0 || idleChanged ? { options: {
        ...Object.fromEntries(changed.map((o) => [o.key, draft.options[o.key]])),
        ...(idleChanged ? { idleStopMinutes: draft.idle } : {}),
      } } : {}),
    });
    setDraft(draftOf(saved));
    return saved;
  });

  const running = status === "running" || status === "busy";
  const facts = (
    <div className="cc-facts">
      <div>
        <span className="cc-k">{status === "running" ? "Up for" : status === "stopped" ? "Stopped for" : "State"}</span>
        <span className="cc-v">{status === null ? "Reached over SSH"
          : status === "busy" ? <><Spinner size={12} />Changing</>
          : status === "not-found" ? <><span className="cc-dot" data-tone="bad" />Not found</>
          : <><span className="cc-dot" data-tone={status === "running" ? "ok" : "neu"} />{computer.since === null ? (status === "running" ? "Running" : "Stopped") : lasted(now - computer.since)}</>}</span>
      </div>
      <div>
        <span className="cc-k">An hour</span>
        <span className="cc-v">{computer.price ? usd(computer.price.perHour) : "Nothing extra"}
          <button type="button" className="cc-link" onClick={() => { onClose(); openSettingsPage("usage"); }}>Usage</button></span>
      </div>
      <div>
        <span className="cc-k">Realm on it</span>
        <span className="cc-v"><span className="cc-dot" data-tone={SETUP[computer.setup].tone} />{SETUP[computer.setup].word}</span>
      </div>
    </div>
  );

  return (
    <Frame title={name} mark={<HostMark logo={driver.logo} size={22} />} body={<>
      <p className="cc-lede">{driver.name}{computer.account ? ` · ${computer.account}` : ""}</p>
      {facts}
      {problem && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={problem} />}
      {computer.identityChanged && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={`Realm won't connect to ${name}: its host key changed`}
        line="The key it offers is not the one Realm trusted, so Realm logs in to nothing there until you check it."
        act={<button type="button" className="btn sm" onClick={onCheckKey}>Check the new key</button>} />}
      <UpdateRow computer={computer} />
      <div className={labelled ? "cc-two" : undefined}>
        <label className="cc-fld"><span className="cc-lb">Name</span>
          <input className="cc-inp" value={draft.name} maxLength={64} readOnly={!driver.capabilities.rename} data-ro={driver.capabilities.rename ? undefined : ""}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        {labelled && <label className="cc-fld"><span className="cc-lb">{labelled.label}</span>
          <input className="cc-inp" value={draft.labels} placeholder="team=web, stage=dev" spellCheck={false} onChange={(e) => setDraft({ ...draft, labels: e.target.value })} /></label>}
      </div>
      {typeof labels === "string" && <p className="cc-quiet" role="alert">{labels}</p>}
      {changeable.map((o) => {
        const value = draft.options[o.key] ?? "";
        const isChanged = changed.includes(o);
        return (
          <label key={o.key} className="cc-fld"><span className="cc-lb">{o.label}{isChanged && <span className="cc-hint">· changed</span>}</span>
            {o.choices ? (
              <span className="cc-selwrap">
                <select className="cc-inp" value={value} onChange={(e) => setDraft({ ...draft, options: { ...draft.options, [o.key]: e.target.value } })}>
                  {o.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
                <Icon name="chevronDown" size={16} />
              </span>
            ) : (
              <input className="cc-inp" value={value} onChange={(e) => setDraft({ ...draft, options: { ...draft.options, [o.key]: e.target.value } })} />
            )}
          </label>
        );
      })}
      {idleOption && <IdleStopRow option={idleOption} minutes={draft.idle} changed={idleChanged} onChange={(idle) => setDraft({ ...draft, idle })}
        disabled={computer.setup !== "ready" ? `Update Realm on ${name} first to change when it stops itself.`
          : status === "running" ? undefined : `Start ${name} to change when it stops itself.`} />}
      {restarts && <Status tone="you" glyph={<Icon name="reload" size={18} />} title={`Saving restarts ${name}`}
        line={driver.capabilities.stop ? "Realm stops it, changes it and starts it again, and not while a turn runs there. Files on its disk stay." : "A running turn stops, and files on its disk stay."} />}
      {fixed.length > 0 && (
        <div className="cc-rorow">
          {fixed.map((f) => <span key={f.label}>{f.label} <b>{f.value}</b></span>)}
          <span className="cc-neu">Set when it was made</span>
        </div>
      )}
      <div className="cc-acts-row">
        {driver.capabilities.stop && status !== null && status !== "not-found" && (running
          ? <button type="button" className="btn" disabled={busy !== null} onClick={() => act("stop", () => powerComputer(computer.id, "stop"))}>
            {busy === "stop" ? <Spinner size={14} /> : <Icon name="stop" size={14} className="cc-filled" />}Stop</button>
          : <button type="button" className="btn" disabled={busy !== null} onClick={() => act("start", () => powerComputer(computer.id, "start"))}>
            {busy === "start" ? <Spinner size={14} /> : <Icon name="play" size={14} className="cc-filled" />}Start</button>)}
        <button type="button" className="btn ghost" onClick={() => run(() => openComputerLog(computer.id))}><Icon name="terminal" size={14} />Show the log</button>
        <span className="cc-sp" />
        <button type="button" className="cc-danger" disabled={busy !== null} onClick={onRemove}><Icon name="trash" size={14} />Remove…</button>
      </div>
    </>} foot={<>
      <span className="cc-price">{computer.price === null ? "Yours, so Realm adds no cost."
        : resized !== null ? <><b>About {usd(resized)} an hour</b> while on.</>
        : status === "stopped" ? <>Stopped, only its disk bills: <b>about {usd(computer.price.perMonthStopped)} a month</b>.</>
        : restarts ? "" : <><b>About {usd(computer.price.perHour)} an hour</b> while on.</>}</span>
      <button type="button" className="btn lg ghost" onClick={onClose}>Cancel</button>
      <button type="button" className="btn lg primary" disabled={!dirty || typeof labels === "string" || busy !== null} onClick={save}>
        {busy === "save" && <Spinner size={14} />}{restarts ? "Save and restart" : "Save"}
      </button>
    </>} />
  );
}

/** "Update Realm on it" when Realm there is behind this Mac's, and what happened when an update went back. */
function UpdateRow({ computer }: { computer: ComputerState }) {
  const setup = useApp((s) => s.computerSetups[computer.id]);
  const loadComputerSetup = useApp((s) => s.loadComputerSetup);
  const updateComputer = useApp((s) => s.updateComputer);
  const openComputerLog = useApp((s) => s.openComputerLog);
  const run = useApp((s) => s.run);
  const state = setup?.state ?? computer.setup;
  // The step that failed says why an update went back.
  useEffect(() => { if (computer.setup === "rolled-back") run(() => loadComputerSetup(computer.id)); }, [computer.id, computer.setup, run, loadComputerSetup]);
  const log = <button type="button" className="btn sm ghost" onClick={() => run(() => openComputerLog(computer.id))}>Show the log</button>;

  let row: ReactNode = null;
  if (state === "needs-update") {
    row = <Status tone="you" glyph={<Icon name="reload" size={18} />} title={`Realm on ${computer.name} is older than this Mac's`}
      line="The update waits until no turn is running there, and goes back if the new version fails its check."
      act={<button type="button" className="btn sm" onClick={() => run(() => updateComputer(computer.id))}>Update Realm on it</button>} />;
  } else if (state === "rolled-back") {
    const failed = setup?.steps.find((s) => s.state === "failed");
    row = <Status tone="bad" glyph={<Icon name="alert" size={18} />} title="The update was rolled back"
      line={`${failed?.error ? `${failed.error} ` : ""}${computer.name} is back on the version it had.`}
      act={<button type="button" className="btn sm" onClick={() => run(() => updateComputer(computer.id))}>Try again</button>} />;
  } else if (state === "setting-up" && setup?.steps.some((s) => s.step === "idle")) {
    row = <Status tone="neu" glyph={<Spinner size={16} />} title={`Updating Realm on ${computer.name}`} line="It waits until no turn is running there." act={log} />;
  }
  return row;
}

/** One key type's trusted and offered fingerprints, side by side. */
type KeyPair = { type: string; trusted: string | null; offered: string | null };

function pairs(check: HostKeyCheck): KeyPair[] {
  const types = [...new Set([...check.offered, ...check.trusted].map((k) => k.type))];
  const of = (keys: HostKey[], type: string) => keys.find((k) => k.type === type)?.fingerprint ?? null;
  return types.map((type) => ({ type, trusted: of(check.trusted, type), offered: of(check.offered, type) }));
}

/**
 * Check the new key, in the window's place: the key Realm trusted and the one the computer offers now,
 * whole, and what a changed key can mean. Trusting is its own button, never the default and never
 * pressed by Return, and pins exactly the keys shown here; Cancel changes nothing.
 */
export function HostKeyStep({ computer, onCancel, onTrusted }: { computer: ComputerState; onCancel: () => void; onTrusted: () => void }) {
  const checkHostKey = useApp((s) => s.checkHostKey);
  const trustHostKey = useApp((s) => s.trustHostKey);
  const [check, setCheck] = useState<HostKeyCheck | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [trusting, setTrusting] = useState(false);
  const read = () => {
    setCheck(null);
    setFailure(null);
    checkHostKey(computer.id).then(setCheck, (e: unknown) => setFailure(e instanceof Error ? e.message : String(e)));
  };
  useEffect(read, [computer.id, checkHostKey]);
  const trust = () => {
    if (!check) return;
    setTrusting(true);
    setFailure(null);
    trustHostKey(computer.id, check.offered.map((k) => k.line)).then(onTrusted, (e: unknown) => {
      setFailure(e instanceof Error ? e.message : String(e));
      setTrusting(false);
    });
  };
  const provider = computer.driver.name;
  return (
    <Frame title="Check the new key" mark={<HostMark logo={computer.driver.logo} size={22} />} onCancel={onCancel} body={<>
      <p className="cc-body-line">{computer.name} offers a host key that is not the one Realm trusted. It may have been rebuilt or reinstalled, or something else may be answering at its address.</p>
      {check?.provider === "mismatch" && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={`${provider} shows a different key for this machine`}
        line="Something other than your machine may be answering at its address. Don't trust this key." />}
      {check?.provider === "match" && <Status tone="ok" glyph={<Icon name="checkCircle" size={18} />} title={`${provider} shows the same key for this machine`}
        line="The new key is the one your provider shows. It is still yours to trust." />}
      {failure !== null && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={failure}
        act={check === null ? <button type="button" className="btn sm" onClick={read}>Check again</button> : undefined} />}
      {check === null && failure === null && <Status tone="neu" glyph={<Spinner size={16} />} title={`Reading the key ${computer.name} offers…`} line="Realm only asks for its key, and logs in to nothing." />}
      {check && (
        <div className="cc-keys">
          {pairs(check).map((p) => (
            <div key={p.type}>
              <span className="cc-k">{p.type}</span>
              <span className="cc-keyrow"><span className="cc-k">Trusted</span><code>{p.trusted ?? "None"}</code></span>
              <span className="cc-keyrow"><span className="cc-k">Offered now</span><code>{p.offered ?? "None"}</code></span>
            </div>
          ))}
        </div>
      )}
      <p className="cc-quiet">Trust it only if you know why it changed. Ask whoever runs {computer.name}, or compare it with the key the computer shows itself.</p>
    </>} foot={<>
      <span className="cc-price" />
      <button type="button" className="btn lg ghost" onClick={onCancel}>Cancel</button>
      <button type="button" className="btn lg" data-no-agent="host-key" disabled={check === null || trusting} onClick={trust}>
        {trusting && <Spinner size={14} />}Trust this key
      </button>
    </>} />
  );
}

/** What a Remove that stopped short leaves: the machine may still bill, and its provider's page says.
 *  `said` is a message that already says so, as the server's does, so only the link follows it. */
export function StillBilling({ name, provider, consoleUrl, said = false }: { name: string; provider: string; consoleUrl: string | null; said?: boolean }) {
  return <>{!said && `${name} may still be billing.`}{consoleUrl && <>{!said && " "}<a href={consoleUrl} target="_blank" rel="noreferrer">See it on {provider}</a></>}</>;
}

/** Remove, in the window's place: exactly what goes, and what stays. A refusal stays in the window. */
export function RemoveConfirm({ computer, onCancel }: { computer: ComputerState; onCancel: () => void }) {
  const removeComputer = useApp((s) => s.removeComputer);
  const toast = useApp((s) => s.toast);
  const consoleUrl = useApp((s) => s.cloud?.hosts.find((c) => c.id === computer.id)?.removeUnfinished?.consoleUrl ?? null);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const region = typeof computer.options.region === "string" ? computer.options.region : null;
  const remove = () => {
    setRemoving(true);
    setFailure(null);
    removeComputer(computer.id).catch((e: unknown) => {
      const why = e instanceof Error ? e.message : String(e);
      if (open.current) setFailure(why);
      else toast({ tone: "error", text: `Remove didn't finish: ${why}` });
    }).finally(() => { if (open.current) setRemoving(false); });
  };
  return (
    <Frame title={`Remove ${computer.name}?`} width={440} onCancel={onCancel} body={<>
      <p className="cc-lede">{computer.driver.name}{computer.account ? ` · ${computer.account}` : ""}{region ? ` · ${region}` : ""}</p>
      {failure !== null && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title="Remove didn't finish"
        line={<>{failure}{computer.price !== null && <> <StillBilling name={computer.name} provider={computer.driver.name} consoleUrl={consoleUrl} said={/may still be billing/.test(failure)} /></>}</>} />}
      {computer.removes.length > 0 ? <>
        <p className="cc-body-line">This deletes:</p>
        <div className="cc-gone">
          {computer.removes.map((r) => (
            <div key={r.what}><Icon name={REMOVED_ICON[r.what]} size={16} />{r.label}{r.detail && <span className="cc-k">{r.detail}</span>}</div>
          ))}
        </div>
      </> : <p className="cc-body-line">Realm forgets it. Nothing else is deleted.</p>}
      <p className="cc-quiet">{computer.keeps ? `${computer.keeps} ` : ""}Sessions that ran there stay in Realm to read.</p>
    </>} foot={<>
      <span className="cc-price" />
      <button type="button" className="btn lg ghost" onClick={onCancel}>Cancel</button>
      <button type="button" className="btn lg danger" disabled={removing} onClick={remove}>
        {removing && <Spinner size={14} />}Remove {computer.name}
      </button>
    </>} />
  );
}
