import type { StoreApi } from "zustand";
import { AGENT_META } from "@realm/contracts";
import type { AppState, CliJob } from "../state/store";
import { agentAvailability, type LeadAgent } from "../state/agent-availability";

/**
 * What first run's Continue does for a lead agent that is not ready: add it if it is missing, then sign
 * it in if it is signed out. Each step starts only once the one before it has finished well, and one
 * that already finished is not run again, so a second press after a failure picks up where it stopped.
 *
 * `signal` is the person leaving (Back, Cancel, another card, the step going away). The wait stops there;
 * an install under way carries on in the server and the card finds it done on return.
 *
 * `failed` names the step that failed; its sentence is the card's to say.
 */
export type SetupEnd =
  | { end: "ready" }
  | { end: "failed"; step: "install" | "sign-in" }
  | { end: "stopped" };

/** Whether a finished install's error is a sentence Realm wrote for a person. OpenAI's own package is
 *  fetched by Realm and its job says what went wrong in words; a package manager's job ends on whatever
 *  that tool printed, which setup never shows. The two are told apart by the command: a download's is a
 *  sentence ("Download Codex from openai.com"), a package manager's is a command line. */
export function installSentence(job: CliJob | undefined): string | null {
  if (job?.state !== "failed" || !job.error || !/^[A-Z]/.test(job.command)) return null;
  return /^[A-Z][^\n]{0,160}[.!]$/.test(job.error) ? job.error : null;
}

/** The newest percent an install has reported ("Downloading Codex, 40%"), or null. */
export function installPercent(job: CliJob | undefined): number | null {
  if (job?.state !== "running") return null;
  const all = [...job.output.matchAll(/\b(\d{1,3})%/g)];
  const n = Number(all.at(-1)?.[1]);
  return all.length && n <= 100 ? n : null;
}

/** Resolves with the first state `pick` returns something for, or null once `signal` aborts. */
function until<T>(store: StoreApi<AppState>, pick: (s: AppState) => T | undefined, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    const first = pick(store.getState());
    if (first !== undefined) { resolve(first); return; }
    if (signal.aborted) { resolve(null); return; }
    const done = (v: T | null) => { off(); signal.removeEventListener("abort", stop); resolve(v); };
    const stop = () => done(null);
    const off = store.subscribe((s) => { const v = pick(s); if (v !== undefined) done(v); });
    signal.addEventListener("abort", stop);
  });
}

export async function setUpAgent(store: StoreApi<AppState>, kind: LeadAgent, signal: AbortSignal): Promise<SetupEnd> {
  const st = () => store.getState();
  const standing = () => agentAvailability(kind, st().agentProbe).state;

  if (standing() === "missing") {
    const offered = st().cliStatus.find((r) => r.kind === kind);
    const was = st().cliJobs[kind]?.state;
    if (was !== "running" && was !== "ok") {
      if (offered?.action !== "install" || !offered.command) return { end: "failed", step: "install" };
      try { await st().runCliAction(kind, "install"); } catch (e) { console.error(e); return { end: "failed", step: "install" }; }
    }
    const id = st().cliJobs[kind]?.id;
    const ok = await until(store, (s) => {
      const job = s.cliJobs[kind];
      if (!job || job.id !== id) return false;
      return job.state === "running" ? undefined : job.state === "ok";
    }, signal);
    if (ok === null) return { end: "stopped" };
    if (!ok) return { end: "failed", step: "install" };
    // The server re-probed before it said done; this asks for that answer here, the agent alone.
    try { await st().probeAgent(kind); } catch (e) { console.error(e); }
    if (signal.aborted) return { end: "stopped" };
    if (standing() === "missing") {
      console.error(`${AGENT_META[kind].label} installed, but the probe still cannot find it.`);
      return { end: "failed", step: "install" };
    }
  }

  if (standing() !== "logged_out") return { end: "ready" };

  const live = st().agentSignIns[kind];
  if (!live || !["starting", "browser", "code"].includes(live.state)) {
    try { await st().startAgentSignIn(kind); } catch (e) { console.error(e); return { end: "failed", step: "sign-in" }; }
  }
  const id = st().agentSignIns[kind]?.id;
  const end = await until(store, (s) => {
    const now = s.agentSignIns[kind];
    if (!now || now.id !== id) return "cancelled";
    return now.state === "done" || now.state === "failed" || now.state === "cancelled" ? now.state : undefined;
  }, signal);
  if (end === null || end === "cancelled") return { end: "stopped" };
  if (end === "failed") return { end: "failed", step: "sign-in" };
  // The person was in the browser for this; Realm comes back in front, once, if it is not already.
  try { await st().raiseAfterSignIn(); } catch (e) { console.error(e); }
  return { end: "ready" };
}
