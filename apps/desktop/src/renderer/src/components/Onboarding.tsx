import { AGENT_CLI_COMMANDS, SYSTEM_BROWSER_FRAME, AGENT_META, SELECTABLE_AGENT_KINDS, type AgentKind, type AgentSignIn as SignInState, type CliStatus } from "@realm/contracts";
import { Icon, tileGlyph } from "@realm/ui";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { FALLBACK_AGENT, folderName, useApp, type AgentProbe, type CliJob } from "../state/store";
import { LEAD_AGENTS, LEAD_COPY, agentAvailability, isLead, type AgentAvailability, type LeadAgent } from "../state/agent-availability";
import { capabilities } from "../platform";
import { signInLive } from "./AccountSignIn";
import { Spinner } from "./Spinner";
import { useDissolve } from "./ScrollFades";
import { useFileDrop } from "./use-file-drop";
import { useMadeFolder } from "./space-fields";
import { IconPicker } from "./IconPicker";
import { tildePath } from "../panes/documents/home-model";
import { OnboardingAgentMark, OnboardingGlyph as Glyph } from "./OnboardingGlyph";
import { SpaceIcon } from "./SpaceIcon";
import { OnboardingArt } from "./OnboardingArt";
import { OnboardingExtras } from "./OnboardingExtras";
import { RadioMark } from "./Radio";
import type { ThemePref } from "../theme/useTheme";
import welcomeArt from "../assets/onboarding/welcome.jpg";
import agentArt from "../assets/onboarding/agent.jpg";
import spaceArt from "../assets/onboarding/space.jpg";
import extrasArt from "../assets/onboarding/extras.jpg";
import readyArt from "../assets/onboarding/ready.jpg";
import markUrl from "../assets/realm-mark.svg";

/** The name a space takes when the user types none: the folder's, else a plain word. */
const DEFAULT_SPACE_NAME = "Home";
const SPACE_COLORS = ["#387ff2", "#7c5cf5", "#e5488f", "#c75f43", "#e9a23b", "#2fae6a", "#16a3a4", "#697780"] as const;
const COLOR_NAMES = ["Blue", "Violet", "Pink", "Terracotta", "Amber", "Green", "Teal", "Slate"];
export const DEFAULT_SPACE_COLOR = SPACE_COLORS[0];
const DEFAULT_SPACE_ICON = "package";

/**
 * Where an agent stands. Until a probe reports it, it is checking; once a whole probe has answered
 * (`agentsProbed`), an agent it did not report is not on this Mac — a card left on "Checking…" for a
 * kind nobody is going to report is a page that claims to be working forever. Not "any row has
 * arrived": the two lead cards are probed on their own, ahead of the rest, and their rows say nothing
 * about the agents behind the fold.
 */
function standing(kind: AgentKind, probe: Parameters<typeof agentAvailability>[1], probedAll: boolean): AgentAvailability {
  const a = agentAvailability(kind, probe);
  if (a.state !== "unknown" || !probedAll) return a;
  const label = AGENT_META[kind].label;
  return { state: "missing", title: `${label} isn’t installed`, reason: `Realm could not find ${label} on this ${capabilities().machine}.`, command: AGENT_CLI_COMMANDS[kind].install };
}

/** One word for where an agent stands, for the folded list. */
function shortState(a: AgentAvailability, loggedIn: boolean | null | undefined): string {
  if (a.state === "unknown") return "";
  if (a.state === "missing") return "Not installed";
  if (a.state === "logged_out") return "Signed out";
  return loggedIn ? "Signed in" : "Installed";
}

const SETUP_STEPS = [
  { label: "Welcome", icon: "Home09", title: "Welcome to Realm", detail: "Work with AI agents like Claude and Codex, one space for each project." },
  { label: "Agent", icon: "Cpu", title: "Choose your agent", detail: "Realm installs it and signs you in. No terminal needed." },
  { label: "Space", icon: "Cube", title: "Set up your space", detail: "A space keeps a project’s sessions, files and memory together." },
  { label: "Appearance", icon: "Sun03", title: "Make Realm feel at home", detail: "Choose how Realm looks on this Mac." },
  { label: "Extras", icon: "SmartPhone01", title: "Bring more with you", detail: "Both are available later in Settings." },
  { label: "Ready", icon: "BubbleChat", title: "Your space is ready", detail: "" },
] as const;

const STEP_ART = [welcomeArt, agentArt, spaceArt, extrasArt, extrasArt];
const READY_STEP = SETUP_STEPS.length - 1;
/** Get started walks the steps a first space needs; Set up myself walks every one, as first run always has. */
const GUIDED_STEPS = [0, 1, 2, READY_STEP];
const ALL_STEPS = SETUP_STEPS.map((_, i) => i);
const THEME_CHOICES = { system: "System", light: "Light", dark: "Dark" } as const;

type SpaceIdentity = { name: string; icon: string; color: string };

function SpaceTile({ space, size, glyph }: { space: SpaceIdentity; size: number; glyph: number }) {
  return <span className="onboarding-space-tile" style={{ width: size, height: size, background: space.color, color: tileGlyph(space.color) }}>
    {space.icon === DEFAULT_SPACE_ICON ? <Glyph name="Cube" size={glyph} /> : <SpaceIcon icon={space.icon} size={glyph} solid />}
  </span>;
}

function OnboardingProgress({ step, path }: { step: number; path: readonly number[] }) {
  return <div className="sidebar-setup">
    <div className="ob-sidebar-label">Setup</div>
    <ol className="onboarding-progress" aria-label="Setup progress">
      {path.map((i) => {
        const { label, icon } = SETUP_STEPS[i]!;
        return <li key={label} className={i === step ? "sb-row on" : "sb-row quiet"} aria-current={i === step ? "step" : undefined}>
          <Glyph name={i < step ? "Tick02" : icon} size={15} className={i < step ? "complete" : ""} /><span className="t">{label}</span>
        </li>;
      })}
    </ol>
  </div>;
}

export function OnboardingChrome({ space, ready, back, animate }: {
  space: SpaceIdentity | null; ready?: boolean; back?: () => void; animate?: boolean;
}) {
  return <>
    <div className="onboarding-chrome">
      <button type="button" className="tb ob-btn icon sm ghost" style={{ left: 76 }} aria-label="Back a setup step" disabled={!back} onClick={back}><Glyph name="ArrowLeft01" /></button>
      <span className="tb ob-btn icon sm ghost" style={{ left: 106 }} aria-hidden="true"><Glyph name="ArrowRight01" /></span>
      {(["LayoutLeft", "Search01", "PencilEdit02"] as const).map((name, i) =>
        <span key={name} className="tb tb-sb ob-btn icon sm ghost" style={{ left: 238 + i * 30 }} aria-hidden="true"><Glyph name={name} /></span>)}
      <div className="ob-crumb">
        <span className="onboarding-crumb">{ready && space ? <><SpaceTile space={space} size={18} glyph={12} /><span className="onboarding-space-title">{space.name}</span><Glyph name="ArrowRight01" size={14} /><b>New session</b></> : "Set up Realm"}</span>
      </div>
    </div>
    <nav className="ob-rail" aria-hidden="true">
      {(["Home09", "Book02", "Plug01", "Clock01", "GitCompare"] as const).map((name, i) =>
        <span className={i === 0 ? "rail-slot sec" : "rail-slot"} key={name}><Glyph name={name} size={20} /></span>)}
      <span className="divider" />
      {space && <span className="rail-slot on onboarding-rail-space" data-animate={animate || undefined}><SpaceTile space={space} size={28} glyph={16} /></span>}
      <span className="rail-slot"><Glyph name="Add01" size={20} /></span>
      <div className="bottom">
        <span className="rail-slot"><Glyph name="Gift" size={20} /></span>
        <span className="rail-slot"><span className="avatar"><Glyph name="User" /></span></span>
      </div>
    </nav>
  </>;
}

export function OnboardingSidebar({ step = READY_STEP, guided = false, space, agent, folder }: {
  step?: number; guided?: boolean; space: SpaceIdentity | null; agent?: AgentKind; folder?: string | null;
}) {
  const path = guided ? GUIDED_STEPS : ALL_STEPS;
  const ready = step === READY_STEP;
  const sidebar = useRef<HTMLElement>(null);
  useDissolve(sidebar);
  return <aside ref={sidebar} className="ob-sidebar" aria-label="Setup">
    <div className="ob-sidebar-head">{space ? <><SpaceTile space={space} size={24} glyph={15} /><span data-space-title>{space.name}</span></>
      : <><img src={markUrl} width={19} height={23} alt="" />Realm</>}</div>
    {space && <>
      <div className="ob-sidebar-label">Sessions</div>
      <div className={ready ? "sb-row on" : "sb-row quiet"}><Glyph name="BubbleChat" /><span className="t">{ready ? "New session" : "No sessions yet"}</span></div>
    </>}
    {agent && !ready && <>
      <div className="ob-sidebar-label">Default agent</div>
      <div className="sb-row"><OnboardingAgentMark kind={agent} /><span className="t">{isLead(agent) ? LEAD_COPY[agent].name : AGENT_META[agent].label}</span></div>
    </>}
    <OnboardingProgress step={step} path={path} />
    {space && !ready && <div className="sidebar-folder" title={folder ?? undefined}>
      <Glyph name="Folder01" size={15} /><span>{folder ? tildePath(folder) : "Realm folder"}</span>
    </div>}
  </aside>;
}

export function Onboarding() {
  const agentProbe = useApp((s) => s.agentProbe);
  const agentsProbed = useApp((s) => s.agentsProbed);
  const lastAgentKind = useApp((s) => s.lastAgentKind);
  const probeAgents = useApp((s) => s.probeAgents);
  const probeAgent = useApp((s) => s.probeAgent);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const refreshAccounts = useApp((s) => s.refreshAccounts);
  const setDefaultAgent = useApp((s) => s.setDefaultAgent);
  const completeOnboarding = useApp((s) => s.completeOnboarding);
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const run = useApp((s) => s.run);
  const theme = useApp((s) => s.themePref);
  const setTheme = useApp((s) => s.setThemePref);
  const profileId = useApp((s) => s.activeProfileId ?? s.profiles[0]?.id ?? "");
  const [step, setStep] = useState(0);
  const [guided, setGuided] = useState(true);
  const path = guided ? GUIDED_STEPS : ALL_STEPS;
  const [backwards, setBackwards] = useState(false);
  const back = () => { setBackwards(true); setStep(path[path.indexOf(step) - 1] ?? 0); };
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<AgentKind | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [icon, setIcon] = useState<string>(DEFAULT_SPACE_ICON);
  const [color, setColor] = useState<string>(DEFAULT_SPACE_COLOR);
  const [showOthers, setShowOthers] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  useDissolve(stage);
  useEffect(() => {
    for (const src of [agentArt, spaceArt, extrasArt, readyArt]) {
      const image = new Image();
      image.src = src;
      void image.decode?.().catch(() => {});
    }
  }, []);

  /* The full probe can wait on a slow model listing. Ask for the two lead agents in parallel. */
  useEffect(() => {
    run(() => probeAgents());
    for (const k of LEAD_AGENTS) run(() => probeAgent(k));
    run(() => refreshCliStatus());
    run(() => refreshAccounts(true));
  }, [probeAgents, probeAgent, refreshCliStatus, refreshAccounts, run]);

  const availability = (k: AgentKind) => standing(k, agentProbe, agentsProbed);
  const others = SELECTABLE_AGENT_KINDS.filter((k) => !isLead(k));
  const firstReady = [...LEAD_AGENTS, ...others].find((k) => availability(k).state === "ready");
  const agent = picked ?? lastAgentKind ?? firstReady ?? FALLBACK_AGENT;
  const othersOpen = showOthers ?? !isLead(agent);
  const probed = agentsProbed || LEAD_AGENTS.every((k) => agentProbe.some((r) => r.kind === k));
  const pick = (kind: AgentKind) => { setPicked(kind); run(() => setDefaultAgent(kind)); };
  const signIn = useApp((s) => s.agentSignIns[agent]);
  const signingIn = step === 1 && isLead(agent) && signInLive(signIn);
  useEffect(() => {
    if (step === 2) nameRef.current?.focus({ preventScroll: true });
    else heading.current?.focus({ preventScroll: true });
  }, [step, signingIn]);

  const suggested = folder ? folderName(folder) : DEFAULT_SPACE_NAME;
  const spaceName = name.trim() || suggested;
  const agentName = isLead(agent) ? LEAD_COPY[agent].name : AGENT_META[agent].label;
  const page = SETUP_STEPS[step]!;
  const space = { name: spaceName, icon, color };
  const advance = (openLibrary = false) => {
    if (busy || signingIn) return;
    if (step === 1) setPicked(agent);
    const following = path[path.indexOf(step) + 1] ?? READY_STEP;
    if (following !== READY_STEP) {
      setBackwards(false);
      setStep(following);
      return;
    }
    setBusy(true);
    run(async () => {
      try {
        await completeOnboarding({ name: spaceName, agentKind: agent, folder, icon, color, guided });
        if (openLibrary) await openDestinationPage("library-page");
      } finally { setBusy(false); }
    });
  };

  return (
    <div className="onboarding-shell">
      <OnboardingChrome space={step >= 3 ? space : null} back={step > 0 && !busy && !signingIn ? back : undefined} animate={step === 3 && !backwards} />
      <div className="ob-frame">
        <OnboardingSidebar step={step} guided={guided} space={step >= 3 ? space : null} agent={step >= 2 ? agent : undefined} folder={folder} />
        <section className="ob-main" aria-labelledby="onboarding-title">
          <div ref={stage} className="ob-stage">
            <OnboardingArt src={STEP_ART[step]!} />
            <form className="onboarding" data-step={signingIn ? "sign-in" : page.label.toLowerCase()} aria-labelledby="onboarding-title"
              onSubmit={(e) => { e.preventDefault(); if (step === 0) setGuided(true); advance(); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target === heading.current) {
                  e.preventDefault();
                  advance();
                }
              }}>
              <header key={signingIn ? "sign-in" : step} className="onboarding-hero" data-animate={step > 0 || backwards || undefined}
                style={backwards && !signingIn ? { "--ob-travel": "-6px" } as CSSProperties : undefined}>
                {step === 0 && <img className="realm-mark onboarding-mark" src={markUrl} alt="" width={32} style={{ height: 38 }} draggable={false} />}
                <h1 id="onboarding-title" tabIndex={-1} ref={heading}>{signingIn ? `Connect ${agentName}` : page.title}</h1>
                <p>{signingIn ? `Finish signing in with ${agent === "codex" ? "ChatGPT" : agentName} in your browser.` : page.detail}</p>
              </header>
              <div className="step-body">
                {step === 0 && <div className="space-anatomy">
                  <span><Glyph name="BubbleChat" />Sessions</span>
                  <span><Glyph name="Folder01" />Files</span>
                  <span><Glyph name="Brain02" />Memory</span>
                </div>}
                {signingIn && isLead(agent) && <AgentSignIn kind={agent} signIn={signIn} />}
                {step === 1 && !signingIn && (
                  <fieldset className="onboarding-step" aria-label="Default agent" aria-busy={!probed || undefined}>
                    {LEAD_AGENTS.map((kind) => <AgentCard key={kind} kind={kind} selected={agent === kind} onPick={() => pick(kind)} />)}
                    <button type="button" className="ob-btn ghost more-agents" aria-expanded={othersOpen} onClick={() => setShowOthers(!othersOpen)}>
                      <Glyph name="ArrowDown01" size={14} />{othersOpen ? "Fewer agents" : "More agents"}
                    </button>
                    {(othersOpen || !isLead(agent)) && (
                      <div className="other-agents">
                        {others.filter((kind) => othersOpen || kind === agent).map((kind) => (
                          <label key={kind} className="ob-choice other-agent">
                            <input type="radio" name="default-agent" value={kind} checked={agent === kind} onChange={() => pick(kind)} />
                            <OnboardingAgentMark kind={kind} size={19} />
                            <span className="row-copy"><strong>{AGENT_META[kind].label}</strong></span>
                            <small>{shortState(availability(kind), agentProbe.find((p) => p.kind === kind)?.loggedIn)}</small>
                            <RadioMark on={agent === kind} />
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>
                )}
                {step === 2 && <SpaceFields folder={folder} onFolder={setFolder} profileId={profileId} nameRef={nameRef} name={name} onName={setName} suggested={suggested}
                  space={space} onIcon={setIcon} onColor={setColor} guided={guided} />}
                {step === 3 && <>
                  <fieldset className="theme-choices" aria-label="Appearance">
                    {(Object.keys(THEME_CHOICES) as ThemePref[]).map((pref) => (
                      <label key={pref} className="ob-choice theme-choice">
                        <input type="radio" name="appearance" checked={theme === pref} onChange={() => run(() => setTheme(pref))} />
                        <span className={`theme-preview ${pref}`} aria-hidden="true">
                          <span className="mini-rail"><i /><i /><i /></span>
                          <span className="mini-side"><i /><i /><i /></span>
                          <span className="mini-main"><i /><i /><b /></span>
                        </span>
                        <span>{THEME_CHOICES[pref]}</span><RadioMark on={theme === pref} />
                      </label>
                    ))}
                  </fieldset>
                  <p className="ob-hint">Wallpapers are in Settings › Appearance.</p>
                </>}
                <OnboardingExtras visible={step === 4} profileId={profileId} onOpenLibrary={() => advance(true)} />
              </div>
              {!signingIn && <footer className="ob-controls">
                {step > 0 && <button type="button" className="ob-btn lg ghost" disabled={busy} onClick={back}>
                  <Glyph name="ArrowLeft01" size={15} />Back
                </button>}
                <span className="control-gap" />
                {step === 0 && <button type="button" className="ob-btn lg ghost" title="Every step: agent, space, appearance, iPhone and past sessions."
                  onClick={() => { setGuided(false); advance(); }}>Set up myself</button>}
                {(step === 1 || step >= 3) && <button type="button" className="ob-btn lg ghost" disabled={busy} onClick={() => advance()}>Skip</button>}
                <button type="submit" className="ob-btn lg primary" disabled={busy}>
                  {busy ? "Opening space…" : step === 0 ? "Get started" : "Continue"}
                  <kbd className="ob-kbd return" aria-hidden="true">↵</kbd>
                </button>
              </footer>}
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}

/** Folder and name. Get started keeps the icon and colour one fold down, on their defaults until
 *  asked for; Set up myself shows them up front. */
function SpaceFields({ folder, onFolder, profileId, nameRef, name, onName, suggested, space, onIcon, onColor, guided }: {
  folder: string | null; onFolder: (folder: string | null) => void; profileId: string;
  nameRef: React.Ref<HTMLInputElement>; name: string; onName: (name: string) => void; suggested: string;
  space: SpaceIdentity; onIcon: (icon: string) => void; onColor: (color: string) => void; guided: boolean;
}) {
  const [looks, setLooks] = useState(!guided);
  const pickFolder = useApp((s) => s.pickFolder);
  const pathForFile = useApp((s) => s.pathForFile);
  const run = useApp((s) => s.run);
  const drop = useFileDrop((files) => {
    const path = files.map(pathForFile).find(Boolean);
    if (path) onFolder(path);
  }, true);
  const made = useMadeFolder(profileId, folder ? "" : space.name);
  const choose = () => run(async () => {
    const path = await pickFolder();
    if (path) onFolder(path);
  });
  return <div className="space-fields">
    <div className="folder-field" {...drop.handlers}>
      <span className="field-label">Project folder</span>
      <div className="ob-field"><Glyph name="Folder01" size={18} />
        <span className={folder ? "mono" : undefined}>{drop.dropping ? "Drop to use this folder" : folder ? tildePath(folder) : "Use a new Realm folder"}</span>
        <button type="button" className="ob-btn lg ghost" onClick={choose}>{folder ? "Change…" : "Choose…"}</button>
        {folder && <button type="button" className="ob-btn icon ghost remove-folder" aria-label="Remove folder" onClick={() => onFolder(null)}><Icon name="close" size={14} /></button>}
      </div>
    </div>
    <div className="name-field">
      <label className="field-label" htmlFor="onboarding-space-name">Space name</label>
      <div className="identity">
        {looks ? <IconPicker variant="tile" tint={space.color} icon={space.icon} profileId={profileId} onPick={onIcon}
          tile={<SpaceTile space={space} size={44} glyph={22} />} /> : <SpaceTile space={space} size={44} glyph={22} />}
        <input ref={nameRef} id="onboarding-space-name" className="ob-field" value={name} placeholder={suggested}
          maxLength={52} spellCheck={false} autoComplete="off" onChange={(e) => onName(e.target.value)} />
      </div>
    </div>
    {guided && <button type="button" className="ob-btn ghost more-looks" aria-expanded={looks} onClick={() => setLooks(!looks)}>
      <Glyph name="ArrowDown01" size={14} />Icon and colour
    </button>}
    {looks && <fieldset className="ob-swatches" aria-label="Space color">{SPACE_COLORS.map((color, i) =>
      <label key={color} aria-label={COLOR_NAMES[i]}>
        <input type="radio" name="space-color" value={color} checked={space.color === color} onChange={() => onColor(color)} />
        <span style={{ "--swatch": color } as CSSProperties} />
      </label>)}
    </fieldset>}
    {!folder && <p className="ob-hint" title={made ?? undefined}>Realm creates a folder for this space on your Mac.</p>}
  </div>;
}

/**
 * One lead agent, as a card: picking it (the radio is the card's head), and below, the one thing its
 * state needs — Checking…, Install, Sign in with …, the browser step of a sign-in, a code to paste
 * back, or Ready. Every action also picks the agent it acts on: someone who signs in to Codex means
 * Codex.
 */
function AgentCard({ kind, selected, onPick }: { kind: LeadAgent; selected: boolean; onPick: () => void }) {
  const probe = useApp((s) => s.agentProbe);
  const probedAll = useApp((s) => s.agentsProbed);
  const cli = useApp((s) => s.cliStatus.find((r) => r.kind === kind) ?? null);
  const job = useApp((s) => s.cliJobs[kind]);
  const signIn = useApp((s) => s.agentSignIns[kind]);
  /* The CLI's own login, the one first run signs in: the account kept where the CLI keeps its own. */
  const account = useApp((s) => s.accounts.find((a) => a.kind === kind && a.configDir === null) ?? null);
  const runCliAction = useApp((s) => s.runCliAction);
  const startAgentSignIn = useApp((s) => s.startAgentSignIn);
  const run = useApp((s) => s.run);
  const copy = LEAD_COPY[kind];
  const a = standing(kind, probe, probedAll);
  const loggedIn = probe.find((p) => p.kind === kind)?.loggedIn ?? null;
  const signInNow = () => { onPick(); run(() => startAgentSignIn(kind)); };
  const [details, setDetails] = useState(false);

  /* A signed-out agent's state goes under its name, where the maker usually is: beside Connect, as a
     pill, it left the name too little of the head and the name was drawn cut short. */
  const signedOut = a.state === "logged_out" && signIn?.state !== "done";
  const failed = signIn?.state === "failed";
  const sub = signedOut
    ? <small data-tone={failed ? "danger" : undefined} title={signIn?.detail ?? undefined}>{failed ? "The sign-in didn't finish. Try again." : "Installed, not signed in"}</small>
    : <small>{copy.by}</small>;
  let foot: ReactNode;
  if (job?.state === "running") {
    const tail = job.output.trimEnd().split("\n").at(-1) ?? "";
    foot = (
      <div className="agent-card-signin">
        <span className="agent-card-status" data-busy><Spinner size={12} />Installing {copy.name}…</span>
        {tail && !details && <span className="agent-card-tail" title={job.command}>{tail}</span>}
      </div>
    );
  } else if (a.state === "unknown") {
    foot = <span className="ob-status" data-busy><Spinner size={12} />Checking…</span>;
  } else if (a.state === "ready" || signIn?.state === "done") {
    foot = (
      <span className="ob-status done">
        <Glyph name="Tick02" size={14} /><span className="ob-status-words">{!(loggedIn || signIn?.state === "done") ? "Ready" : account?.email ? `Signed in as ${account.email}` : "Signed in"}</span>
      </span>
    );
  } else if (a.state === "logged_out") {
    foot = <button type="button" className="ob-btn lg secondary" aria-label={copy.signIn} onClick={signInNow}>Connect</button>;
  } else {
    // Missing. The server offers the install it can actually run; where it cannot (no npm on this
    // Mac), it says why, and the honest next step is the thing that provides npm.
    const offer = cli && cli.action === "install" && cli.command ? cli.command : null;
    foot = (
      <div className="agent-card-signin">
        {job?.state === "failed" && <span className="agent-card-note" data-tone="danger" title={job.error ?? undefined}>The install didn't finish. Try again.</span>}
        {offer ? (
          <button type="button" className="btn agent-card-action" title={offer} onClick={() => { onPick(); run(() => runCliAction(kind, "install")); }}>
            <Icon name="download" size={14} />Install {copy.name}
          </button>
        ) : (
          <>
            <span className="agent-card-note">{cli?.refusal ?? `${copy.name} isn't on this ${capabilities().machine} yet.`}</span>
            {/node/i.test(cli?.refusal ?? "") && (
              <button type="button" className="btn-quiet" onClick={() => window.open("https://nodejs.org/en/download", "_blank")}>Get Node.js</button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="agent-card sq-lg" aria-live="polite">
      <label className="ob-choice ob-agent-choice">
        <input type="radio" name="default-agent" value={kind} checked={selected} onChange={onPick} />
        <span className="agent-mark"><OnboardingAgentMark kind={kind} size={23} /></span>
        <span className="row-copy"><strong>{copy.name}</strong>{sub}</span>
        <RadioMark on={selected} />
      </label>
      {foot}
      {a.state !== "unknown" && <button type="button" className="ob-btn icon ghost agent-card-more" aria-expanded={details}
        aria-label={`${copy.name} details`} title={job ? "Version, where it is and the install's log" : "Version and where it is"} onClick={() => setDetails(!details)}>
        <Glyph name="ArrowDown01" size={14} />
      </button>}
      {details && a.state !== "unknown" && <AgentDetails kind={kind} availability={a} cli={cli} probe={probe.find((p) => p.kind === kind) ?? null} job={job ?? null} plan={account?.plan ?? null} />}
    </div>
  );
}

/**
 * What a card's plain words leave out: the version, where the command was found, the command Realm
 * runs for the step the card offers, and everything an install printed. One fold under the card, for
 * whoever wants to check it themselves.
 */
function AgentDetails({ kind, availability, cli, probe, job, plan }: {
  kind: LeadAgent; availability: AgentAvailability; cli: CliStatus | null; probe: AgentProbe | null; job: CliJob | null; plan: string | null;
}) {
  const log = useRef<HTMLPreElement>(null);
  useDissolve(log);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [job?.output]);
  const missing = availability.state === "missing";
  const found = cli?.binPath ? tildePath(cli.binPath) : missing ? `Not on this ${capabilities().machine}` : kind === "claude" ? "Realm’s own copy" : null;
  const rows: [string, string | null | undefined][] = [
    ["Plan", plan],
    ["Version", cli?.version ?? probe?.version],
    ["Found at", found],
    ["Installs with", job ? job.command : missing ? cli?.command : null],
    ["Signs in with", availability.state === "logged_out" ? AGENT_CLI_COMMANDS[kind].login : null],
  ];
  return <div className="agent-card-signin agent-card-details" data-selectable>
    <dl className="agent-card-facts">
      {rows.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {job && <pre className="cli-job-output" ref={log} aria-label="Install log">{job.output || "Waiting for output…"}</pre>}
  </div>;
}

function AgentSignIn({ kind, signIn: live }: { kind: LeadAgent; signIn: SignInState }) {
  const copy = LEAD_COPY[kind];
  const sendAgentSignInCode = useApp((s) => s.sendAgentSignInCode);
  const cancelAgentSignIn = useApp((s) => s.cancelAgentSignIn);
  const run = useApp((s) => s.run);
  const [code, setCode] = useState("");
  const sendCode = () => {
    const value = code.trim();
    if (!value) return;
    setCode("");
    run(() => sendAgentSignInCode(kind, value));
  };
  return (
    <>
      <div className="browser-card sq-lg">
        <span className="agent-mark"><OnboardingAgentMark kind={kind} size={25} /></span>
        <span className="row-copy"><strong>{kind === "codex" ? "ChatGPT account" : "Claude account"}</strong></span>
        <span className="ob-status" role="status"><span className="waiting" />
          {live.state === "starting" ? "Opening the sign-in page…" : "Waiting for browser"}
        </span>
      </div>
      {live.state === "code" && (
        <>
          <span className="agent-card-note">If the page shows a code, paste it here.</span>
          <div className="agent-code-row">
            <input className="agent-code" aria-label={`Code from ${copy.name}'s sign-in page`} value={code}
              spellCheck={false} autoComplete="off" onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); sendCode(); } }} />
            <button type="button" className="btn primary" disabled={code.trim() === ""} onClick={sendCode}>Continue</button>
          </div>
        </>
      )}
      <div className="browser-actions">
        {live.url && (
          <button type="button" className="ob-btn lg secondary" onClick={() => window.open(live.url!, SYSTEM_BROWSER_FRAME)}>Open the page again<Glyph name="ArrowUpRight01" size={15} /></button>
        )}
        <button type="button" className="ob-btn lg ghost" onClick={() => run(() => cancelAgentSignIn(kind))}>Cancel</button>
      </div>
    </>
  );
}
