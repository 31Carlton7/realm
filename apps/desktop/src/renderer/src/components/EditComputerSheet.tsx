import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import { BLAXEL_LOGGING_VARIABLE, isRealmVariable, realmRuns, type ComputerLabels, type ComputerState, type DriverOption, type HostKey, type HostKeyCheck, type RemovedThing, type SetupState } from "@realm/contracts";
import { CLOUD_RESTART_LIMIT_MS, useApp } from "../state/store";
import { HostMark } from "../panes/session/MachineChip";
import { Frame, Status } from "./AddComputerSheet";
import { ComputerPreviews } from "./ComputerPreviews";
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

/** An option's value as the read-only line says it. A list says each item by its choice's word, or
 *  each port by its number and protocol. */
function shown(option: DriverOption, value: unknown): string | null {
  if (value === null || value === undefined || value === false || value === "") return null;
  if (Array.isArray(value)) {
    return value.length === 0 ? null : value.map((item: string | { target: number; protocol: string }) => (typeof item === "string"
      ? option.choices?.find((c) => c.value === item)?.label ?? item : `${item.target} ${item.protocol}`)).join(", ");
  }
  if (option.type === "size") return `${String(value)} GB`;
  if (value === true) return "Yes";
  return option.choices?.find((c) => c.value === String(value))?.label ?? String(value);
}

/** A variable in Edit. One it `had` shows no value, since Realm keeps none: left empty, Blaxel keeps its own. */
type Var = { name: string; value: string; secret: boolean; had: boolean };

type Draft = { name: string; labels: string; options: Record<string, string>; vars: Var[]; idle: number | null };

function localDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** An option's value as its field holds it: a date as the local day, nothing as empty. */
function fieldText(option: DriverOption | undefined, value: unknown): string {
  if (value === null || value === undefined) return "";
  return option?.type === "date" ? localDate(String(value)) : String(value);
}

/** What Save sends for a field: a size as a number, a day as its local midnight, empty as none. */
function sent(option: DriverOption, text: string): unknown {
  if (option.type === "size") return Number(text);
  if (option.type === "choice") return text;
  if (text === "") return null;
  return option.type === "date" ? new Date(`${text}T00:00`).toISOString() : text;
}

const varsOf = (c: ComputerState): Var[] => (Array.isArray(c.options.envs) ? c.options.envs as { name: string; secret: boolean }[] : [])
  .map((e) => ({ name: e.name, value: "", secret: e.secret, had: true }));

const varsChanged = (vars: Var[], c: ComputerState) => vars.some((v) => !v.had || v.value !== "") || vars.length !== varsOf(c).length;

/** "memory, image and variables". */
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");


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
  const options = Object.entries(c.options).filter(([, v]) => typeof v !== "object" || v === null)
    .map(([k, v]) => [k, fieldText(c.driver.options.find((o) => o.key === k), v)]);
  return { name: c.name, labels: labelsText(c.labels), options: Object.fromEntries(options), vars: varsOf(c), idle: idleOf(c) };
}

function EditBody({ computer, problem, draft, setDraft, onComputer, onRemove, onCheckKey, onClose, run }: {
  computer: ComputerState; problem: string | null; draft: Draft; setDraft: (d: Draft) => void;
  onComputer: (c: ComputerState) => void; onRemove: () => void; onCheckKey: () => void; onClose: () => void; run: (fn: () => Promise<unknown>) => void;
}) {
  const powerComputer = useApp((s) => s.powerComputer);
  const editComputer = useApp((s) => s.editComputer);
  const openComputerLog = useApp((s) => s.openComputerLog);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const readComputer = useApp((s) => s.readComputer);
  const awaitCloudRestart = useApp((s) => s.awaitCloudRestart);
  const restart = useApp((s) => s.cloudRestarts[computer.id]);
  const [busy, setBusy] = useState<"start" | "stop" | "save" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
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
  const changed = changeable.filter((o) => (o.type === "secret" ? varsChanged(draft.vars, computer)
    : draft.options[o.key] !== fieldText(o, computer.options[o.key])));
  // A computer Realm stops and starts itself takes a new size while stopped, and stays stopped.
  const restarts = changed.some((o) => o.mutable === "restart") && !(driver.capabilities.stop && status === "stopped");
  const restartWords = listed(changed.filter((o) => o.mutable === "restart").map((o) => o.label.toLowerCase()));
  // Blaxel's docs: a new image or memory redeploys the sandbox and loses its state; new variables do
  // only on its older generation.
  const lost = changed.some((o) => o.mutable === "restart" && o.type !== "secret") ? " Anything installed outside its volume is lost."
    : changed.some((o) => o.type === "secret") ? " On some sandboxes, anything installed outside its volume is lost too." : "";
  const problemId = useId();
  // Each problem belongs to one field and is said right under it.
  const problems: Record<string, string> = {};
  for (const o of changeable) {
    if (o.type === "size" && Number(draft.options[o.key]) < Number(computer.options[o.key])) problems[o.key] = `${o.label} only grows: ${String(computer.options[o.key])} GB or more.`;
    if (o.type !== "secret") continue;
    if (draft.vars.some((v) => !v.had && isRealmVariable(v.name))) problems[o.key] = `Realm sets ${BLAXEL_LOGGING_VARIABLE} itself, so ${driver.name} keeps no log of what runs there.`;
    else if (draft.vars.some((v) => !v.had && (v.name.trim() === "" || v.value === ""))) problems[o.key] = "A new variable needs a name and a value.";
  }
  const fieldProblem = Object.keys(problems).length > 0;
  const resized = changed.some((o) => o.key === "size") ? computer.price?.perHourBySize?.[draft.options.size ?? ""] ?? null : null;
  const renamed = driver.capabilities.rename && draft.name.trim() !== name && draft.name.trim() !== "";
  const relabelled = typeof labels !== "string" && labelsText(labels) !== labelsText(computer.labels);
  const dirty = renamed || relabelled || changed.length > 0 || idleChanged;

  const act = (what: "start" | "stop" | "save", fn: () => Promise<ComputerState>) => {
    setBusy(what);
    run(() => fn().then(onComputer).finally(() => setBusy(null)));
  };
  const setVar = (i: number, patch: Partial<Var>) => setDraft({ ...draft, vars: draft.vars.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  // A VM's refused save is a notice, as before. A sandbox's save makes several calls and can stop part
  // way, so its failure stays in the window with what changed read back.
  const save = () => {
    setBusy("save");
    setFailure(null);
    const sandboxRestarts = restarts && !driver.capabilities.stop;
    editComputer(computer.id, {
      ...(renamed ? { name: draft.name.trim() } : {}),
      ...(relabelled && typeof labels !== "string" ? { labels } : {}),
      ...(changed.length > 0 || idleChanged ? { options: {
        ...Object.fromEntries(changed.map((o) => [o.key, o.type === "secret"
          ? draft.vars.map((v) => ({ name: v.name.trim(), ...(v.value !== "" && { value: v.value }), secret: v.secret }))
          : sent(o, draft.options[o.key] ?? "")])),
        ...(idleChanged ? { idleStopMinutes: draft.idle } : {}),
      } } : {}),
    }).then((saved) => {
      onComputer(saved);
      setDraft(draftOf(saved));
      if (sandboxRestarts) void awaitCloudRestart(computer.id);
    }, (e: unknown) => {
      if (driver.capabilities.stop) return run(() => Promise.reject(e));
      setFailure(e instanceof Error ? e.message : String(e));
      return readComputer(computer.id).then(onComputer, () => {});
    }).finally(() => setBusy(null));
  };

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
      {restart === "restarting" && <Status tone="neu" glyph={<Spinner size={16} />} title={`Restarting ${name}`} line="Waiting for Realm on it to answer." />}
      {restart === "unreachable" && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={`${name} didn't answer after restarting`}
        line={`Realm on it did not answer within ${CLOUD_RESTART_LIMIT_MS / 60_000} minutes.`}
        act={<button type="button" className="btn sm" onClick={() => void awaitCloudRestart(computer.id)}>Check again</button>} />}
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
        const head = <span className="cc-lb">{o.type === "size" ? `${o.label}, GB` : o.label}{isChanged && <span className="cc-hint">· changed</span>}</span>;
        const set = (text: string) => setDraft({ ...draft, options: { ...draft.options, [o.key]: text } });
        const describedBy = problems[o.key] === undefined ? undefined : `${problemId}-${o.key}`;
        const said = describedBy && <p id={describedBy} className="cc-quiet" data-tone="bad" role="alert">{problems[o.key]}</p>;
        if (o.type === "secret") return <Variables key={o.key} label={head} vars={draft.vars} problem={said} describedBy={describedBy} onVar={setVar} onVars={(vars) => setDraft({ ...draft, vars })} />;
        // A duration it was given that the list does not offer is still its own.
        const choices = o.choices && o.type === "duration" && !o.choices.some((c) => c.value === value) ? [...o.choices, { value, label: value }] : o.choices;
        return (
          <div key={o.key} className="cc-fld"><label className="cc-fld">{head}
            {choices && (o.type === "choice" || o.type === "duration") ? (
              <span className="cc-selwrap">
                <select className="cc-inp" value={value} onChange={(e) => set(e.target.value)}>
                  {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
                <Icon name="chevronDown" size={16} />
              </span>
            ) : o.type === "size" ? (
              <input className="cc-inp" type="number" min={Number(computer.options[o.key])} step={1} value={value} aria-invalid={describedBy !== undefined || undefined} aria-describedby={describedBy} onChange={(e) => set(e.target.value)} />
            ) : o.type === "date" ? (
              <input className="cc-inp" type="date" value={value} onChange={(e) => set(e.target.value)} />
            ) : (
              <>
                <input className="cc-inp" value={value} spellCheck={false} list={choices ? `${o.key}-choices` : undefined} onChange={(e) => set(e.target.value)} />
                {choices && <datalist id={`${o.key}-choices`}>{choices.map((c) => <option key={c.value} value={c.value} />)}</datalist>}
              </>
            )}
          </label>{said}</div>
        );
      })}
      {idleOption && <IdleStopRow option={idleOption} minutes={draft.idle} changed={idleChanged} onChange={(idle) => setDraft({ ...draft, idle })}
        disabled={computer.setup !== "ready" ? `Update Realm on ${name} first to change when it stops itself.`
          : status === "running" ? undefined : `Start ${name} to change when it stops itself.`} />}
      {restarts && <Status tone="you" glyph={<Icon name="reload" size={18} />} title={`Saving restarts ${name}`}
        line={driver.capabilities.stop ? "Realm stops it, changes it and starts it again, and not while a turn runs there. Files on its disk stay."
          : `Changing its ${restartWords} restarts it. Save is refused while a turn is running there. Files on its volume stay.${lost}`} />}
      {failure !== null && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title="Save didn't finish" line={failure} />}
      {driver.capabilities.previews && computer.status !== "not-found" && <ComputerPreviews computer={computer} />}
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
      <button type="button" className="btn lg primary" disabled={!dirty || typeof labels === "string" || fieldProblem || busy !== null} onClick={save}>
        {busy === "save" && <Spinner size={14} />}{restarts ? "Save and restart" : "Save"}
      </button>
    </>} />
  );
}

/**
 * A sandbox's variables. One it has shows its name and no value: Realm keeps none, so a value left
 * empty stays as it is on Blaxel and is not sent. Whether one is secret changes with a new value.
 */
function Variables({ label, vars, problem, describedBy, onVar, onVars }: {
  label: ReactNode; vars: Var[]; problem: ReactNode; describedBy: string | undefined; onVar: (i: number, patch: Partial<Var>) => void; onVars: (vars: Var[]) => void;
}) {
  // The new variable's own field that the problem is about.
  const flag = (bad: boolean) => (describedBy !== undefined && bad ? { "aria-invalid": true, "aria-describedby": describedBy } : {});
  return (
    <div className="cc-fld" role="group" aria-label="Variables" aria-describedby={describedBy}>{label}
      {vars.map((v, i) => (
        <div key={i} className="blaxel-pair">
          <input className="cc-inp" aria-label={`Variable ${i + 1} name`} value={v.name} placeholder="NAME" spellCheck={false}
            readOnly={v.had} data-ro={v.had ? "" : undefined} {...flag(!v.had && (v.name.trim() === "" || isRealmVariable(v.name)))} onChange={(e) => onVar(i, { name: e.target.value })} />
          <input className="cc-inp" aria-label={`Variable ${i + 1} value`} type={v.secret ? "password" : "text"} value={v.value}
            placeholder={v.had ? "Unchanged" : "value"} spellCheck={false} autoComplete="off" {...flag(!v.had && v.value === "" && !isRealmVariable(v.name))} onChange={(e) => onVar(i, { value: e.target.value })} />
          <label className="blaxel-secret" title={v.had && v.value === "" ? "Give it a new value to change this" : "Kept secret on the sandbox"}>
            <input type="checkbox" className="checkbox" checked={v.secret} disabled={v.had && v.value === ""}
              onChange={(e) => onVar(i, { secret: e.target.checked })} />Secret
          </label>
          <button type="button" className="icon-btn" aria-label={`Remove variable ${i + 1}`} title="Remove"
            onClick={() => onVars(vars.filter((_, j) => j !== i))}><Icon name="close" size={12} /></button>
        </div>
      ))}
      {problem}
      <p className="cc-linkline"><button type="button" className="cc-link" onClick={() => onVars([...vars, { name: "", value: "", secret: false, had: false }])}>Add a variable</button></p>
    </div>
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

/** Each key type with its trusted and offered fingerprints, side by side. */
function pairs(check: HostKeyCheck): { type: string; trusted: string | null; offered: string | null }[] {
  const types = [...new Set([...check.offered, ...check.trusted].map((k) => k.type))];
  const of = (keys: HostKey[], type: string) => keys.find((k) => k.type === type)?.fingerprint ?? null;
  return types.map((type) => ({ type, trusted: of(check.trusted, type), offered: of(check.offered, type) }));
}

/**
 * Check the new key, in the window's place: the key Realm trusted and the one the computer offers now,
 * whole, and what a changed key can mean. Trusting is its own button, never the default and never
 * pressed by Return, and pins exactly the keys shown here; Cancel changes nothing.
 */
function HostKeyStep({ computer, onCancel, onTrusted }: { computer: ComputerState; onCancel: () => void; onTrusted: () => void }) {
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
      <p className="cc-quiet cc-advice">Trust it only if you know why it changed. Ask whoever runs {computer.name}, or compare it with the key the computer shows itself.</p>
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
