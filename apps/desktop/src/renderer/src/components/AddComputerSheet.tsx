import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import type { CloneSource, CloudHostSpec, CloudStatus, ComputerAgent, ComputerDriver, ComputerRealm, ComputerSetup, ComputerState, ExistingCheck, SetupStep, SetupStepId, SshConfigHost, SshTarget } from "@realm/contracts";
import { useApp, useAppStore } from "../state/store";
import { HostMark } from "../panes/session/MachineChip";
import { BlaxelSandboxSheet } from "../panes/settings/BlaxelSandboxSheet";
import { cloudAccount, cloudAddCopy, defaultStoredAccount, isCloudAddProvider, isDisconnected, type CloudAddProvider } from "../panes/settings/cloud-add";
import { RemoveConfirm } from "./EditComputerSheet";
import { IdleStopRow } from "./IdleStopRow";
import { RadioMark } from "./Radio";
import { useDissolve } from "./ScrollFades";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";

const LINE: Record<CloudAddProvider, string> = {
  gcp: "A VM in your own project, from your gcloud sign-in.",
  aws: "An EC2 instance, from your aws sign-in.",
  blaxel: "A sandbox in your own workspace that pauses by itself when idle.",
};

/** What a provider's row says and offers: Add once its sign-in is good, or the step that comes first. */
type RowAction = { line: string; action: "add" | "check" | "settings" };

function rowAction(cloud: CloudStatus, provider: CloudAddProvider): RowAction {
  const stored = defaultStoredAccount(cloud, provider);
  if (stored) {
    if (stored.disconnected) return { line: `Disconnected from ${stored.name}. Reconnect it in Settings.`, action: "settings" };
    if (cloudAddCopy(cloud, provider, stored) !== null) return { line: `On ${stored.name}, your default account.`, action: "add" };
    return { line: "Give its default account a project in Settings first.", action: "settings" };
  }
  if (isDisconnected(cloud, provider)) return { line: `Disconnected from ${cloudAccount(cloud, provider)}. Reconnect it in Settings.`, action: "settings" };
  if (cloudAddCopy(cloud, provider) !== null) return { line: LINE[provider], action: "add" };
  if (provider === "gcp" && cloud.gcp.account !== null) return { line: "Choose its billing account and project in Settings first.", action: "settings" };
  const problem = provider === "gcp" ? cloud.gcp.problem : provider === "aws" ? cloud.aws?.problem : cloud.blaxel.problem;
  return { line: problem ?? LINE[provider], action: "check" };
}

/** Each setup step's name, and what it does while it waits or runs (SPEC 2). */
const STEPS: Record<SetupStepId, { name: string; line: string }> = {
  create: { name: "Create", line: "Makes the computer on your account" },
  wait: { name: "Wait", line: "Waits for it to start and answer over SSH" },
  connect: { name: "Connect", line: "Logs in with your key and reads what it runs" },
  "add-key": { name: "Add Realm's key", line: "Adds Realm's own key to ~/.ssh/authorized_keys there" },
  install: { name: "Install Realm", line: "Realm for Linux, into ~/.realm" },
  claude: { name: "Claude Code", line: "The Claude CLI, downloaded beside Realm" },
  packages: { name: "Packages", line: "git and ca-certificates, where they are missing" },
  idle: { name: "Wait for idle", line: "Waits until no turn is running there" },
  start: { name: "Start", line: "realm serve as a user service, back on after a reboot" },
  token: { name: "Token", line: "An access token for this Mac, kept in your Keychain" },
  check: { name: "Check", line: "Opens the tunnel from this Mac and asks Realm there for its version" },
  rollback: { name: "Roll back", line: "Puts back the version it had before" },
};

type View =
  | { at: "choose" }
  | { at: "ssh" }
  | { at: "typed"; host: string }
  | { at: "machine"; provider: CloudAddProvider }
  | { at: "setup"; hostId: string; name: string };

/**
 * Add a computer: four steps in one window, drawn from what `computers.drivers` says (SPEC 1).
 * Step 1 lists the ways to reach a computer the person has, then each machine driver on its account.
 * Step 2 picks or types the computer and logs in to it with the person's own key, changing nothing;
 * step 3 is its setup as the server runs it, which closing this window does not stop; step 4 says it
 * is ready. A machine driver's row still adds the machine after the confirm Settings ▸ Devices shows.
 */
export function AddComputerSheet() {
  const sheet = useApp((s) => s.sheet);
  const opened = sheet?.kind === "add-computer" ? sheet : null;
  const [view, setView] = useState<View>(() =>
    opened?.hostId ? { at: "setup", hostId: opened.hostId, name: opened.name ?? "this computer" } : { at: "choose" });
  if (view.at === "machine") {
    return <MachineConfirm provider={view.provider} onBack={() => setView({ at: "choose" })} onMade={(hostId, name) => setView({ at: "setup", hostId, name })} />;
  }
  return <ComputerSheet view={view} go={setView} />;
}

function ComputerSheet({ view, go }: { view: Exclude<View, { at: "machine" }>; go: (v: View) => void }) {
  const closeSheet = useApp((s) => s.closeSheet);
  const drivers = useApp((s) => s.computerDrivers);
  const loadComputerDrivers = useApp((s) => s.loadComputerDrivers);
  const listSshHosts = useApp((s) => s.listSshHosts);
  const run = useApp((s) => s.run);
  const [ssh, setSsh] = useState<{ hosts: SshConfigHost[]; remotes: { name: string; host: string }[] } | null>(null);
  useEffect(() => { void run(() => loadComputerDrivers()); }, [run, loadComputerDrivers]);
  useEffect(() => { void run(async () => setSsh(await listSshHosts())); }, [run, listSshHosts]);
  const attach = (drivers ?? []).find((d) => d.kind === "attach" && d.capabilities.shell === "ssh") ?? null;

  if (view.at === "setup") return <SetupStep hostId={view.hostId} name={view.name} onClose={closeSheet} />;
  if (view.at === "ssh" && attach) return <FromSshConfig driver={attach} hosts={ssh?.hosts ?? null} onBack={() => go({ at: "choose" })} onAdded={(hostId, name) => go({ at: "setup", hostId, name })} />;
  if (view.at === "typed" && attach) return <TypedAddress driver={attach} initial={view.host} remotes={ssh?.remotes ?? []} onBack={() => go({ at: "choose" })} onAdded={(hostId, name) => go({ at: "setup", hostId, name })} />;
  return <Choose drivers={drivers} attach={attach} ssh={ssh} go={go} />;
}

/** The window's own head, as the mockup draws it: Back, a mark, the title, which step, and Close. A
 *  confirm in the window's place passes `onCancel`, which Esc runs instead, and has no Close. */
export function Frame({ title, step, mark, onBack, onCancel, body, foot, width = 560 }: {
  title: string; step?: string; mark?: ReactNode; onBack?: () => void; onCancel?: () => void; body: ReactNode; foot?: ReactNode; width?: number;
}) {
  const closeSheet = useApp((s) => s.closeSheet);
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  return (
    <Sheet title={title} onClose={onCancel ?? closeSheet} width={width} panelClass="cc-sheet">
      <div className="cc-head" data-back={onBack ? "" : undefined}>
        {onBack && <button type="button" className="icon-btn" aria-label="Back" title="Back" onClick={onBack}><Icon name="chevronLeft" size={18} /></button>}
        {mark && <span className="cc-mark">{mark}</span>}
        <h3>{title}</h3>
        {step && <span className="cc-stepn">{step}</span>}
        <span className="cc-sp" />
        {!onCancel && <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={closeSheet}><Icon name="close" size={18} /></button>}
      </div>
      <div className="cc-body" ref={scroller}>{body}</div>
      {foot && <div className="cc-foot">{foot}</div>}
    </Sheet>
  );
}

/** Step 1: the ways to add one, the person's own computers first. */
function Choose({ drivers, attach, ssh, go }: {
  drivers: ComputerDriver[] | null; attach: ComputerDriver | null;
  ssh: { hosts: SshConfigHost[] } | null; go: (v: View) => void;
}) {
  const cloud = useApp((s) => s.cloud);
  const loadCloud = useApp((s) => s.loadCloud);
  const closeSheet = useApp((s) => s.closeSheet);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => loadCloud()); }, [run, loadCloud]);

  const aliases = (ssh?.hosts ?? []).map((h) => h.alias);
  const sshLine = ssh === null ? "Reading ~/.ssh/config…"
    : aliases.length === 0 ? "No hosts in ~/.ssh/config"
    : `${aliases.slice(0, 2).join(", ")}${aliases.length > 2 ? ` and ${aliases.length - 2} more` : ""} in ~/.ssh/config`;
  const hostHelp = attach?.options.find((o) => o.key === "host")?.help ?? "";
  const machines = (drivers ?? []).flatMap((d) => (d.kind === "machine" && isCloudAddProvider(d.id) ? [{ id: d.id, name: d.name, logo: d.logo }] : []));
  return (
    <Frame title="Add a computer" body={<>
      <p className="cc-lede">Sessions you start there run there. Your Mac reaches it over SSH.</p>
      {attach && (
        <div>
          <div className="cc-ghd">{attach.name}</div>
          <div className="cc-grp">
            <button type="button" className="cc-row" disabled={aliases.length === 0} onClick={() => go({ at: "ssh" })}>
              <span className="cc-glyph"><Icon name="terminal" size={20} /></span>
              <span className="cc-tx"><span className="cc-nm">From your SSH config</span><span className="cc-ln">{sshLine}</span></span>
              <span className="cc-end"><Icon name="chevronRight" size={16} /></span>
            </button>
            <button type="button" className="cc-row" onClick={() => go({ at: "typed", host: "" })}>
              <span className="cc-glyph"><Icon name="link" size={20} /></span>
              <span className="cc-tx"><span className="cc-nm">Type an address</span><span className="cc-ln">{hostHelp}</span></span>
              <span className="cc-end"><Icon name="chevronRight" size={16} /></span>
            </button>
          </div>
        </div>
      )}
      {machines.length > 0 && (
        <div>
          <div className="cc-ghd">Make a new one<span className="cc-ghd-end">On your own account</span></div>
          <div className="cc-grp" aria-label="Make a new one">
            {machines.map(({ id, name, logo }) => {
              const row = cloud === null ? null : rowAction(cloud, id);
              const inner = <>
                <span className="cc-mk"><HostMark logo={logo} size={24} /></span>
                <span className="cc-tx"><span className="cc-nm">{name}</span><span className="cc-ln">{row === null ? "Checking your sign-in…" : row.line}</span></span>
              </>;
              if (row === null || row.action === "add") {
                return (
                  <button key={id} type="button" className="cc-row" disabled={row === null} onClick={() => go({ at: "machine", provider: id })}>
                    {inner}<span className="cc-end"><Icon name="chevronRight" size={16} /></span>
                  </button>
                );
              }
              return (
                <div key={id} className="cc-row">
                  {inner}
                  <span className="cc-end">{row.action === "settings"
                    ? <button type="button" className="btn sm" onClick={() => { closeSheet(); openSettingsPage("devices"); }}>Open Settings</button>
                    : <button type="button" className="btn sm" onClick={() => void run(() => loadCloud())}>Check again</button>}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>} />
  );
}

/** What a first login found, one status row: a glyph, a sentence, one action. */
function CheckStatus({ name, check, checking, onTrust, onAgain }: {
  name: string; check: ExistingCheck | null; checking: boolean; onTrust: () => void; onAgain: () => void;
}) {
  if (checking) return <Status tone="neu" glyph={<Spinner size={16} />} title={`Checking ${name} with your key`} line="Nothing changes there yet." />;
  if (!check) return null;
  if (check.problem) return <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={check.problem} act={<button type="button" className="btn sm" onClick={onAgain}>Check again</button>} />;
  if (check.keySource === "scanned") {
    return <Status tone="you" glyph={<Icon name="padlock" size={18} />} title={`First time Realm sees ${name}`}
      line={`Its host key is ${check.fingerprints[0] ?? ""}. Trust it if that is the key you expect.`}
      act={<button type="button" className="btn sm" onClick={onTrust}>Trust</button>} />;
  }
  return <Status tone="ok" glyph={<Icon name="checkCircle" size={18} />} title={`${name} answered with your key`}
    line="Realm adds its own key for it, kept in your Keychain." />;
}

/** `act` sits beside the text; `acts`, a row of several, goes under it. */
export function Status({ tone, glyph, title, line, act, acts }: { tone: "ok" | "bad" | "you" | "neu"; glyph: ReactNode; title: string; line?: string; act?: ReactNode; acts?: ReactNode }) {
  return (
    <div className="cc-status" role="status">
      <span className="cc-g" data-tone={tone}>{glyph}</span>
      <span className="cc-tx"><span>{title}</span>{line && <span className="cc-ln">{line}</span>}{acts && <span className="cc-acts">{acts}</span>}</span>
      {act && <span className="cc-act">{act}</span>}
    </div>
  );
}

/** Checks one computer with the person's own key, and trusts its host key once when they say so. */
function useCheck(target: SshTarget | null) {
  const checkComputer = useApp((s) => s.checkComputer);
  const key = target ? JSON.stringify(target) : null;
  const [state, setState] = useState<{ key: string; check: ExistingCheck | null; checking: boolean } | null>(null);
  const ask = (hostKeys?: string[]) => {
    if (!target || !key) return;
    setState({ key, check: null, checking: true });
    checkComputer(target, hostKeys).then(
      (check) => setState((s) => (s?.key === key ? { key, check, checking: false } : s)),
      (e: unknown) => setState((s) => (s?.key === key ? { key, checking: false, check: { answered: false, hostKeys: [], fingerprints: [], keySource: null, system: null, problem: e instanceof Error ? e.message : String(e) } } : s)),
    );
  };
  useEffect(() => { if (key) ask(); else setState(null); }, [key]);
  const now = state?.key === key ? state : null;
  return {
    check: now?.check ?? null,
    checking: now?.checking ?? false,
    trust: () => { if (now?.check) ask(now.check.hostKeys); },
    again: () => ask(),
    ready: !!now?.check?.answered && now.check.problem === null,
  };
}

/** Step 2's foot and its one action: set the computer up under `name`. */
function useAdd(onAdded: (hostId: string, name: string) => void) {
  const addExistingComputer = useApp((s) => s.addExistingComputer);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState(false);
  return {
    adding,
    add: (name: string, ssh: SshTarget, hostKeys: string[]) => {
      setAdding(true);
      run(() => addExistingComputer({ name, ssh, hostKeys }).then((hostId) => onAdded(hostId, name)).finally(() => setAdding(false)));
    },
  };
}

const short = (fp: string) => (fp.length > 20 ? `${fp.slice(0, 11)}…${fp.slice(-4)}` : fp);

function KeyLine({ check }: { check: ExistingCheck | null }) {
  if (!check?.answered || check.fingerprints.length === 0) return null;
  return <p className="cc-quiet">Host key {short(check.fingerprints[0]!)}, {check.keySource === "known_hosts" ? "as your known_hosts has it" : "as you trusted it"}. Realm pins it.</p>;
}

/** Step 2 for a host in the person's SSH config: pick one, and Realm logs in to it with their key. */
function FromSshConfig({ driver, hosts, onBack, onAdded }: {
  driver: ComputerDriver; hosts: SshConfigHost[] | null; onBack: () => void; onAdded: (hostId: string, name: string) => void;
}) {
  const [alias, setAlias] = useState<string | null>(null);
  const [name, setName] = useState("");
  const picked = hosts?.find((h) => h.alias === alias) ?? null;
  const target: SshTarget | null = picked && !picked.problem ? { host: picked.host, port: picked.port, user: picked.user, alias: picked.alias } : null;
  const { check, checking, trust, again, ready } = useCheck(target);
  const { adding, add } = useAdd(onAdded);
  const label = driver.options.find((o) => o.key === "name")?.label ?? "Name";
  const finalName = name.trim() || alias || "";
  return (
    <Frame title="From your SSH config" step="2 of 4" onBack={onBack} body={<>
      <p className="cc-lede">Hosts in ~/.ssh/config. Realm checks the one you pick with your key and changes nothing yet.</p>
      <div className="cc-grp" role="radiogroup" aria-label="Hosts in your SSH config">
        {(hosts ?? []).map((h) => {
          const on = h.alias === alias;
          const detail = h.problem ?? (on && check?.system ? check.system : h.jump ? `Through ${h.jump}` : h.port !== 22 ? `Port ${h.port}` : "Port 22");
          return (
            <button key={h.alias} type="button" role="radio" aria-checked={on} className="cc-row" data-on={on ? "" : undefined} disabled={!!h.problem}
              onClick={() => { setAlias(h.alias); setName(""); }}>
              <RadioMark on={on} />
              <span className="cc-mk"><HostMark logo={driver.logo} size={22} /></span>
              <span className="cc-tx">
                <span className="cc-nm">{h.alias}{h.host && <span className="cc-neu"> · {h.user}@{h.host}</span>}</span>
                <span className="cc-ln">{detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      {picked && <CheckStatus name={picked.alias} check={check} checking={checking} onTrust={trust} onAgain={again} />}
      {picked && <label className="cc-fld"><span className="cc-lb">{label}</span>
        <input className="cc-inp" value={name} placeholder={picked.alias} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>}
      <KeyLine check={check} />
    </>} foot={<>
      <span className="cc-price">Yours, so Realm adds no cost.</span>
      <button type="button" className="btn lg primary" disabled={!ready || !target || adding || !finalName}
        onClick={() => target && check && add(finalName, target, check.hostKeys)}>
        {adding && <Spinner size={14} />}{finalName ? `Set up ${finalName}` : "Set up"}
      </button>
    </>} />
  );
}

/** `user@host` as typed, or why it is not one yet. */
function parseAddress(text: string, port: number): SshTarget | string {
  const t = text.trim();
  if (!t) return "";
  const at = t.lastIndexOf("@");
  if (at <= 0) return "Add the user to log in as: user@host.";
  const user = t.slice(0, at);
  const host = t.slice(at + 1).replace(/^\[|\]$/g, "");
  if (!host || /\s/.test(t) || user.startsWith("-") || host.startsWith("-")) return "That is not an address ssh can log in to.";
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "The port is a number from 1 to 65535.";
  return { host, port, user };
}

/** Step 2 for an address the person types, with the servers `realm remote add` saved as suggestions. */
function TypedAddress({ driver, initial, remotes, onBack, onAdded }: {
  driver: ComputerDriver; initial: string; remotes: { name: string; host: string }[];
  onBack: () => void; onAdded: (hostId: string, name: string) => void;
}) {
  const option = (key: string) => driver.options.find((o) => o.key === key);
  const [address, setAddress] = useState(initial);
  const [port, setPort] = useState(String(option("port")?.default ?? 22));
  const [name, setName] = useState("");
  const [settled, setSettled] = useState<string>(initial);
  const input = useRef<HTMLInputElement>(null);
  // The sheet focuses its first control (Back) as it mounts; the address is what this step is for.
  useEffect(() => { input.current?.focus(); }, []);
  // A login is tried once typing stops, not on every key.
  useEffect(() => {
    const t = setTimeout(() => setSettled(`${address}\n${port}`), 700);
    return () => clearTimeout(t);
  }, [address, port]);
  const [settledAddress = "", settledPort = "22"] = settled.split("\n");
  const parsed = parseAddress(settledAddress, Number(settledPort));
  const target = typeof parsed === "string" ? null : parsed;
  const { check, checking, trust, again, ready } = useCheck(target);
  const { adding, add } = useAdd(onAdded);
  // A name's first label names the computer; an IP address's first number does not.
  const suggested = target ? (/^[\d.]+$|:/.test(target.host) ? target.host : target.host.split(".")[0]!) : "";
  const finalName = name.trim() || suggested;
  return (
    <Frame title="Type an address" step="2 of 4" onBack={onBack} body={<>
      <div className="cc-three">
        <label className="cc-fld"><span className="cc-lb">{option("host")?.label ?? "Address"}</span>
          <input ref={input} className="cc-inp" value={address} placeholder="dev@192.0.2.44" spellCheck={false} onChange={(e) => setAddress(e.target.value)} /></label>
        <label className="cc-fld"><span className="cc-lb">{option("port")?.label ?? "Port"}</span>
          <input className="cc-inp" value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="cc-fld"><span className="cc-lb">{option("name")?.label ?? "Name"}</span>
          <input className="cc-inp" value={name} placeholder={suggested} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>
      </div>
      {typeof parsed === "string" && parsed && <Status tone="you" glyph={<Icon name="alert" size={18} />} title={parsed} />}
      {target && <CheckStatus name={target.host} check={check} checking={checking} onTrust={trust} onAgain={again} />}
      <KeyLine check={check} />
      {remotes.length > 0 && !target && (
        <div>
          <div className="cc-ghd">Saved with realm remote add</div>
          <div className="cc-grp">
            {remotes.map((r) => (
              <button key={r.name} type="button" className="cc-row" onClick={() => { setAddress(`@${r.host}`); setName(r.name); input.current?.focus(); input.current?.setSelectionRange(0, 0); }}>
                <span className="cc-mk"><HostMark logo={driver.logo} size={22} /></span>
                <span className="cc-tx"><span className="cc-nm">{r.name}</span><span className="cc-ln">{r.host}</span></span>
                <span className="cc-end">Set up</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>} foot={<>
      <span className="cc-price">Yours, so Realm adds no cost.</span>
      <button type="button" className="btn lg primary" disabled={!ready || !target || adding || !finalName}
        onClick={() => target && check && add(finalName, target, check.hostKeys)}>
        {adding && <Spinner size={14} />}{finalName ? `Set up ${finalName}` : "Set up"}
      </button>
    </>} />
  );
}

/** m:ss since a step started, to its end or now. */
function took(step: SetupStep, now: number): string {
  if (step.startedAt === null) return "";
  const s = Math.max(0, Math.round(((step.endedAt ?? now) - step.startedAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A fix with one command in backticks, split into its sentence and the command to copy. */
function splitFix(fix: string): { text: string; command: string | null } {
  const m = /`([^`]+)`/.exec(fix);
  return m ? { text: fix.replace(m[0], "this").trim(), command: m[1]! } : { text: fix, command: null };
}

/** Steps 3 and 4: setup as the server runs it, then ready. Closing the window leaves it running. */
function SetupStep({ hostId, name, onClose }: { hostId: string; name: string; onClose: () => void }) {
  const setup: ComputerSetup | undefined = useApp((s) => s.computerSetups[hostId]);
  const loadComputerSetup = useApp((s) => s.loadComputerSetup);
  const retryComputerSetup = useApp((s) => s.retryComputerSetup);
  const openComputerLog = useApp((s) => s.openComputerLog);
  const drivers = useApp((s) => s.computerDrivers);
  const run = useApp((s) => s.run);
  const store = useAppStore();
  const [now, setNow] = useState(() => Date.now());
  const running = setup?.steps.some((s) => s.state === "running") ?? false;
  useEffect(() => { if (!store.getState().computerSetups[hostId]) void run(() => loadComputerSetup(hostId)); }, [hostId, run, loadComputerSetup, store]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  const failed = setup?.state === "failed";
  const stranded = useStranded(hostId, failed);
  const logo = stranded.computer?.driver.logo ?? drivers?.find((d) => d.kind === "attach")?.logo ?? "linux";
  const showLog = <button type="button" className="btn sm ghost" onClick={() => void run(() => openComputerLog(hostId))}>Show the log</button>;
  if (stranded.removing && stranded.computer) return <RemoveConfirm computer={stranded.computer} onCancel={() => stranded.setRemoving(false)} />;

  if (setup?.state === "ready") {
    return (
      <Frame title={`${name} is ready`} step="4 of 4" mark={<span className="cc-ok"><Icon name="checkCircle" size={20} /></span>} body={<>
        <p className="cc-lede">Agents you run there reach what its user can: its files, the internet and sign-ins made there. Nothing on this Mac.</p>
        <AgentSignIns hostId={hostId} name={name} />
        <div className="cc-steps">{setup.steps.map((s) => <StepRow key={s.step} step={s} now={now} />)}</div>
        <p className="cc-linkline">{showLog}</p>
      </>} foot={<><span className="cc-price" /><button type="button" className="btn lg primary" onClick={onClose}>Done</button></>} />
    );
  }

  const failedStep = setup?.steps.find((s) => s.state === "failed");
  const retry = (step: SetupStepId, primary: boolean) => (
    <button type="button" className={`btn sm${primary ? " primary" : ""}`} onClick={() => void run(() => retryComputerSetup(hostId, step))}>Try again from {STEPS[step].name}</button>
  );
  const billing = stranded.computer?.status === "running" ? stranded.computer.price : null;
  return (
    <Frame title={`Setting up ${name}`} step="3 of 4" mark={<HostMark logo={logo} size={22} />} body={<>
      {failed && billing && (
        // It bills while it runs and nothing uses it, so Stop comes before Try again.
        <Status tone="you" glyph={<Icon name="alert" size={18} />} title={`Running, $${billing.perHour.toFixed(2)} an hour`}
          line="Setup stopped, and it bills while it runs. Stop it until you try again."
          acts={<>
            <button type="button" className="btn sm primary" disabled={stranded.stopping} onClick={stranded.stop}>
              {stranded.stopping ? <Spinner size={14} /> : <Icon name="stop" size={14} className="cc-filled" />}Stop
            </button>
            {failedStep && retry(failedStep.step, false)}
            <button type="button" className="btn sm ghost" onClick={() => stranded.setRemoving(true)}>Remove…</button>
          </>} />
      )}
      <div className="cc-steps">
        {setup === undefined ? <StepRow step={{ step: "connect", state: "running", startedAt: null, endedAt: null, error: null, fix: null }} now={now} /> : setup.steps.map((s) => (
          <StepRow key={s.step} step={s} now={now} fix={s.state === "failed" ? (
            <FixBlock step={s} retry={billing ? null : retry(s.step, true)} log={showLog} />
          ) : undefined} />
        ))}
      </div>
    </>} foot={<>
      <span className="cc-price">{failed ? "Nothing is removed. Steps that worked are kept." : "You can close this. Setup carries on."}</span>
      {!failed && showLog}
      <button type="button" className="btn lg" onClick={onClose}>Close</button>
    </>} />
  );
}

/** A computer Realm made whose setup failed: what its provider says now, read once the failure
 *  shows, and its Stop and Remove. One the person already had, or one its driver cannot stop, reads
 *  as null. */
function useStranded(hostId: string, failed: boolean) {
  const readComputer = useApp((s) => s.readComputer);
  const powerComputer = useApp((s) => s.powerComputer);
  const run = useApp((s) => s.run);
  const [computer, setComputer] = useState<ComputerState | null>(null);
  const [stopping, setStopping] = useState(false);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    if (!failed) return;
    let live = true;
    readComputer(hostId).then((c) => { if (live && c.driver.kind === "machine" && c.driver.capabilities.stop) setComputer(c); }, () => {});
    return () => { live = false; };
  }, [hostId, failed, readComputer]);
  const stop = () => {
    setStopping(true);
    run(() => powerComputer(hostId, "stop").then(setComputer).finally(() => setStopping(false)));
  };
  return { computer, stopping, stop, removing, setRemoving };
}

const AGENTS: Record<ComputerAgent["kind"], { name: string; mark: ReactNode }> = {
  claude: { name: "Claude Code", mark: <Icon name="claude" size={20} colored /> },
  codex: { name: "Codex", mark: <Icon name="openai" size={20} /> },
};

/** Step 4's sign-ins: Claude and Codex as Realm on the computer probes them. Each is signed in there
 *  once, in a terminal over SSH; nothing is copied off this Mac. */
function AgentSignIns({ hostId, name }: { hostId: string; name: string }) {
  const listComputerAgents = useApp((s) => s.listComputerAgents);
  const signInOnComputer = useApp((s) => s.signInOnComputer);
  const run = useApp((s) => s.run);
  const [agents, setAgents] = useState<ComputerAgent[] | null>(null);
  useEffect(() => { void run(async () => setAgents(await listComputerAgents(hostId))); }, [run, listComputerAgents, hostId]);
  return (
    <div>
      <div className="cc-ghd">Sign in to your agents on {name}<span className="cc-ghd-end">Once each</span></div>
      <div className="cc-grp" role="group" aria-label={`Agents on ${name}`}>
        {(agents ?? []).map((a) => (
          <div key={a.kind} className="cc-row" data-agent={a.kind}>
            <span className="cc-mk">{AGENTS[a.kind].mark}</span>
            <span className="cc-tx"><span className="cc-nm">{AGENTS[a.kind].name}</span>
              <span className="cc-ln cc-st">{!a.available ? `Not on ${name} yet` : a.loggedIn ? <><span className="cc-dot" data-tone="ok" />Signed in</> : a.loggedIn === false ? "Not signed in" : "Realm could not tell"}</span></span>
            <span className="cc-end">{a.available && a.loggedIn
              ? <span className="cc-g" data-tone="neu"><Icon name="check" size={16} /></span>
              : a.available && <button type="button" className="btn sm" onClick={() => void run(() => signInOnComputer(hostId, a.kind))}>Sign in</button>}</span>
          </div>
        ))}
        {agents === null && <div className="cc-row"><span className="cc-mk"><Spinner size={16} /></span><span className="cc-tx"><span className="cc-ln">Asking {name}…</span></span></div>}
      </div>
      <p className="cc-quiet cc-after">Sign in opens a terminal on {name}. Realm never copies a sign-in off this Mac.</p>
    </div>
  );
}

function StepRow({ step, now, fix }: { step: SetupStep; now: number; fix?: ReactNode }) {
  const mark = step.state === "done" ? <span className="cc-mk-step" data-tone="ok"><Icon name="checkCircle" size={18} /></span>
    : step.state === "running" ? <span className="cc-mk-step"><Spinner size={16} /></span>
    : step.state === "failed" ? <span className="cc-mk-step" data-tone="bad"><Icon name="alert" size={18} /></span>
    : <span className="cc-mk-step" data-pend="" />;
  const line = step.state === "failed" ? step.error ?? "" : step.state === "skipped" ? "Skipped" : STEPS[step.step].line;
  return (
    <div className="cc-stp" data-state={step.state}>
      {mark}
      <span className="cc-nm">{STEPS[step.step].name}</span>
      <span className="cc-tm">{took(step, now)}</span>
      <span className="cc-ln">{line}</span>
      {fix}
    </div>
  );
}

function FixBlock({ step, retry, log }: { step: SetupStep; retry: ReactNode | null; log: ReactNode }) {
  const { text, command } = splitFix(step.fix ?? "");
  return (
    <div className="cc-fix">
      {text && <span className="cc-fix-text">{text}</span>}
      {command && (
        <div className="cc-cmd"><span>{command}</span>
          <button type="button" className="icon-btn" aria-label="Copy" title="Copy" onClick={() => void navigator.clipboard?.writeText(command)}><Icon name="copy" size={14} /></button>
        </div>
      )}
      <div className="cc-acts">{retry}{log}</div>
    </div>
  );
}

/** A machine driver's add, as Settings ▸ Devices confirms it: the shape and what it bills first. A
 *  machine Realm sets itself up on goes on to its setup in this window, once it is made. */
function MachineConfirm({ provider, onBack, onMade }: { provider: CloudAddProvider; onBack: () => void; onMade: (hostId: string, name: string) => void }) {
  const store = useAppStore();
  const cloud = useApp((s) => s.cloud);
  const closeSheet = useApp((s) => s.closeSheet);
  const addCloudHost = useApp((s) => s.addCloudHost);
  const drivers = useApp((s) => s.computerDrivers);
  const run = useApp((s) => s.run);
  const copy = cloud === null ? null : cloudAddCopy(cloud, provider, defaultStoredAccount(cloud, provider));
  const base = cloud === null ? null : provider === "gcp" ? cloud.gcp.spec : provider === "aws" ? cloud.aws?.spec ?? null : null;
  // Only a computer that stops itself (SPEC 1); its setting reaches Realm there when it is set up.
  const driver = drivers?.find((d) => d.id === provider);
  const idleOption = driver?.capabilities.idleStop === "host" ? driver.options.find((o) => o.key === "idleStopMinutes") ?? null : null;
  const [idle, setIdle] = useState<number | null | undefined>(undefined);
  const minutes = idle === undefined ? base?.idleStopMinutes ?? null : idle;
  const add = (spec?: CloudHostSpec) => {
    onBack();
    const before = new Set(store.getState().cloud?.hosts.map((h) => h.id));
    // A machine takes a while to make, and by then another sheet may be up in this one's place.
    const done = () => {
      if (store.getState().sheet?.kind !== "add-computer") return;
      const made = store.getState().cloud?.hosts.find((h) => !before.has(h.id) && h.setup !== undefined && h.setup !== "not-set-up");
      if (made) onMade(made.id, made.name);
      else closeSheet();
    };
    run(() => addCloudHost(provider, spec).then(done));
  };
  if (copy === null || cloud === null) return null;
  const workspace = defaultStoredAccount(cloud, "blaxel")?.name ?? cloud.blaxel.workspace;
  if (provider === "blaxel" && workspace) {
    return <BlaxelSandboxSheet base={cloud.blaxel.spec} workspace={workspace} cancelLabel="Back" onClose={onBack} onConfirm={add} />;
  }
  return (
    <Sheet title={copy.title} onClose={onBack} width={420} tone="confirm"
      footer={<>
        <button type="button" className="btn ghost" onClick={onBack}>Back</button>
        <button type="button" className="btn primary" onClick={() => add(base && idle !== undefined ? { ...base, idleStopMinutes: idle } : undefined)}>{copy.confirm}</button>
      </>}>
      <div className="confirm-stack">
        <p className="confirm-line">{copy.line}</p>
        <p className="confirm-body">{copy.body}</p>
        {idleOption && base && <IdleStopRow option={idleOption} minutes={minutes} onChange={setIdle} />}
      </div>
    </Sheet>
  );
}

/** The ask before a session goes to a computer whose Realm does not match this Mac's (SPEC 2.2). An
 *  older one can be updated first, or used as it is; one newer than this Mac speaks to it only once
 *  this Mac is updated. */
export function ComputerOlderSheet({ sessionId, hostId, name, realm }: { sessionId: string; hostId: string; name: string; realm: ComputerRealm }) {
  const closeSheet = useApp((s) => s.closeSheet);
  const setSessionHost = useApp((s) => s.setSessionHost);
  const updateComputerFor = useApp((s) => s.updateComputerFor);
  const run = useApp((s) => s.run);
  if (realm.fit === "update-mac") {
    return (
      <Sheet title="Update this Mac first" onClose={closeSheet} width={420} tone="confirm"
        footer={<button type="button" className="btn primary" onClick={closeSheet}>OK</button>}>
        <div className="confirm-stack">
          <p className="confirm-line">{name} has Realm {realm.version}, which this Mac's Realm cannot talk to.</p>
          <p className="confirm-body">Update Realm on this Mac, then pick {name} again.</p>
        </div>
      </Sheet>
    );
  }
  const useAnyway = () => { closeSheet(); run(() => setSessionHost(sessionId, hostId, null)); };
  const update = () => run(() => updateComputerFor(sessionId, hostId, name));
  return (
    <Sheet title={`Update Realm on ${name} first?`} onClose={closeSheet} width={420} tone="confirm"
      footer={<>
        <button type="button" className="btn ghost" onClick={closeSheet}>Cancel</button>
        <button type="button" className="btn ghost" onClick={useAnyway}>Use it anyway</button>
        <button type="button" className="btn primary" onClick={update}>Update Realm on it</button>
      </>}>
      <div className="confirm-stack">
        <p className="confirm-line">{name} has Realm {realm.version}, older than this Mac's.</p>
        <p className="confirm-body">A session there may not work until it is updated. The update waits for any turn running there to end, and goes back to {realm.version} if the new version fails its check.</p>
      </div>
    </Sheet>
  );
}

/** `owner/repo` for an address, as the host names its folder after the last part. */
const repoOf = (url: string) => url.replace(/^[a-z+]+:\/\/[^/]+\/|^[\w.-]+@[\w.-]+:/i, "").replace(/\/+$/, "").replace(/\.git$/, "").split("/").slice(-2).join("/");

type Cloning = { at: "ask" } | { at: "cloning"; url: string } | { at: "failed"; url: string; code: string | null; message: string };

/** Clones a repo on the session's computer, from the project chip (SPEC 6). This space's own repo
 *  starts at once; another is typed. A private repo the computer cannot read offers GitHub's sign-in
 *  there, in a terminal, and the clone is tried again after it. */
export function CloneRepoSheet({ sessionId, hostId, name, source }: { sessionId: string; hostId: string; name: string; source?: CloneSource }) {
  const closeSheet = useApp((s) => s.closeSheet);
  const cloneOnComputer = useApp((s) => s.cloneOnComputer);
  const signInOnComputer = useApp((s) => s.signInOnComputer);
  const run = useApp((s) => s.run);
  const store = useAppStore();
  const [url, setUrl] = useState(source?.url ?? "");
  const [state, setState] = useState<Cloning>(source ? { at: "cloning", url: source.url } : { at: "ask" });
  const started = useRef(false);
  const clone = (to: string) => {
    setState({ at: "cloning", url: to });
    // Closed while it ran, the clone still lands; only this window is closed by it.
    cloneOnComputer(sessionId, hostId, to, source?.url === to ? source.branch : undefined).then(() => { if (store.getState().sheet?.kind === "clone-repo") closeSheet(); },
      (e: unknown) => setState({ at: "failed", url: to, code: (e as { code?: string } | null)?.code ?? null, message: e instanceof Error ? e.message : String(e) }));
  };
  useEffect(() => {
    if (source && !started.current) { started.current = true; clone(source.url); }
  }, []);
  const repo = repoOf(state.at === "ask" ? url : state.url);
  const github = state.at === "failed" && state.code === "GIT_AUTH" && /github\.com/i.test(state.url);
  return (
    <Frame title={`Clone a repo on ${name}`} mark={<Icon name="branch" size={20} />} body={<>
      {state.at === "ask" ? (
        <div className="cc-fld">
          <label className="cc-lb" htmlFor="cc-clone-url">Address</label>
          <input id="cc-clone-url" className="cc-inp" autoFocus spellCheck={false} placeholder="https://github.com/owner/repo" value={url}
            onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && url.trim()) clone(url.trim()); }} />
        </div>
      ) : state.at === "cloning" ? (
        <Status tone="neu" glyph={<Spinner size={16} />} title={`Cloning ${repo} on ${name}`} line={`Into ~/realm/${repo.split("/").pop()}`} />
      ) : github ? (
        <Status tone="you" glyph={<Icon name="padlock" size={18} />} title={`${name} needs to sign in to GitHub`}
          line={`${repo} is private, or not there. Sign in to GitHub on ${name} once, then try again.`} />
      ) : (
        <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={state.message} />
      )}
      <p className="cc-quiet">Cloned into ~/realm on {name}. An SSH address is cloned over HTTPS, since your keys stay on this Mac.</p>
    </>} foot={<>
      <span className="cc-price" />
      {state.at === "ask" && <>
        <button type="button" className="btn lg ghost" onClick={closeSheet}>Cancel</button>
        <button type="button" className="btn lg primary" disabled={!url.trim()} onClick={() => clone(url.trim())}>Clone</button>
      </>}
      {state.at === "cloning" && <button type="button" className="btn lg" onClick={closeSheet}>Close</button>}
      {state.at === "failed" && <>
        <button type="button" className="btn lg ghost" onClick={() => clone(state.url)}>Try again</button>
        {github
          ? <button type="button" className="btn lg primary" onClick={() => void run(() => signInOnComputer(hostId, "github"))}><Icon name="terminal" size={16} />Sign in to GitHub on {name}</button>
          : <button type="button" className="btn lg" onClick={() => setState({ at: "ask" })}>Change address</button>}
      </>}
    </>} />
  );
}
