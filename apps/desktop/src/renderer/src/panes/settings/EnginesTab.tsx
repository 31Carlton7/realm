import { useDissolve } from "../../components/ScrollFades";
import { withCode } from "../../components/with-code";
import { AGENT_CLI_COMMANDS, AGENT_LOGIN_HINTS, AGENT_META, CLAUDE_MIN_VERSION, CODEX_DOWNLOAD_ROUTE, SELECTABLE_AGENT_KINDS, hasAccounts, parseVersion, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "../../components/Spinner";
import { CommandCopy } from "../../components/CommandCopy";
import { Sheet } from "../../components/Sheet";
import { agentAvailability, isBlocked, probeReasonSentence } from "../../state/agent-availability";
import { useApp, type CliJob } from "../../state/store";
import { EngineAccounts } from "./EngineAccounts";
import { FailoverPanel } from "./FailoverPanel";
import { LayaSection } from "./LayaSection";
import { capabilities } from "../../platform";
import { tildePath } from "../documents/home-model";

/** "2.1.223" → "v2.1.223", but "codex-cli 0.146.0" stays as-is — the v is for bare numbers only
 *  (live-pass finding: "vcodex-cli"). */
export function engineVersionLabel(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version;
}

/**
 * The output pane is scrolled to the tail on every chunk: a package manager's interesting line is
 * almost always its last, and a user watching an install is watching the end of it.
 */
function CliJobPanel({ job, onDismiss }: { job: CliJob; onDismiss: () => void }) {
  const tail = useRef<HTMLPreElement>(null);
  useDissolve(tail);
  useEffect(() => { const el = tail.current; if (el) el.scrollTop = el.scrollHeight; }, [job.output]);
  const state = job.state === "running" ? "Running…" : job.state === "ok" ? "Finished" : job.error ?? "Failed";
  return (
    <div className="cli-job" data-state={job.state} role="group" aria-label={`${job.command}: ${state}`}>
      <div className="cli-job-head">
        <span className="cli-job-state">{state}</span>
        {/* No dismiss while it runs: hiding a package manager's output while it is still writing to
            the machine is the one moment that output matters most. */}
        {job.state !== "running" && (
          <button type="button" className="btn" onClick={onDismiss}>Dismiss</button>
        )}
      </div>
      <pre className="cli-job-output" ref={tail}>{job.output || "Waiting for output…"}</pre>
    </div>
  );
}

/** Engine tiles in a fixed, honest order: every offerable kind, then anything else the server's adapter
 *  registry probes (the dev harness's fake, and any kind withheld from the picker). Derived rather than
 *  restated, so a kind moving into SELECTABLE_AGENT_KINDS can never draw twice. */
const ENGINE_ORDER: AgentKind[] = [...SELECTABLE_AGENT_KINDS];

type EngineState = "unknown" | "unchecked" | "missing" | "logged_out" | "ready";
const STATE_LABEL: Record<EngineState, string> = { unknown: "Checking…", unchecked: "Couldn't check", missing: "Not installed", logged_out: "Signed out", ready: "Ready" };

/** Everything the tile and its sheet say about one engine, worked out once so the two cannot disagree. */
function useEngine(kind: AgentKind) {
  const agentProbe = useApp((s) => s.agentProbe);
  const cli = useApp((s) => s.cliStatus).find((r) => r.kind === kind);
  const job = useApp((s) => s.cliJobs[kind]);
  const p = agentProbe.find((x) => x.kind === kind);
  const a = agentAvailability(kind, agentProbe);
  // "unchecked": the CLI is there but crashed or hung on its probe, and the server is leaving it alone
  // for a while. Saying "Not installed" would send the user to install what they already have.
  const state: EngineState = !p ? "unknown" : p.crashed ? "unchecked" : !p.available ? "missing" : p.loggedIn === false ? "logged_out" : "ready";
  /* The one command a click would run, and its label. The server decided both, so a button can never
     offer something the server would refuse. An update with a known newer version names it; one where
     nothing newer is known is the CLI's own updater, which goes and looks, and says so. */
  const offer = cli && cli.action !== "none" && cli.command
    ? {
        command: cli.command,
        action: cli.action as "install" | "update",
        label: cli.action === "install" ? "Install"
          : cli.updateAvailable && cli.latest ? `Update to ${engineVersionLabel(cli.latest)}`
          : "Run its updater",
      }
    : null;
  const latest = cli?.updateAvailable && cli.latest ? engineVersionLabel(cli.latest) : null;
  const version = p?.available && p.version ? engineVersionLabel(p.version) : null;
  const offered = (SELECTABLE_AGENT_KINDS as readonly AgentKind[]).includes(kind);
  return { p, a, cli, job, state, offer, latest, version, offered, blocked: isBlocked(a) && kind !== "fake" };
}

export function EnginesTab() {
  const agentProbe = useApp((s) => s.agentProbe);
  const probeAgents = useApp((s) => s.probeAgents);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const checkForNewModels = useApp((s) => s.checkForNewModels);
  const modelCheck = useApp((s) => s.modelCheck);
  const run = useApp((s) => s.run);
  /** Which check is in flight, so its own button can say so and neither can be double-fired. */
  const [checking, setChecking] = useState<"updates" | "models" | null>(null);
  const [open, setOpen] = useState<AgentKind | null>(null);
  // Mount rides both server caches — the 30s probe and the six-hour version sweep. Only the buttons
  // force past them, and only the buttons reach the network.
  useEffect(() => { void run(() => probeAgents(false)); void run(() => refreshCliStatus(false)); }, [run, probeAgents, refreshCliStatus]);
  const kinds: AgentKind[] = [...ENGINE_ORDER, ...agentProbe.map((p) => p.kind).filter((k) => !ENGINE_ORDER.includes(k))];
  /* The page's one primary: every update Realm found and can apply, in one press. Each sheet keeps its
     own plain button, so three engines behind are never three accent buttons. */
  const cliStatus = useApp((s) => s.cliStatus);
  const cliJobs = useApp((s) => s.cliJobs);
  const runCliAction = useApp((s) => s.runCliAction);
  const behind = cliStatus.filter((c) => c.action === "update" && c.updateAvailable && c.command && cliJobs[c.kind]?.state !== "running").map((c) => c.kind);
  return (
    <div className="form sp-engines-page">
      <div className="engines-head" data-setting="engine-checks">
        {/* Both are forced, so what renders after a click is what a child process and a registry just
            reported, never the caches the mount rides. The probe goes with the status because the two
            answer different halves of a tile: the status knows versions, only the probe knows sign-in. */}
        <button type="button" className="btn" disabled={checking === "updates"}
          onClick={() => run(async () => {
            setChecking("updates");
            try { await Promise.all([probeAgents(true), refreshCliStatus(true)]); }
            finally { setChecking(null); }
          })}>
          {checking === "updates" && <Spinner size={12} />}
          {checking === "updates" ? "Checking…" : "Check for updates"}
        </button>
        {/* Re-asks each provider for the catalog it reports live, and refetches the public price rows. */}
        <button type="button" className="btn" disabled={checking === "models"}
          onClick={() => run(async () => {
            setChecking("models");
            try { await checkForNewModels(); } finally { setChecking(null); }
          })}>
          {checking === "models" && <Spinner size={12} />}
          {checking === "models" ? "Checking…" : "Check for new models"}
        </button>
        {behind.length > 0 && (
          <button type="button" className="btn primary engines-update-all"
            onClick={() => run(async () => { for (const k of behind) await runCliAction(k, "update"); })}>
            {behind.length === 1 ? `Update ${AGENT_META[behind[0]!].label}` : `Update all (${behind.length})`}
          </button>
        )}
      </div>
      {modelCheck && (
        <p className="settings-hint" role="status">
          {modelCheck.added.length === 0
            ? "No new models — every provider is reporting the same catalog as before."
            : `New models: ${modelCheck.added.map((m) => `${AGENT_META[m.kind].label} ${m.label}`).join(", ")}.`}
        </p>
      )}
      {agentProbe.length === 0
        ? <p className="env-empty">Checking the installed CLIs…</p>
        : <ul className="sp-engines" aria-label="Engines">{kinds.map((k) => <EngineTile key={k} kind={k} onOpen={() => setOpen(k)} />)}</ul>}
      {open && <EngineSheet kind={open} onClose={() => setOpen(null)} />}
      {/* Directly under the tiles, because it is a statement ABOUT them: which of these may take over
          when the one a session is on cannot finish. */}
      <div className="sp-sec" data-setting="failover"><span className="t" role="heading" aria-level={2}>Failover</span></div>
      <FailoverPanel />
      {/* A model Realm runs itself, beside the ones it runs agents on, and never handed a turn. */}
      {capabilities().laya && <>
        <div className="sp-sec" data-setting="laya"><span className="t" role="heading" aria-level={2}>Laya</span><span className="n">Local decisions</span></div>
        <LayaSection />
      </>}
    </div>
  );
}

/**
 * One engine, as a tile: its mark, its state as a dot and a word, its version and, when there is a
 * newer one, a badge. Everything else (accounts, the probe's reasons, the commands) is one click away
 * in its sheet, so twelve engines read as a grid rather than as twelve cards of prose.
 */
function EngineTile({ kind, onOpen }: { kind: AgentKind; onOpen: () => void }) {
  const meta = AGENT_META[kind];
  const { state, version, latest, job, offered } = useEngine(kind);
  return (
    <li className="sp-engine" aria-label={`${meta.label}: ${STATE_LABEL[state]}`} data-state={state}
      data-setting={offered ? `engine:${kind}` : undefined}>
      <button type="button" className="sp-engine-open" aria-haspopup="dialog" onClick={onOpen}>
        <span className="top">
          {/* off-ladder: the engine's logo is sized by its tile, a size above the ladder's 20. */}
          <Icon name={meta.icon} size={28} colored />
          {job?.state === "running"
            ? <Spinner size={12} />
            : latest && <span className="sp-badge" title={`${latest} is available`}>Update</span>}
        </span>
        <span className="nm">{meta.label}</span>
        <span className="st">
          <span className="sp-dot" data-state={state} aria-hidden="true" />
          <span>{STATE_LABEL[state]}</span>
          {version && <span className="v">{version}</span>}
        </span>
      </button>
    </li>
  );
}

function EngineSheet({ kind, onClose }: { kind: AgentKind; onClose: () => void }) {
  const meta = AGENT_META[kind];
  const runCliAction = useApp((s) => s.runCliAction);
  const dismissCliJob = useApp((s) => s.dismissCliJob);
  const probeAgents = useApp((s) => s.probeAgents);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const run = useApp((s) => s.run);
  const { p, a, cli, job, state, offer, latest, version, offered, blocked } = useEngine(kind);
  const [checking, setChecking] = useState(false);
  const { install, login } = AGENT_CLI_COMMANDS[kind];
  const skipped = cli?.skipped;
  const shownVersion = skipped && p?.version ? `${engineVersionLabel(parseVersion(p.version) ?? p.version)} (Realm's own copy)` : version;
  const facts = [shownVersion, p?.loggedIn === true ? "Signed in" : null, !offered && kind !== "fake" ? "Not offered for new sessions" : null].filter((f): f is string => f !== null);
  // Claude and Codex sign in under Accounts, above, so their login command comes second and only
  // where a shell can run it: the copy of Claude that comes with Realm is on no PATH, and `claude
  // auth login` there is "command not found". Every other engine signs in outside Realm, so its
  // repair is the command to copy and a fresh check.
  const signsInHere = hasAccounts(kind) && !!p?.available;
  const loginCommand = a.state === "logged_out" && login && !cli?.bundled ? login : null;
  const repairCommand = loginCommand ?? (!offer && a.state === "missing" && install ? install : null);
  const reason = p && !p.available && p.reason ? probeReasonSentence(p.reason) : null;
  return (
    <Sheet title={meta.label} onClose={onClose} width={480}>
      <div className="sp-engine-sheet">
        <div className="sp-engine-sum">
          {/* off-ladder: the engine's logo is the subject of its sheet's summary, not a row glyph. */}
          <Icon name={meta.icon} size={32} colored />
          <span className="txt">
            <span className="st"><span className="sp-dot" data-state={state} aria-hidden="true" />{STATE_LABEL[state]}</span>
            {facts.length > 0 && <span className="facts">{facts.join(" · ")}</span>}
          </span>
        </div>

        {(offer || latest || job) && <>
          <div className="sp-sub">{offer?.action === "install" ? "Install" : "Update"}</div>
          <div className="sp-card sp-pad sp-engine-card">
            <div className="sp-engine-line">
              <span className="txt">{offer?.action === "install" ? "Not installed" : latest ? `${latest} is available` : "No newer version known"}</span>
              {offer && (
                <button type="button" className="btn" disabled={job?.state === "running"}
                  onClick={() => run(() => runCliAction(kind, offer.action))}>
                  {job?.state === "running" && <Spinner size={12} />}
                  {job?.state === "running" ? "Working…" : offer.label}
                </button>
              )}
            </div>
            {/* Realm fetches this one itself: there is no command to copy. */}
            {offer && (offer.command === CODEX_DOWNLOAD_ROUTE.display
              ? <p className="settings-hint">{`Realm downloads it from ${CODEX_DOWNLOAD_ROUTE.host}.`}</p>
              : <CommandCopy command={offer.command} />)}
            {/* An update Realm found but will not apply says why, with the copy it is talking about:
                "which one?" is the next question for anyone with two of something on their PATH. */}
            {cli?.refusal && <p className="settings-hint">{cli.refusal}{cli.binPath ? ` (${cli.binPath})` : ""}</p>}
            {job && <CliJobPanel job={job} onDismiss={() => dismissCliJob(kind)} />}
          </div>
        </>}

        {/* The logins it can run on, where its CLI keeps one per folder and is here to sign one in. */}
        {hasAccounts(kind) && p?.available && <>
          <div className="sp-sub">Accounts</div>
          <div className="sp-card group"><EngineAccounts kind={kind} /></div>
        </>}

        <div className="sp-sub">Health</div>
        <div className="sp-card sp-pad sp-engine-card">
          <div className="sp-engine-line">
            <span className="txt">{reason ?? (state === "ready" ? "The CLI answered its last check." : STATE_LABEL[state])}</span>
            <button type="button" className="btn" disabled={checking}
              onClick={() => run(async () => {
                setChecking(true);
                try { await Promise.all([probeAgents(true), refreshCliStatus(true)]); } finally { setChecking(false); }
              })}>
              {checking && <Spinner size={12} />}
              {checking ? "Checking…" : "Check again"}
            </button>
          </div>
          {skipped && <>
            <p className="settings-hint">{withCode(`Update \`${tildePath(skipped.binPath)}\` from ${skipped.version} to ${CLAUDE_MIN_VERSION} or newer, then Check again.`)}</p>
            {skipped.command && <CommandCopy command={skipped.command} />}
          </>}
        </div>

        {(repairCommand || (blocked && !(signsInHere && a.state === "logged_out"))) && <>
          <div className="sp-sub">Repair</div>
          <div className="sp-card sp-pad sp-engine-card">
            {signsInHere && loginCommand && <p className="settings-hint">Sign in under Accounts, or run this in a terminal.</p>}
            {repairCommand && <CommandCopy command={repairCommand} />}
            {/* The login hint on any other blocked engine: Gemini has no login command (an API key,
                Vertex credentials or a gateway), so this sentence is the whole of what it can be told. */}
            {blocked && !signsInHere && <p className="settings-hint">{withCode(AGENT_LOGIN_HINTS[kind])}</p>}
          </div>
        </>}
      </div>
    </Sheet>
  );
}
