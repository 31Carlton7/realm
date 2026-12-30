import { SYSTEM_BROWSER_FRAME, AGENT_META, SELECTABLE_AGENT_KINDS, type AgentKind, type AgentSignIn as SignInState, type ImportSource } from "@realm/contracts";
import { Icon, tileGlyph } from "@realm/ui";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { FALLBACK_AGENT, folderName, useApp, useAppStore, type AppState } from "../state/store";
import { LEAD_AGENTS, LEAD_COPY, agentAvailability, isLead, type AgentAvailability, type LeadAgent } from "../state/agent-availability";
import { capabilities } from "../platform";
import { signInLive } from "./AccountSignIn";
import { installPercent, installSentence, setUpAgent } from "./agent-setup";
import { Spinner } from "./Spinner";
import { useDissolve } from "./ScrollFades";
import { useFileDrop } from "./use-file-drop";
import { useMadeFolder } from "./space-fields";
import { IconPicker } from "./IconPicker";
import { tildePath } from "../panes/documents/home-model";
import { OnboardingAgentMark, OnboardingGlyph as Glyph } from "./OnboardingGlyph";
import { SpaceIcon } from "./SpaceIcon";
import { OnboardingArt } from "./OnboardingArt";
import { OnboardingPhone } from "./OnboardingExtras";
import { ImportProgressRow, ImportStep, usePastWork, useSessionImport, type ImportRun, type PastWork } from "./OnboardingImport";
import { MakeItYours, SetupBackdrop } from "./OnboardingLook";
import { RadioMark } from "./Radio";
import welcomeArt from "../assets/onboarding/welcome.jpg";
import agentArt from "../assets/onboarding/agent.jpg";
import spaceArt from "../assets/onboarding/space.jpg";
import extrasArt from "../assets/onboarding/extras.jpg";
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
  return { state: "missing", title: `${label} isn’t installed`, reason: `Realm could not find ${label} on this ${capabilities().machine}.`, command: null };
}

/** One word for where an agent stands, for the folded list. */
function shortState(a: AgentAvailability, loggedIn: boolean | null | undefined): string {
  if (a.state === "unknown") return "";
  if (a.state === "missing") return "Not installed";
  if (a.state === "logged_out") return "Signed out";
  return loggedIn ? "Signed in" : "Installed";
}

/** Whether Continue has something to do for this agent before setup goes on: add it, sign it in, or
 *  both. An agent Realm cannot add here, or one still being checked, has nothing Continue can do. */
function needsSetUp(kind: AgentKind, s: Pick<AppState, "agentProbe" | "agentsProbed" | "cliStatus" | "cliJobs" | "agentSignIns">): kind is LeadAgent {
  if (!isLead(kind) || s.agentSignIns[kind]?.state === "done") return false;
  const a = standing(kind, s.agentProbe, s.agentsProbed);
  if (a.state === "logged_out") return true;
  if (a.state !== "missing") return false;
  const job = s.cliJobs[kind]?.state;
  const row = s.cliStatus.find((r) => r.kind === kind);
  return job === "running" || job === "ok" || (row?.action === "install" && !!row.command);
}

export type StepId = "welcome" | "import" | "agent" | "space" | "appearance" | "extras" | "ready";
type GlyphName = Parameters<typeof Glyph>[0]["name"];

/** Every step setup has, in order. `art` is the chapter picture behind the panel; Make it yours and
 *  the steps after it show the background it picked instead. */
const STEPS: Record<StepId, { label: string; icon: GlyphName; title: string; detail: string; art: string | null }> = {
  welcome: { label: "Welcome", icon: "Home09", title: "Welcome to Realm", detail: "Work with AI agents like Claude and Codex, one space for each project.", art: welcomeArt },
  import: { label: "Your work", icon: "Download01", title: "Bring your work with you", detail: "", art: extrasArt },
  agent: { label: "Agent", icon: "Cpu", title: "Pick your agent", detail: "Realm sets it up and signs you in. No terminal needed.", art: agentArt },
  space: { label: "Space", icon: "Cube", title: "Name your space", detail: "A space keeps a project’s sessions, files and memory together.", art: spaceArt },
  appearance: { label: "Make it yours", icon: "Sun03", title: "Make it yours", detail: "Pick a look. Realm changes as you choose.", art: null },
  extras: { label: "iPhone", icon: "SmartPhone01", title: "Take it with you", detail: "Follow sessions and reply from your iPhone, now or later in Settings.", art: null },
  ready: { label: "First session", icon: "BubbleChat", title: "", detail: "", art: null },
};
const ORDER = Object.keys(STEPS) as StepId[];
const isStep = (v: string): v is StepId => (ORDER as string[]).includes(v);

const IMPORT_DETAIL: Record<PastWork["state"], string> = {
  looking: "Realm is looking for past sessions on this Mac.",
  found: "Realm found past sessions on this Mac. Bring them over, or start fresh.",
  none: "Realm found no past sessions from Claude Code, Codex or Cursor on this Mac.",
};
const IMPORT_UNDERWAY = "They come over in the background while you finish setting up.";

/**
 * The steps a run walks. Get started leaves out Bring your work with you once nothing is found. The
 * iPhone is in no path: pairing is a card on Home after the first answer. A step on screen stays in
 * the path, so a scan that answers while it is read never moves the person off it, and a setup left on
 * the iPhone step by an older build still opens there.
 */
export function setupPath(every: boolean, work: PastWork["state"], at?: StepId): StepId[] {
  return ORDER.filter((id) => id === at
    || (id !== "extras" && (id !== "import" || every || work !== "none")));
}

type SpaceIdentity = { name: string; icon: string; color: string };

function SpaceTile({ space, size, glyph }: { space: SpaceIdentity; size: number; glyph: number }) {
  return <span className="onboarding-space-tile" style={{ width: size, height: size, background: space.color, color: tileGlyph(space.color) }}>
    {space.icon === DEFAULT_SPACE_ICON ? <Glyph name="Cube" size={glyph} /> : <SpaceIcon icon={space.icon} size={glyph} solid />}
  </span>;
}

function OnboardingProgress({ step, path, importing }: { step: StepId; path: readonly StepId[]; importing: ImportRun }) {
  const at = path.indexOf(step);
  return <div className="sidebar-setup">
    <div className="ob-sidebar-label">Setup</div>
    <ol className="onboarding-progress" aria-label="Setup progress">
      {path.map((id, i) => {
        if (id === "import" && importing.phase !== "idle") return <ImportProgressRow key={id} run={importing} current={id === step} />;
        const { label, icon } = STEPS[id];
        return <li key={id} className={id === step ? "sb-row on" : "sb-row quiet"} aria-current={id === step ? "step" : undefined}>
          <Glyph name={i < at ? "Tick02" : icon} size={15} className={i < at ? "complete" : ""} /><span className="t">{label}</span>
        </li>;
      })}
    </ol>
  </div>;
}

/** A dot for each step of the panel, the one on screen drawn long. The sidebar already names the
 *  step, so a screen reader is not told it twice. */
function StepDots({ step, path }: { step: StepId; path: readonly StepId[] }) {
  const at = path.indexOf(step);
  return <span className="ob-dots" aria-hidden="true">
    {path.filter((id) => id !== "ready").map((id, i) => <i key={id} data-at={i === at || undefined} data-done={i < at || undefined} />)}
  </span>;
}

/** Realm's mark, three planes that settle into place one after another as setup opens. */
function DrawnMark() {
  const clip = `ob-mark-${useId().replace(/:/g, "")}`;
  return <svg className="ob-mark" width={40} height={48} viewBox="0 0 40 48" aria-hidden="true">
    <defs><clipPath id={clip}><path clipRule="evenodd" d="M0.5196 24.9A1.8 1.8 0 0 1 0.5196 23.1L9.4804 7.5795A1.8 1.8 0 0 1 11.0392 6.6795L28.9608 6.6795A1.8 1.8 0 0 1 30.5196 7.5795L39.4804 23.1A1.8 1.8 0 0 1 39.4804 24.9L30.5196 40.4205A1.8 1.8 0 0 1 28.9608 41.3205L11.0392 41.3205A1.8 1.8 0 0 1 9.4804 40.4205ZM24.4 20.8823L28.2 14.3005L35.9 27.6373L32.1 34.2191Z" /></clipPath></defs>
    <g clipPath={`url(#${clip})`}>
      <path className="ob-plane" style={{ "--i": 0 } as CSSProperties} fill="#9cc1ff" d="M20 24L0 24L10 6.6795L30 6.6795Z" />
      <path className="ob-plane" style={{ "--i": 1 } as CSSProperties} fill="#4f8cf5" d="M20 24L30 41.3205L10 41.3205L0 24Z" />
      <path className="ob-plane" style={{ "--i": 2 } as CSSProperties} fill="#2457c4" d="M20 24L30 6.6795L40 24L30 41.3205Z" />
    </g>
  </svg>;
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

/** Setup's sidebar. Beside the first session it lists the steps setup walked, which the store kept, and
 *  follows the import on its own while the steps' sidebar is up. */
export function OnboardingSidebar({ step = "ready", path, guided = false, space, agent, folder, importing }: {
  step?: StepId; path?: readonly StepId[]; guided?: boolean; space: SpaceIdentity | null; agent?: AgentKind; folder?: string | null;
  importing?: ImportRun;
}) {
  const walked = useApp((s) => s.onboardingSteps);
  const followed = useSessionImport("", importing === undefined).run;
  const steps = path ?? walked?.filter(isStep) ?? setupPath(!guided, "none");
  const ready = step === "ready";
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
    <OnboardingProgress step={step} path={steps} importing={importing ?? followed} />
    {space && !ready && <div className="sidebar-folder" title={folder ?? undefined}>
      <Glyph name="Folder01" size={15} /><span>{folder ? tildePath(folder) : "Realm folder"}</span>
    </div>}
  </aside>;
}

/** The setup sidebar on its way out, over the space's own, which is already in its place. Under
 *  Reduce motion it is gone at once. */
export function OnboardingFold({ space, guided, onDone }: { space: SpaceIdentity; guided: boolean; onDone: () => void }) {
  const [still] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true);
  useEffect(() => {
    if (still) { onDone(); return; }
    // A window gone quiet pauses its animations, and the space's sidebar is already under this one.
    const late = setTimeout(onDone, 1_000);
    return () => clearTimeout(late);
  }, [still, onDone]);
  if (still) return null;
  return <div className="onboarding-sheet ob-fold" aria-hidden="true" inert onAnimationEnd={(e) => { if (e.target === e.currentTarget) onDone(); }}>
    <OnboardingSidebar space={space} guided={guided} />
  </div>;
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
  const saveOnboardingStep = useApp((s) => s.saveOnboardingStep);
  const run = useApp((s) => s.run);
  const profileId = useApp((s) => s.activeProfileId ?? s.profiles[0]?.id ?? "");
  /* Where a first run quit halfway was left. Read once: from here on the steps are this screen's. */
  const saved = useApp((s) => s.onboardingStep);
  const [left] = useState(saved);
  const importer = useSessionImport(profileId);
  const underway = importer.run.phase === "running" || importer.run.phase === "done";
  /* A failed import looks again, so the cards count only what is still missing. */
  const work = usePastWork(importer.run.phase === "failed" ? importer.jobId ?? "refused" : "");
  /* The sources unticked, kept while the person goes back and forth. */
  const [leftOut, setLeftOut] = useState<ImportSource[]>([]);
  const [every, setEvery] = useState(left?.every ?? false);
  const [step, setStep] = useState<StepId>(left && isStep(left.step) && left.step !== "ready" ? left.step : "welcome");
  /* Once an import has run, its step and its row stay, though a second look finds nothing left to bring. */
  const past = work.state === "none" && importer.run.phase !== "idle" ? "found" : work.state;
  const path = setupPath(every, past, step);
  const [backwards, setBackwards] = useState(false);
  const [moved, setMoved] = useState(false);
  /* The agent Continue is setting up, and the step of it that failed last. */
  const [settingUp, setSettingUp] = useState<LeadAgent | null>(null);
  const [failed, setFailed] = useState<{ kind: LeadAgent; step: "install" | "sign-in" } | null>(null);
  const setup = useRef<AbortController | null>(null);
  const store = useAppStore();
  const cliStatus = useApp((s) => s.cliStatus);
  const cliJobs = useApp((s) => s.cliJobs);
  const agentSignIns = useApp((s) => s.agentSignIns);
  const cancelAgentSignIn = useApp((s) => s.cancelAgentSignIn);
  const go = (to: StepId, back = false) => { setBackwards(back); setMoved(true); setStep(to); };
  /* Leaving stops the wait, never the install: it carries on in the server and is found done on return. */
  const stopSetUp = () => { setup.current?.abort(); setup.current = null; setSettingUp(null); };
  useEffect(() => () => setup.current?.abort(), []);
  const back = () => {
    stopSetUp();
    if (signingIn) run(() => cancelAgentSignIn(agent));
    go(path[path.indexOf(step) - 1] ?? "welcome", true);
  };
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<AgentKind | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [icon, setIcon] = useState<string>(DEFAULT_SPACE_ICON);
  const [color, setColor] = useState<string>(DEFAULT_SPACE_COLOR);
  const [showOthers, setShowOthers] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  useDissolve(stage);
  useEffect(() => {
    for (const src of [agentArt, spaceArt, extrasArt]) {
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

  /* A run quit halfway opens on its step again; Welcome is where a fresh one starts anyway. */
  useEffect(() => {
    if (step !== "welcome" || left) run(() => saveOnboardingStep({ step, every }));
  }, [step, every, left, run, saveOnboardingStep]);

  const availability = (k: AgentKind) => standing(k, agentProbe, agentsProbed);
  const needs = (k: AgentKind): k is LeadAgent => needsSetUp(k, { agentProbe, agentsProbed, cliStatus, cliJobs, agentSignIns });
  const others = SELECTABLE_AGENT_KINDS.filter((k) => !isLead(k));
  const firstReady = [...LEAD_AGENTS, ...others].find((k) => availability(k).state === "ready");
  const agent = picked ?? lastAgentKind ?? firstReady ?? FALLBACK_AGENT;
  const othersOpen = showOthers ?? !isLead(agent);
  const probed = agentsProbed || LEAD_AGENTS.every((k) => agentProbe.some((r) => r.kind === k));
  const pick = (kind: AgentKind) => {
    if (kind !== agent) stopSetUp();
    setPicked(kind);
    run(() => setDefaultAgent(kind));
  };
  const signIn = useApp((s) => s.agentSignIns[agent]);
  const signingIn = step === "agent" && isLead(agent) && signInLive(signIn);
  useEffect(() => {
    if (step === "space") nameRef.current?.focus({ preventScroll: true });
    else heading.current?.focus({ preventScroll: true });
  }, [step, signingIn]);

  /* Enter continues from anywhere on the page, not only from a field: the keyboard never has to find
     the button. A key pressed in a field or on a control is the form's own to handle. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.isComposing || e.defaultPrevented || e.target !== document.body) return;
      e.preventDefault();
      form.current?.requestSubmit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const suggested = folder ? folderName(folder) : DEFAULT_SPACE_NAME;
  const spaceName = name.trim() || suggested;
  const agentName = isLead(agent) ? LEAD_COPY[agent].name : AGENT_META[agent].label;
  const page = STEPS[step];
  const space = { name: spaceName, icon, color };
  const named = path.indexOf(step) > path.indexOf("space");
  const pastAgent = path.indexOf(step) > path.indexOf("agent");
  /* `all` is Choose each step, which sets the longer path in the same press that leaves Welcome. */
  /* `set` is the agent's setup finishing, which goes on even before this render has seen the sign-in end. */
  const advance = ({ bring = true, all = every, set = false } = {}) => {
    if (busy || (signingIn && !set)) return;
    if (step === "agent") {
      setPicked(agent);
      if (!set && settingUp) return;
      if (!set && needs(agent)) { setUp(agent); return; }
    }
    if (step === "import" && bring && work.state === "found" && !underway) {
      const sources = work.sources.map((s) => s.source).filter((s) => !leftOut.includes(s));
      // None ticked is Start fresh.
      if (sources.length) importer.start(sources);
    }
    const route = setupPath(all, past, step);
    const following = route[route.indexOf(step) + 1] ?? "ready";
    if (following !== "ready") { go(following); return; }
    setBusy(true);
    run(async () => {
      try { await completeOnboarding({ name: spaceName, agentKind: agent, folder, icon, color, guided: !all, steps: route }); }
      finally { setBusy(false); }
    });
  };
  /* Continue on an agent that needs something: add it, sign it in, then go on by itself. */
  const later = useRef(advance);
  later.current = advance;
  const setUp = (kind: LeadAgent) => {
    const ctrl = new AbortController();
    setup.current = ctrl;
    setSettingUp(kind);
    setFailed(null);
    run(async () => {
      const end = await setUpAgent(store, kind, ctrl.signal);
      if (setup.current !== ctrl) return;
      setup.current = null;
      setSettingUp(null);
      if (end.end === "failed") setFailed({ kind, step: end.step });
      if (end.end === "ready") later.current({ set: true });
    });
  };
  const primary = busy ? "Opening space…" : step === "agent" && needs(agent) ? `Set up ${agentName}` : "Continue";
  const detail = step !== "import" ? page.detail : underway ? IMPORT_UNDERWAY : IMPORT_DETAIL[work.state];
  const art = page.art;

  return (
    <div className="onboarding-shell">
      <OnboardingChrome space={named ? space : null} back={step !== "welcome" && !busy ? back : undefined}
        animate={named && path[path.indexOf(step) - 1] === "space" && !backwards} />
      <div className="ob-frame">
        <OnboardingSidebar step={step} path={path} space={named ? space : null} agent={pastAgent ? agent : undefined} folder={folder} importing={importer.run} />
        <section className="ob-main" aria-labelledby="onboarding-title">
          <div ref={stage} className="ob-stage">
            {art ? <OnboardingArt src={art} /> : <SetupBackdrop />}
            <form ref={form} className="onboarding" data-step={signingIn ? "sign-in" : step} aria-labelledby="onboarding-title"
              onSubmit={(e) => { e.preventDefault(); advance(); }}
              onKeyDown={(e) => {
                const t = e.target as HTMLElement;
                // A popover's field (the icon search) is portalled away, but its keys still reach here.
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !e.currentTarget.contains(t) || t.closest("button, a, textarea")) return;
                e.preventDefault();
                advance();
              }}>
              <div key={signingIn ? "sign-in" : step} className="ob-step" data-animate={moved || undefined} data-back={backwards || undefined}>
                <header className="onboarding-hero">
                  {step === "welcome" && <DrawnMark />}
                  <h1 id="onboarding-title" tabIndex={-1} ref={heading}>{signingIn ? `Connect ${agentName}` : page.title}</h1>
                  <p>{signingIn ? `Finish signing in with ${agent === "codex" ? "ChatGPT" : agentName} in your browser.` : detail}</p>
                </header>
                <div className="step-body">
                  {step === "welcome" && <div className="space-anatomy">
                    <span><Glyph name="BubbleChat" />Sessions</span>
                    <span><Glyph name="Folder01" />Files</span>
                    <span><Glyph name="Brain02" />Memory</span>
                  </div>}
                  {step === "import" && <ImportStep work={work} run={importer.run} asked={importer.asked} left={leftOut}
                    onToggle={(source, bring) => setLeftOut((was) => bring ? was.filter((s) => s !== source) : [...was, source])} />}
                  {signingIn && isLead(agent) && <AgentSignIn kind={agent} signIn={signIn} onCancel={stopSetUp} />}
                  {step === "agent" && !signingIn && (
                    <fieldset className="onboarding-step" aria-label="Default agent" aria-busy={!probed || undefined}>
                      {LEAD_AGENTS.map((kind) => <AgentCard key={kind} kind={kind} selected={agent === kind} onPick={() => pick(kind)}
                        working={settingUp === kind} failed={failed?.kind === kind ? failed.step : null} />)}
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
                  {step === "space" && <SpaceFields folder={folder} onFolder={setFolder} profileId={profileId} nameRef={nameRef} name={name} onName={setName} suggested={suggested}
                    space={space} onIcon={setIcon} onColor={setColor} guided={!every} />}
                  {step === "appearance" && <MakeItYours />}
                  {step === "extras" && <OnboardingPhone />}
                </div>
              </div>
              {!signingIn && <footer className="ob-controls">
                {step === "welcome"
                  ? <button type="button" className="ob-btn lg ghost ob-link" onClick={() => { setEvery(true); advance({ all: true }); }}>Choose each step</button>
                  : <button type="button" className="ob-btn lg ghost" disabled={busy} onClick={back}><Glyph name="ArrowLeft01" size={15} />Back</button>}
                <StepDots step={step} path={path} />
                {step === "import" && work.state !== "none" && !underway && <button type="button" className="ob-btn lg ghost" disabled={busy} onClick={() => advance({ bring: false })}>Start fresh</button>}
                <button type="submit" className="ob-btn lg primary" disabled={busy || !!settingUp}>
                  {primary}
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

/** Name, then the folder, which is optional. Get started keeps the icon and colour one fold down, on
 *  their defaults until asked for; Choose each step shows them up front. */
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
    <div className="name-field">
      <label className="field-label" htmlFor="onboarding-space-name">Name</label>
      <div className="identity">
        {looks ? <IconPicker variant="tile" tint={space.color} icon={space.icon} profileId={profileId} onPick={onIcon}
          tile={<SpaceTile space={space} size={44} glyph={22} />} /> : <SpaceTile space={space} size={44} glyph={22} />}
        <input ref={nameRef} id="onboarding-space-name" className="ob-field" value={name} placeholder={suggested}
          maxLength={52} spellCheck={false} autoComplete="off" onChange={(e) => onName(e.target.value)} />
      </div>
    </div>
    <div className="folder-field" {...drop.handlers}>
      <span className="field-label">Project folder, if you have one</span>
      <div className="ob-field"><Glyph name="Folder01" size={18} />
        <span className={folder ? "mono" : undefined}>{drop.dropping ? "Drop to use this folder" : folder ? tildePath(folder) : "Use a new Realm folder"}</span>
        <button type="button" className="ob-btn lg ghost" onClick={choose}>{folder ? "Change…" : "Choose…"}</button>
        {folder && <button type="button" className="ob-btn icon ghost remove-folder" aria-label="Remove folder" onClick={() => onFolder(null)}><Icon name="close" size={14} /></button>}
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
 * One lead agent, as a card: picking it (the radio is the card's head) and one plain line under its name
 * for where it stands. The card is only a choice: what its state needs is Continue's to do, and the line
 * is where that shows, an install's progress included. Nothing on the card is a command, a path or a log.
 */
function AgentCard({ kind, selected, onPick, working, failed }: {
  kind: LeadAgent; selected: boolean; onPick: () => void; working: boolean; failed: "install" | "sign-in" | null;
}) {
  const probe = useApp((s) => s.agentProbe);
  const probedAll = useApp((s) => s.agentsProbed);
  const cli = useApp((s) => s.cliStatus.find((r) => r.kind === kind) ?? null);
  const job = useApp((s) => s.cliJobs[kind]);
  const signIn = useApp((s) => s.agentSignIns[kind]);
  const copy = LEAD_COPY[kind];
  const a = standing(kind, probe, probedAll);

  const offer = (cli?.action === "install" && !!cli.command) || job?.state === "ok";
  let status: string;
  let stopped = false;
  let end: ReactNode = null;
  if (job?.state === "running") {
    const percent = installPercent(job);
    status = percent === null ? `Adding ${copy.name}…` : `Adding ${copy.name}… ${percent}%`;
    end = <Spinner size={14} />;
  } else if (a.state === "unknown") {
    status = "Checking…";
    end = <Spinner size={14} />;
  } else if (a.state === "ready" || signIn?.state === "done") {
    status = "Ready";
    end = <span className="ob-ready"><Glyph name="Tick02" size={16} /></span>;
  } else if (a.state === "logged_out") {
    stopped = failed === "sign-in" || signIn?.state === "failed";
    status = stopped ? "The sign-in didn’t finish. Try again." : "On this Mac, sign in to use it";
  } else if (offer) {
    stopped = failed === "install" || job?.state === "failed";
    status = stopped ? installSentence(job) ?? `${copy.name} could not be added. Check the internet connection and try again.` : "Realm will add it for you";
  } else {
    // Where the install cannot run here (no npm on this Mac) the honest next step is what provides it.
    status = `Realm can’t add ${copy.name} on this ${capabilities().machine} yet.`;
    if (/node|npm/i.test(cli?.refusal ?? "")) {
      end = <button type="button" className="ob-btn lg secondary" onClick={() => window.open("https://nodejs.org/en/download", "_blank")}>Get Node.js</button>;
    }
  }
  if (working && !end) end = <Spinner size={14} />;
  if (stopped && !end) end = <Glyph name="Alert02" size={16} className="failed" />;

  return (
    <div className="agent-card sq-lg" aria-live="polite" aria-busy={a.state === "unknown" || working || job?.state === "running" || undefined}>
      <label className="ob-choice ob-agent-choice">
        <input type="radio" name="default-agent" value={kind} checked={selected} onChange={onPick} />
        <span className="agent-mark"><OnboardingAgentMark kind={kind} size={23} /></span>
        <span className="row-copy"><strong>{copy.name}</strong><small>{status}</small></span>
        <RadioMark on={selected} />
      </label>
      {end && <span className="agent-card-end">{end}</span>}
    </div>
  );
}

function AgentSignIn({ kind, signIn: live, onCancel }: { kind: LeadAgent; signIn: SignInState; onCancel: () => void }) {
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
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); sendCode(); } }} />
            <button type="button" className="btn primary" disabled={code.trim() === ""} onClick={sendCode}>Continue</button>
          </div>
        </>
      )}
      <div className="browser-actions">
        {live.url && (
          <button type="button" className="ob-btn lg secondary" onClick={() => window.open(live.url!, SYSTEM_BROWSER_FRAME)}>Open the page again<Glyph name="ArrowUpRight01" size={15} /></button>
        )}
        <button type="button" className="ob-btn lg ghost" onClick={() => { onCancel(); run(() => cancelAgentSignIn(kind)); }}>Cancel</button>
      </div>
    </>
  );
}
