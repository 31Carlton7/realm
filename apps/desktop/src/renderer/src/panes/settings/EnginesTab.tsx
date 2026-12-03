import { useDissolve } from "../../components/ScrollFades";
import { withCode } from "../../components/with-code";
import { AGENT_CLI_COMMANDS, AGENT_LOGIN_HINTS, AGENT_META, SELECTABLE_AGENT_KINDS, hasAccounts, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "../../components/Spinner";
import { CommandCopy } from "../../components/CommandCopy";
import { agentAvailability, isBlocked, probeReasonSentence } from "../../state/agent-availability";
import { useApp, type CliJob } from "../../state/store";
import { EngineAccounts } from "./EngineAccounts";
import { FailoverPanel } from "./FailoverPanel";
import { LayaSection } from "./LayaSection";
import { capabilities } from "../../platform";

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

/** Engine rows in a fixed, honest order: every offerable kind, then anything else the server's adapter
 *  registry probes (the dev harness's fake, and any kind withheld from the picker).
 *
 *  Gemini used to be appended by hand here because it was registered but not offered. Plan 18 put it
 *  back in SELECTABLE_AGENT_KINDS — so the hand-append became a DUPLICATE row, which is exactly why
 *  this list is derived rather than restated. Anything withheld still shows up, through the probe tail
 *  below; nothing needs naming twice. */
const ENGINE_ORDER: AgentKind[] = [...SELECTABLE_AGENT_KINDS];

export function EnginesTab() {
  const agentProbe = useApp((s) => s.agentProbe);
  const probeAgents = useApp((s) => s.probeAgents);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const checkForNewModels = useApp((s) => s.checkForNewModels);
  const modelCheck = useApp((s) => s.modelCheck);
  const run = useApp((s) => s.run);
  /** Which check is in flight, so its own button can say so and neither can be double-fired. */
  const [checking, setChecking] = useState<"updates" | "models" | null>(null);
  // Mount rides both server caches — the 30s probe and the six-hour version sweep. Only the buttons
  // force past them, and only the buttons reach the network.
  useEffect(() => { void run(() => probeAgents(false)); void run(() => refreshCliStatus(false)); }, [run, probeAgents, refreshCliStatus]);
  const kinds: AgentKind[] = [...ENGINE_ORDER, ...agentProbe.map((p) => p.kind).filter((k) => !ENGINE_ORDER.includes(k))];
  /* The page's one primary: every update Realm found and can apply, in one press. Each card keeps its
     own plain button, so three cards behind were three accent buttons in one viewport. */
  const cliStatus = useApp((s) => s.cliStatus);
  const cliJobs = useApp((s) => s.cliJobs);
  const runCliAction = useApp((s) => s.runCliAction);
  const behind = cliStatus.filter((c) => c.action === "update" && c.updateAvailable && c.command && cliJobs[c.kind]?.state !== "running").map((c) => c.kind);
  return (
    <div className="form">
      {/* No lede. "The agent CLIs Realm can run" is what the tab is called and what the cards below
          plainly are; a sentence restating a page's own name is the chrome this pass removed
          everywhere else. */}
      <div className="engines-head" data-setting="engine-checks">
        {/* The named mutant: a cached answer shown as fresh. Both are forced, so what renders after
            a click is what a child process and a registry just reported — never the caches the mount
            ride uses. The probe is forced alongside the status because the two answer different
            halves of a row: the status knows versions, only the probe knows sign-in. */}
        <button type="button" className="btn" disabled={checking === "updates"}
          onClick={() => run(async () => {
            setChecking("updates");
            try { await Promise.all([probeAgents(true), refreshCliStatus(true)]); }
            finally { setChecking(null); }
          })}>
          {/* The button says what it is doing while it does it. Both calls shell out to child
              processes and a registry, which on a cold machine is seconds — long enough that a
              button which only ever looked idle read as one that had not registered the click. */}
          {checking === "updates" && <Spinner size={12} />}
          {checking === "updates" ? "Checking…" : "Check for updates"}
        </button>
        {/* Nothing here is a new list Realm made up: it re-asks each provider for the catalog it
            reports live, and refetches the public price rows. */}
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
        : <ul className="engines-list">{kinds.map((k) => <EngineCard key={k} kind={k} />)}</ul>}
      {/* Directly under the engine list, because it is a statement ABOUT that list: which of these
          may take over when the one a session is on cannot finish. */}
      <h3 className="settings-head" data-setting="failover">Failover</h3>
      <FailoverPanel />
      {/* A model Realm runs itself, beside the ones it runs agents on: installed, started and watched
          from here, and — unlike every engine above — never handed a turn. */}
      {capabilities().laya && <>
        <h3 className="settings-head" data-setting="laya">Laya (local decisions)</h3>
        <LayaSection />
      </>}
    </div>
  );
}

/**
 * One engine, as a card.
 *
 * It was a flat row that flattened four different questions into one run-on sentence — "Installed ·
 * 0.146.0 · signed in · v0.153.4 available" — and then, for anything not ready, stacked a command
 * block and up to three explanatory paragraphs underneath it. With twelve engines and most of them
 * not installed, that is the wall of text this page was.
 *
 * Two changes carry the redesign. The facts are separate words on a line under the name — the state
 * as a dot and its word, the version, the sign-in — so "is it there", "which version" and "am I
 * signed in" are things you can find rather than one sentence you have to parse, without a pill for
 * each. And the prose — install commands, login hints, probe reasons — folds behind a disclosure,
 * opened by default only when the engine needs something from you.
 */
function EngineCard({ kind }: { kind: AgentKind }) {
  const agentProbe = useApp((s) => s.agentProbe);
  const cli = useApp((s) => s.cliStatus).find((r) => r.kind === kind);
  const job = useApp((s) => s.cliJobs[kind]);
  const runCliAction = useApp((s) => s.runCliAction);
  const dismissCliJob = useApp((s) => s.dismissCliJob);
  const run = useApp((s) => s.run);
  const p = agentProbe.find((x) => x.kind === kind);
  const meta = AGENT_META[kind];
  const a = agentAvailability(kind, agentProbe);
  const { install, login } = AGENT_CLI_COMMANDS[kind];
  // The one command a click would run, and the label for the click. The server decided both; the
  // card only renders them, so a button can never offer something the server would refuse.
  /* Three offers, not two. An update with a known newer version NAMES it. An update where nothing
     newer is known is the CLI's own updater — five of them ship one, and it resolves latest against
     the vendor's channel rather than the npm registry Realm watches, which is the only channel
     cursor-agent has at all. That one says what it really does: it runs the updater, which goes and
     looks. Calling it "Update" would promise an update nobody has found, and "Check for updates" is
     the page's own button, which only asks. */
  const offer = cli && cli.action !== "none" && cli.command
    ? {
        command: cli.command,
        action: cli.action,
        label: cli.action === "install" ? "Install"
          : cli.updateAvailable && cli.latest ? `Update to ${engineVersionLabel(cli.latest)}`
          : "Run its updater",
      }
    : null;
  const offered = (SELECTABLE_AGENT_KINDS as readonly AgentKind[]).includes(kind);
  const blocked = isBlocked(a) && kind !== "fake";
  // "unchecked": the CLI is there but crashed or hung on its probe, and the server is leaving it alone
  // for a while. Saying "Not installed" would send the user to install what they already have.
  const state = !p ? "unknown" : p.crashed ? "unchecked" : !p.available ? "missing" : p.loggedIn === false ? "logged_out" : "ready";
  const STATE_LABEL = { unknown: "Checking…", unchecked: "Couldn't check", missing: "Not installed", logged_out: "Signed out", ready: "Ready" };

  /* The facts after the state. Each is a separate answer, and only the ones there is an answer FOR
     are drawn — an engine that is not installed has no version, and a probe that could not tell
     whether you are signed in (Claude's keychain, every ACP agent) says nothing rather than guessing. */
  const facts: string[] = [];
  if (p?.available && p.version) facts.push(engineVersionLabel(p.version));
  if (p?.loggedIn === true) facts.push("Signed in");
  if (!offered && kind !== "fake") facts.push("Not offered for new sessions");
  /* An update Realm can APPLY gets the button in the head. One it cannot — a Homebrew or a
     hand-built install, where running npm would leave a second copy on the PATH — gets a button too,
     because "there is a newer version" with no affordance beside it reads as a dead end. That one
     opens the card's own details, which hold the command and the reason. */
  const update = cli?.updateAvailable && cli.latest ? engineVersionLabel(cli.latest) : null;

  // Everything wordy. Open by default only when the engine needs something FROM YOU — a job in
  // flight, or a block to clear. Deliberately not a refusal: "there is a newer version and Realm
  // will not install it for you" is worth knowing and not worth two sentences of your attention
  // unprompted, and the chip above already says a newer version exists.
  const [openDetails, setOpenDetails] = useState(false);
  const details = [
    offer ? "offer" : null,
    !offer && a.state === "missing" && install ? "install" : null,
    a.state === "logged_out" && login ? "login" : null,
    cli?.refusal ? "refusal" : null,
    blocked ? "hint" : null,
    p && !p.available && p.reason ? "reason" : null,
  ].filter(Boolean);
  const wantsYou = Boolean(job) || blocked;

  return (
    <li className="engine-card" aria-label={`${meta.label}: ${STATE_LABEL[state]}`} data-state={state}
      data-setting={offered ? `engine:${kind}` : undefined}>
      <div className="engine-head">
        <span className="engine-mark"><Icon name={meta.icon} size={20} colored /></span>
        <span className="engine-title">
          <span className="engine-name">{meta.label}</span>
          <span className="engine-facts">
            <span className="engine-state" data-state={state}>{STATE_LABEL[state]}</span>
            {facts.map((f) => <span key={f} className="engine-fact">{f}</span>)}
          </span>
        </span>
        {offer ? (
          <button type="button" className="btn engine-run" disabled={job?.state === "running"}
            onClick={() => run(() => runCliAction(kind, offer.action as "install" | "update"))}>
            {job?.state === "running" && <Spinner size={12} />}
            {job?.state === "running" ? "Working…" : offer.label}
          </button>
        ) : update ? (
          <button type="button" className="btn engine-run" onClick={() => setOpenDetails(true)}>
            Update to {update}
          </button>
        ) : null}
      </div>
      {/* The logins it can run on, where its CLI keeps one per folder and is here to sign one in. */}
      {hasAccounts(kind) && p?.available && <EngineAccounts kind={kind} />}
      {details.length > 0 && (
        <details className="engine-details" open={wantsYou || openDetails || undefined}
          onToggle={(e) => setOpenDetails((e.currentTarget as HTMLDetailsElement).open)}>
          <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />{blocked ? "What to do" : "Details"}</summary>
          <div className="engine-details-body">
            {offer && <CommandCopy command={offer.command} />}
            {!offer && a.state === "missing" && install && <CommandCopy command={install} />}
            {/* Signing in is never Realm's to run — it is a browser flow or an API key, and a command
                that would sit waiting on a prompt Realm has closed. */}
            {a.state === "logged_out" && login && <CommandCopy command={login} />}
            {/* An update Realm found but will not apply says why, with the copy it is talking about —
                "which one?" is the next question for anyone with two of something on their PATH. */}
            {cli?.refusal && <p className="settings-hint">{cli.refusal}{cli.binPath ? ` (${cli.binPath})` : ""}</p>}
            {/* The login hint on ANY blocked card, not just un-offered ones. It used to hang off
                `!offered`, which held only while every kind with something awkward to explain was
                also withheld. Gemini broke that when it was offered again: `login` is null for it
                (it needs an API key, Vertex credentials, or a gateway), so the card would have gone
                from a full explanation to nothing but "Not installed". */}
            {blocked && <p className="settings-hint">{withCode(AGENT_LOGIN_HINTS[kind])}</p>}
            {p && !p.available && p.reason && <p className="settings-hint">{probeReasonSentence(p.reason)}</p>}
          </div>
        </details>
      )}
      {job && <CliJobPanel job={job} onDismiss={() => dismissCliJob(kind)} />}
    </li>
  );
}
