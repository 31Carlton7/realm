import { AGENT_META, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountSignInSteps, signInLive } from "../../components/AccountSignIn";
import { CommandCopy } from "../../components/CommandCopy";
import { useDissolve } from "../../components/ScrollFades";
import { Spinner } from "../../components/Spinner";
import { withCode } from "../../components/with-code";
import { LEAD_COPY, isLead, type AgentAvailability } from "../../state/agent-availability";
import { useApp, type CliJob } from "../../state/store";

/**
 * What stands where the prompter stands while the session's agent cannot run, on the prompter's own
 * card (the lifted dock) so nothing moves when the prompter comes back.
 *
 * A signed-out Claude or Codex signs in right here, through the same terminal-free sign-in first run
 * and Settings › Accounts use (`agentSignIn.*`): the button opens the vendor's page in the browser,
 * the card follows the CLI through its steps, and once it is done one probe of that agent puts the
 * prompter back. A sign-in that fails offers the old route as well, a terminal and the consent page
 * beside the session (`signin.start`).
 *
 * A missing CLI, and every other agent, keep the command: Install where the server offers one,
 * otherwise "Open in terminal", which types it into the session's terminal without a Return.
 *
 * The fix often happens in another app, so window focus re-checks this agent too, quietly.
 */
export function InstallCard({ kind, availability, placement = "dock", onOpenInTerminal, offer, job, onInstall, onDismissJob, onSignInInTerminal }: {
  kind: AgentKind;
  availability: Extract<AgentAvailability, { command: string | null }>;
  /** `ready` is first run's Ready screen, under its greeting: the sign-in alone, with no card. */
  placement?: "dock" | "ready";
  onOpenInTerminal: (command: string) => void;
  /** The command the server is currently willing to run here, or null when there is none. */
  offer: string | null;
  /** The install this card started, while it runs and after it ends. */
  job: CliJob | null;
  onInstall: () => void;
  onDismissJob: () => void;
  /** The sign-in in a terminal, with the consent page in a pane beside the session. */
  onSignInInTerminal: () => void;
}) {
  const signIn = useApp((s) => s.agentSignIns[kind]);
  const startAgentSignIn = useApp((s) => s.startAgentSignIn);
  const sendAgentSignInCode = useApp((s) => s.sendAgentSignInCode);
  const cancelAgentSignIn = useApp((s) => s.cancelAgentSignIn);
  const probeAgent = useApp((s) => s.probeAgent);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const run = useApp((s) => s.run);
  const [checking, setChecking] = useState(false);
  /** The finished sign-in whose probe has answered: past it, a card still here is signed out again. */
  const [settled, setSettled] = useState<string | null>(null);
  const { title, reason, command, state } = availability;
  const tail = useRef<HTMLPreElement>(null);
  useDissolve(tail);
  useEffect(() => { const el = tail.current; if (el) el.scrollTop = el.scrollHeight; }, [job?.output]);

  const check = useCallback(async () => { await Promise.all([probeAgent(kind), refreshCliStatus(true)]); }, [kind, probeAgent, refreshCliStatus]);
  const checkAgain = () => run(async () => {
    setChecking(true);
    try { await check(); } finally { setChecking(false); }
  });
  const live = signInLive(signIn);
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    const onFocus = () => { if (!liveRef.current) run(check); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [check, run]);
  const done = signIn?.state === "done" && settled !== signIn.id;
  useEffect(() => {
    if (signIn?.state !== "done") return;
    const id = signIn.id;
    run(async () => { try { await check(); } finally { setSettled(id); } });
  }, [signIn?.state, signIn?.id, check, run]);

  const running = job?.state === "running";
  const checkButton = (quiet: boolean) => (
    <button type="button" className={quiet ? "btn-quiet" : "btn"} onClick={checkAgain} disabled={checking || running}>
      {checking && <Spinner size={12} />}
      {checking ? "Checking…" : "Check again"}
    </button>
  );

  if (state === "logged_out" && isLead(kind)) {
    const copy = LEAD_COPY[kind];
    const failed = signIn?.state === "failed" ? signIn : null;
    const start = () => run(() => startAgentSignIn(kind));
    const body = live ? (
      <AccountSignInSteps signIn={signIn} name={copy.account}
        onCode={(c) => run(() => sendAgentSignInCode(kind, c))} onCancel={() => run(() => cancelAgentSignIn(kind))} />
    ) : (
      <>
        {failed ? (
          <p className="install-reason install-failed" title={failed.detail ?? undefined}>
            <Icon name="alert" size={14} />The sign-in didn’t finish.
          </p>
        ) : placement === "dock" && !done && <p className="install-reason">{reason}</p>}
        <div className="install-actions">
          {done ? (
            <button type="button" className="btn-quiet" disabled><Spinner size={12} />Checking…</button>
          ) : failed ? <>
            {placement === "dock" && <button type="button" className="btn-quiet" onClick={onSignInInTerminal}>Use a terminal</button>}
            <button type="button" className="btn primary" onClick={start}>Try again</button>
          </> : <>
            {placement === "dock" && checkButton(true)}
            <button type="button" className="btn primary" onClick={start} disabled={checking}>{copy.signIn}</button>
          </>}
        </div>
      </>
    );
    if (placement === "ready") {
      return <div className="onboarding-signin" role="group" aria-label={title}>{body}</div>;
    }
    const busy = live || done;
    return (
      <div className="composer-dock" data-layout="lifted">
        <div className="install-card" role="group" aria-label={title} data-state={state}>
          <div className="install-head">
            {/* A failed sign-in's status row carries the glyph; two would say it twice. */}
            {!busy && !failed && <Icon name="alert" size={16} className="install-glyph" />}
            <h3>{busy ? `Signing in to ${AGENT_META[kind].label}` : title}</h3>
          </div>
          {body}
        </div>
      </div>
    );
  }

  /* Signing in in a terminal is all a signed-out agent other than the two lead ones has, and only
     where it has a login command: an agent whose route is an API key has none. */
  const terminalSignIn = state === "logged_out" && command !== null;
  const card = (
    <div className="install-card" role="group" aria-label={title} data-state={state}>
      <div className="install-head">
        <Icon name="alert" size={16} className="install-glyph" />
        <h3>{title}</h3>
      </div>
      <p className="install-reason">{withCode(reason)}</p>
      {command && <CommandCopy command={command} />}
      {job && (
        <div className="cli-job" data-state={job.state}>
          <div className="cli-job-head">
            <span className="cli-job-state">
              {running ? "Running…" : job.state === "ok" ? "Finished" : job.error ?? "Failed"}
            </span>
            {!running && <button type="button" className="btn" onClick={onDismissJob}>Dismiss</button>}
          </div>
          <pre className="cli-job-output" ref={tail}>{job.output || "Waiting for output…"}</pre>
        </div>
      )}
      <div className="install-actions">
        {checkButton(false)}
        {command && !offer && (
          <button type="button" className="btn" title="Types the command into this session’s terminal. You press Return."
            onClick={() => onOpenInTerminal(command)}>
            Open in terminal
          </button>
        )}
        {terminalSignIn && (
          <button type="button" className="btn primary" onClick={onSignInInTerminal} disabled={running}
            title="Opens a terminal, runs the command above and opens the sign-in page beside it. You approve it; Realm never presses Authorize for you.">
            Sign in
          </button>
        )}
        {offer && (
          <button type="button" className="btn primary" onClick={onInstall} disabled={running} title="Runs the command above and shows what it says.">
            {running ? "Installing…" : "Install"}
          </button>
        )}
      </div>
    </div>
  );
  return placement === "ready" ? card : <div className="composer-dock" data-layout="lifted">{card}</div>;
}
