import { AGENT_CLI_COMMANDS, SYSTEM_BROWSER_FRAME, AGENT_META, SELECTABLE_AGENT_KINDS, pickSpaceColor, type AgentKind, type AgentSignIn as SignInState } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FALLBACK_AGENT, folderName, useApp } from "../state/store";
import { agentAvailability, type AgentAvailability } from "../state/agent-availability";
import { capabilities } from "../platform";
import { signInLive } from "./AccountSignIn";
import { Spinner } from "./Spinner";
import { useDissolve } from "./ScrollFades";
import { SpaceIcon } from "./SpaceIcon";
import { OnboardingArt } from "./OnboardingArt";
import { OnboardingExtras } from "./OnboardingExtras";
import type { ThemePref } from "../theme/useTheme";
import welcomeArt from "../assets/onboarding/welcome.jpg";
import agentArt from "../assets/onboarding/agent.jpg";
import spaceArt from "../assets/onboarding/space.jpg";
import extrasArt from "../assets/onboarding/extras.jpg";
import readyArt from "../assets/onboarding/ready.jpg";
import { DEFAULT_SPACE_ICON, SpaceFolderField, SpaceIdentityField } from "./space-fields";
import markUrl from "../assets/realm-mark.svg";

/** The name a space takes when the user types none: the folder's, else a plain word. */
export const DEFAULT_SPACE_NAME = "Home";
/** The colour the space wears until the user says otherwise. It and the icon (`DEFAULT_SPACE_ICON`)
 *  used to be written into `createSpace` at the call site, which meant the first screen decided a
 *  space's identity and never showed it. */
export const DEFAULT_SPACE_COLOR = pickSpaceColor(0);

/**
 * The two agents first run leads with, as cards: the ones Realm carries end to end — memory into
 * every session, permission modes, a sign-in it can run and see finish. Everything else is one line
 * under them, and stays one click from being the pick.
 */
export const LEAD_AGENTS = ["claude", "codex"] as const satisfies readonly AgentKind[];
type LeadAgent = (typeof LEAD_AGENTS)[number];
const LEAD_COPY: Record<LeadAgent, { name: string; by: string; signIn: string }> = {
  claude: { name: "Claude", by: "Claude Code, by Anthropic", signIn: "Sign in with Claude" },
  codex: { name: "Codex", by: "ChatGPT's coding agent, by OpenAI", signIn: "Sign in with ChatGPT" },
};
const isLead = (k: AgentKind): k is LeadAgent => (LEAD_AGENTS as readonly AgentKind[]).includes(k);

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
  { label: "Welcome", icon: "home", title: "Welcome to Realm", detail: "Run coding agents in spaces that keep your projects together." },
  { label: "Agent", icon: "terminal", title: "Choose your agent", detail: "Use an account you already have." },
  { label: "Space", icon: "folder", title: "Set up your space", detail: "A space keeps a project’s sessions, files and memory together." },
  { label: "Appearance", icon: "sun", title: "Make Realm feel at home", detail: "Choose how Realm looks on this Mac." },
  { label: "Extras", icon: "simulator", title: "Bring more with you", detail: "Both are available later in Settings." },
  { label: "Ready", icon: "check", title: "Your space is ready", detail: "" },
] as const;

const STEP_ART = [welcomeArt, agentArt, spaceArt, extrasArt, extrasArt];
const THEME_CHOICES = { system: "System", light: "Light", dark: "Dark" } as const;

export function OnboardingProgress({ step = SETUP_STEPS.length - 1 }: { step?: number }) {
  return (
    <>
      <p className="onboarding-sidebar-label">Setup</p>
      <ol className="onboarding-progress" aria-label="Setup progress">
        {SETUP_STEPS.map(({ label, icon }, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} data-complete={i < step || undefined}>
            <Icon name={i < step ? "check" : icon} size={14} /><span>{label}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

export function Onboarding() {
  const agentProbe = useApp((s) => s.agentProbe);
  const agentsProbed = useApp((s) => s.agentsProbed);
  const lastAgentKind = useApp((s) => s.lastAgentKind);
  const probeAgents = useApp((s) => s.probeAgents);
  const probeAgent = useApp((s) => s.probeAgent);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const setDefaultAgent = useApp((s) => s.setDefaultAgent);
  const completeOnboarding = useApp((s) => s.completeOnboarding);
  const run = useApp((s) => s.run);
  const theme = useApp((s) => s.themePref);
  const setTheme = useApp((s) => s.setThemePref);
  const profileId = useApp((s) => s.activeProfileId ?? s.profiles[0]?.id ?? "");
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<AgentKind | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [icon, setIcon] = useState(DEFAULT_SPACE_ICON);
  const [color, setColor] = useState<string>(DEFAULT_SPACE_COLOR);
  const [showOthers, setShowOthers] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(sidebar);
  useDissolve(scroller);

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
  }, [probeAgents, probeAgent, refreshCliStatus, run]);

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
    if (step === 2) nameRef.current?.focus();
    else heading.current?.focus();
  }, [step, signingIn]);

  const suggested = folder ? folderName(folder) : DEFAULT_SPACE_NAME;
  const spaceName = name.trim() || suggested;
  const agentName = isLead(agent) ? LEAD_COPY[agent].name : AGENT_META[agent].label;
  const page = SETUP_STEPS[step]!;
  const advance = () => {
    if (busy || signingIn) return;
    if (step === 1) setPicked(agent);
    if (step < 4) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    run(async () => {
      try {
        await completeOnboarding({ name: spaceName, agentKind: agent, folder, icon, color });
      } finally { setBusy(false); }
    });
  };

  return (
    <div className="onboarding-shell">
      <div className="onboarding-chrome">Set up Realm</div>
      <div className="onboarding-rail" aria-hidden="true">
        <Icon name="home" size={18} />
        {step >= 3 && <span className="onboarding-space-tile" style={{ background: color }}><SpaceIcon icon={icon} /></span>}
      </div>
      <aside ref={sidebar} className="onboarding-sidebar" aria-label="Setup">
        <div className="onboarding-sidebar-title">
          {step >= 3 ? <>
            <span className="onboarding-space-tile" style={{ background: color }}><SpaceIcon icon={icon} /></span><strong>{spaceName}</strong>
          </> : <><img src={markUrl} width={17} height={20} alt="" /><strong>Realm</strong></>}
        </div>
        {step >= 3 && <div>
          <p className="onboarding-sidebar-label">Sessions</p>
          <div className="onboarding-sidebar-row"><Icon name="session" size={14} />No sessions yet</div>
        </div>}
        {step >= 2 && <div className="onboarding-sidebar-agent">
          <p className="onboarding-sidebar-label">Default agent</p>
          <span><Icon name={AGENT_META[agent].icon} size={16} colored />{agentName}</span>
        </div>}
        <OnboardingProgress step={step} />
        {step >= 3 && <div className="onboarding-sidebar-row onboarding-sidebar-folder" title={folder ?? undefined}>
          <Icon name="folder" size={14} /><span>{folder ?? "Realm folder"}</span>
        </div>}
      </aside>
      <div className="onboarding-stage">
        <OnboardingArt src={STEP_ART[step]!} />
        <div ref={scroller} className="onboarding-scroll">
          <form className="onboarding" data-step={page.label.toLowerCase()} aria-labelledby="onboarding-title"
            onSubmit={(e) => { e.preventDefault(); advance(); }}>
            <header key={signingIn ? "sign-in" : step} className="onboarding-hero">
              {step === 0 && <img className="onboarding-mark" src={markUrl} alt="" width={32} height={38} draggable={false} />}
              <h1 id="onboarding-title" tabIndex={-1} ref={heading}>{signingIn ? `Connect ${agentName}` : page.title}</h1>
              <p className="onboarding-lead">{signingIn ? `Finish signing in with ${agent === "codex" ? "ChatGPT" : agentName} in your browser.` : page.detail}</p>
            </header>
            {step === 0 && <div className="onboarding-anatomy">
              <span><Icon name="session" size={14} />Sessions</span>
              <span><Icon name="folder" size={14} />Files</span>
              <span><Icon name="context" size={14} />Memory</span>
            </div>}
            {signingIn && isLead(agent) && <AgentSignIn kind={agent} signIn={signIn} />}
            {step === 1 && !signingIn && (
              <fieldset className="onboarding-step" aria-label="Choose your agent" aria-busy={!probed || undefined}>
                <div className="agent-cards">
                  {LEAD_AGENTS.map((kind) => <AgentCard key={kind} kind={kind} selected={agent === kind} onPick={() => pick(kind)} />)}
                </div>
                <button type="button" className="onboarding-more" aria-expanded={othersOpen}
                  onClick={() => setShowOthers(!othersOpen)}>
                  <Icon name="chevronDown" size={12} />{othersOpen ? "Fewer agents" : `${others.length} more agents`}
                </button>
                {(othersOpen || !isLead(agent)) && (
                  <div className="onboarding-others">
                    {others.filter((kind) => othersOpen || kind === agent).map((kind) => (
                      <label key={kind} className="onboarding-other" data-selected={agent === kind || undefined}>
                        <input type="radio" name="default-agent" value={kind} checked={agent === kind} onChange={() => pick(kind)} />
                        <Icon name={AGENT_META[kind].icon} size={16} colored />
                        <span className="onboarding-other-name">{AGENT_META[kind].label}</span>
                        <span className="onboarding-other-state">{shortState(availability(kind), agentProbe.find((p) => p.kind === kind)?.loggedIn)}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            )}
            {step === 2 && <div className="onboarding-space-fields">
              <SpaceFolderField folder={folder} onFolder={setFolder} profileId={profileId} name={spaceName} />
              <SpaceIdentityField nameRef={nameRef} name={name} onName={setName} placeholder={suggested}
                icon={icon} onIcon={setIcon} color={color} onColor={setColor} profileId={profileId} />
            </div>}
            {step === 3 && <>
              <fieldset className="onboarding-theme-choices" aria-label="Appearance">
                {(Object.keys(THEME_CHOICES) as ThemePref[]).map((pref) => (
                  <label key={pref} className="onboarding-theme-choice">
                    <span className="onboarding-theme-preview" data-face={pref} aria-hidden="true"><i /><i /><i /></span>
                    <span>{THEME_CHOICES[pref]}<input type="radio" name="appearance" checked={theme === pref}
                      onChange={() => run(() => setTheme(pref))} /></span>
                  </label>
                ))}
              </fieldset>
              <p className="onboarding-note">Wallpapers are in Settings › Appearance.</p>
            </>}
            <OnboardingExtras visible={step === 4} profileId={profileId} />
            {!signingIn && <footer className="onboarding-foot">
              {step > 0 && <button type="button" className="btn-quiet" disabled={busy} onClick={() => setStep(step - 1)}>
                <Icon name="chevronLeft" size={14} />Back
              </button>}
              <div className="onboarding-next">
                {(step === 1 || step >= 3) && <button type="button" className="btn-quiet" disabled={busy} onClick={advance}>Skip</button>}
                <button type="submit" className="btn primary" disabled={busy}>
                  {busy ? "Opening space…" : step === 0 ? "Get started" : "Continue"}
                </button>
              </div>
            </footer>}
          </form>
        </div>
      </div>
    </div>
  );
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
  const runCliAction = useApp((s) => s.runCliAction);
  const startAgentSignIn = useApp((s) => s.startAgentSignIn);
  const run = useApp((s) => s.run);
  const copy = LEAD_COPY[kind];
  const a = standing(kind, probe, probedAll);
  const loggedIn = probe.find((p) => p.kind === kind)?.loggedIn ?? null;
  const signInNow = () => { onPick(); run(() => startAgentSignIn(kind)); };

  let foot: ReactNode;
  if (job?.state === "running") {
    const tail = job.output.trimEnd().split("\n").at(-1) ?? "";
    foot = (
      <div className="agent-card-signin">
        <span className="agent-card-status" data-busy><Spinner size={12} />Installing {copy.name}…</span>
        {tail && <span className="agent-card-tail" title={job.command}>{tail}</span>}
      </div>
    );
  } else if (a.state === "unknown") {
    foot = <span className="agent-card-status" data-busy><Spinner size={12} />Checking…</span>;
  } else if (a.state === "ready" || signIn?.state === "done") {
    foot = (
      <span className="agent-card-status" data-tone="ready">
        <Icon name="checkCircle" size={14} />{loggedIn || signIn?.state === "done" ? "Signed in" : "Ready"}
      </span>
    );
  } else if (a.state === "logged_out") {
    foot = (
      <div className="agent-card-signin">
        {signIn?.state === "failed" && <span className="agent-card-note" data-tone="danger" title={signIn.detail ?? undefined}>The sign-in didn't finish. Try again.</span>}
        <button type="button" className="btn agent-card-action" onClick={signInNow}>
          <Icon name={AGENT_META[kind].icon} size={14} colored />{copy.signIn}
        </button>
      </div>
    );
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
    <div className="agent-card" data-selected={selected || undefined}>
      <label className="agent-card-pick">
        <input type="radio" name="default-agent" value={kind} checked={selected} onChange={onPick} />
        <span className="agent-card-mark"><Icon name={AGENT_META[kind].icon} size={20} colored /></span>
        <span className="agent-card-text">
          <span className="agent-card-name">{copy.name}</span>
          <span className="agent-card-by">{copy.by}</span>
        </span>
      </label>
      <div className="agent-card-foot" aria-live="polite">{foot}</div>
    </div>
  );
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
      <div className="agent-card-signin">
        {/* Claude asks for a code in the same breath as it prints the page — but the browser tab it
            opened itself finishes on its own, and only the page reached by "Open the page again"
            shows a code. So the browser leads, and the field is there for whoever needs it. */}
        <span className="agent-card-status" data-busy>
          <Spinner size={12} />
          {live.state === "starting" ? "Opening the sign-in page…" : "Waiting for browser"}
        </span>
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
        <span className="agent-card-actions">
          {live.url && (
            <button type="button" className="btn-quiet" onClick={() => window.open(live.url!, SYSTEM_BROWSER_FRAME)}>Open the page again</button>
          )}
          <button type="button" className="btn-quiet" onClick={() => run(() => cancelAgentSignIn(kind))}>Cancel</button>
        </span>
      </div>
  );
}
