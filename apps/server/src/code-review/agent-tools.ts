import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { PrRefSchema, parsePrRef, prKey, prName, type PrCheck, type PrLive, type PrRef, type Session } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok, parseArgs } from "../mcp/tool-result";
import { isFromSomeone, type SessionService } from "../sessions/service";
import { RpcError } from "../store/rows";
import { CHILD_KINDS } from "../store/sessions";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import type { GitRun } from "../workspace/git-exec";
import { parseGitHubRemote } from "../workspace/github-remote";
import type { DispatchedRun, GhClient } from "./gh";
import { checksFinished, type HeadRuns, type PrReading, type PrWatcher } from "./watch";

/**
 * `pr_wait` and `pr_status`: a pull request's checks, review and merge, read by the one watcher Realm's
 * own panes use (`watch.ts`). Agents used to wait on CI each with a `gh pr checks --watch` or a sleep
 * loop of their own; a dozen of those spent the account's whole hourly limit. However many agents wait
 * on a request here, it is read once, on a clock that slows as more requests are watched.
 *
 * Both only read. They hold no opinion on what to do next, and nothing here writes to GitHub.
 */

const WaitArgs = z.object({
  pr: z.union([z.string().min(1), z.number().int().positive()]),
  until: z.enum(["checks", "merged", "change"]).default("checks"),
  timeoutMs: z.number().int().min(1_000).max(3_600_000).default(1_800_000),
}).strict();
const StatusArgs = z.object({ prs: z.array(z.union([z.string().min(1), z.number().int().positive()])).min(1).optional() }).strict();

/** The oldest reading a wait starts from. Short, because the usual call comes right after a push, and an
 *  older reading would answer for the commit before it. */
const WAIT_FRESH_MS = 5_000;
/** How long a head may show no checks before the answer is that it has none. GitHub lists a workflow's
 *  first checks within seconds of a push. */
const NO_CHECKS_MS = 60_000;
/** Whose sessions are looked through for the requests they opened. */
const OPENED_WITHIN_MS = 30 * 86_400_000;
/** Unfinished jobs named one by one when a wait returns at a failure; past this many, the rest are counted. */
const STILL_RUNNING_NAMED = 8;
/** Heads whose early failures are remembered, oldest forgotten first. */
const TOLD_MAX = 500;
/** `gh` processes one `pr_status` runs at a time. */
const READS_AT_ONCE = 4;

/** Errors a longer wait will not get past. */
const HOPELESS = new Set(["GH_MISSING", "GH_SIGNED_OUT", "PR_NOT_FOUND", "CLOSED"]);

const TOOLS: Tool[] = [
  {
    name: "pr_wait",
    description:
      "Wait for a GitHub pull request in one call, instead of `gh pr checks --watch`, `gh run watch` or a sleep loop. `until: \"checks\"` (the default) returns when every check at the current head is done, with the head's sha, how many passed, and each failure's name and link. It waits too for workflow runs started by hand on the request's branch at that head (`gh workflow run --ref <branch>`, such as live checks), which GitHub does not list among the request's checks. It returns as soon as one fails, naming the jobs still running (in a repository whose branch rule requires checks, as soon as a required one fails): before you push a fix, call it again to read how the others end, so the fixes go up together. `\"merged\"` returns when it merges, or when it cannot without somebody acting (closed, a draft, conflicts). `\"change\"` returns when its checks start, fail or finish, or its head, review, conflicts or state change. If the head moves, it follows the new one and says so. It returns early when a message for you arrives, and at `timeoutMs` with where things stand, which is not an error: call it again to go on waiting. Realm reads each request once for everyone waiting on it, so any number of agents can wait. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        pr: { type: "string", description: "a number (in the repository of your session's folder), owner/repo#number, or the request's URL" },
        until: { type: "string", enum: ["checks", "merged", "change"], description: "what to wait for (default checks)" },
        timeoutMs: { type: "number", description: "how long to wait, up to 3600000 (default 1800000, 30 minutes)" },
      },
      required: ["pr"],
      additionalProperties: false,
    },
  },
  {
    name: "pr_status",
    description:
      "Where GitHub pull requests stand now, a line each: number, title, head, checks, review, and whether each can merge. Without `prs`, the open requests this session and its sub-agents opened with `gh pr create` in the last 30 days. Use it instead of `gh pr view`, `gh pr checks` or `gh pr list` for this; to wait for something, call pr_wait rather than this again. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        prs: { type: "array", items: { type: "string" }, minItems: 1, description: "requests to read, each a number, owner/repo#number or a URL; omit for your own open ones" },
      },
      additionalProperties: false,
    },
  },
];

export type PrToolsDeps = {
  /** Asked for on each call: the watcher is made after the tools are listed. */
  watcher: () => Pick<PrWatcher, "watch" | "unwatch" | "onReading" | "lastReading" | "runsAt" | "limitedUntil" | "agentPaceMs">;
  gh: Pick<GhClient, "openNumbers"> | null;
  sessions: { get(id: string): Session | null; listDispatchedBy(id: string): Session[] };
  messages: Pick<SessionService, "onMessage" | "queuedFor">;
  openedPrs: (session: Session) => Promise<string[]>;
  git: GitRun;
  now?: () => number;
};

export type PrTools = WorkspaceToolGroup & {
  /** The session's turn was stopped, or the session is gone: its waits end and let go of their requests. */
  release(sessionId: string): void;
};

export function createPrTools(d: PrToolsDeps): PrTools {
  const now = d.now ?? Date.now;
  /** Each open wait, by session. */
  const waits = new Map<string, Set<AbortController>>();
  /** Queued messages a wait has already ended for, so the next one does not end at once for them too. */
  const heardQueued = new WeakSet<object>();
  /** The failures a wait already returned early for, by session, request and head, so the next wait goes
   *  on to the end of the others instead of returning for the same ones. */
  const toldFailed = new Map<string, Set<string>>();
  let seq = 0;

  const refOf = async (ctx: ProviderCallContext, pr: string | number): Promise<PrRef | string> => {
    const text = String(pr).trim();
    const number = /^#?(\d+)$/.exec(text)?.[1];
    if (!number) return parsePrRef(text) ?? `"${clip(text, 200)}" does not name a pull request. Give a number, owner/repo#number, or its github.com URL.`;
    const cwd = d.sessions.get(ctx.sessionId)?.cwd;
    const repo = cwd ? await repoOf(d.git, cwd) : null;
    if (!repo) return `#${number} needs a repository: this session's folder has no GitHub remote. Give owner/repo#${number} or its URL.`;
    const ref = PrRefSchema.safeParse({ ...repo, number: Number(number) });
    return ref.success ? ref.data : `#${number} is not a pull request number.`;
  };

  const wait = async (ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> => {
    const args = parseArgs(WaitArgs, raw); if ("error" in args) return args.error;
    const { pr, until, timeoutMs } = args.value;
    const ref = await refOf(ctx, pr);
    if (typeof ref === "string") return err(ref);

    const watcher = d.watcher();
    const holder = `agent:${ctx.sessionId}~${++seq}`;
    const deadline = now() + timeoutMs;
    const judge = judgeFor(until, now(), (sha) => {
      const key = `${ctx.sessionId} ${prKey(ref)}@${sha}`;
      let told = toldFailed.get(key);
      if (!told) {
        toldFailed.set(key, (told = new Set()));
        if (toldFailed.size > TOLD_MAX) toldFailed.delete(toldFailed.keys().next().value!);
      }
      return told;
    });
    const stopped = new AbortController();
    const mine = waits.get(ctx.sessionId) ?? new Set();
    waits.set(ctx.sessionId, mine.add(stopped));
    const cancelled = AbortSignal.any([stopped.signal, ...(ctx.signal ? [ctx.signal] : [])]);
    const queuedAtStart = d.messages.queuedFor(ctx.sessionId).some((w) => isFromSomeone(w.msg) && !heardQueued.has(w));

    let latest: PrLive | null = null;
    let lastError: Error | null = null;
    const cleanup: (() => void)[] = [];
    /** Runs started by hand are waited on for checks alone; the other waits are about the request itself. */
    const runsOf = (live: PrLive) => (until === "checks" ? watcher.runsAt(ref, live.headSha) : null);
    const result = await new Promise<CallToolResult>((resolve) => {
      const standing = () => (latest ? `\n${report(latest, judge.moved(), runsOf(latest))}` : lastError ? `\n${problem(lastError, watcher.limitedUntil())}` : "");
      const hear = ({ live, error }: PrReading) => {
        lastError = error;
        if (error !== null) {
          const code = error instanceof RpcError ? error.code : null;
          const refill = watcher.limitedUntil();
          if ((code && HOPELESS.has(code)) || (code === "GH_RATE_LIMITED" && refill !== null && refill > deadline)) {
            resolve(err(`${problem(error, refill)}${latest ? `\nWhen GitHub last answered:\n${report(latest, judge.moved(), runsOf(latest))}` : ""}`));
            return;
          }
          ctx.progress?.(`${prName(ref)}: ${problem(error, refill)} Still waiting.`);
          return;
        }
        latest = live;
        const runs = runsOf(live);
        const answer = judge.read(live, runs);
        if (answer !== null) { resolve(ok(`${answer}\n${report(live, judge.moved(), runs)}`)); return; }
        const byHand = runs?.runs ?? [];
        const done = [...live.checks, ...byHand].filter((c) => c.phase === "done").length;
        ctx.progress?.(`${prName(ref)} at ${short(live.headSha)}: ${checkWords(live.checks)}${byHand.length > 0 ? `; ${runWords(byHand)}` : ""}`, done, live.checks.length + byHand.length);
      };
      const message = (queued: boolean) => resolve(ok(`A new message for you arrived while you waited, so this wait returned early. ${queued
        ? "It is held until this turn ends: finish your turn now with a short note of what you are waiting on, and it will be your next message."
        : "Read it now: it is the next thing you will see."} Call pr_wait again afterwards to go on waiting.${standing()}`));

      if (cancelled.aborted) { resolve(err("The wait was cancelled.")); return; }
      const onCancel = () => resolve(err("The wait was cancelled."));
      cancelled.addEventListener("abort", onCancel, { once: true });
      if (queuedAtStart) { message(true); return; }
      const timer = setTimeout(() => resolve(latest
        ? ok(`Waited ${spell(timeoutMs)} and ${STILL_WAITING[until]}. This is where it stands; call pr_wait again to go on waiting.${standing()}`)
        : err(`Waited ${spell(timeoutMs)} without a reading of ${prName(ref)}.${standing()}`)), timeoutMs);
      cleanup.push(
        () => cancelled.removeEventListener("abort", onCancel),
        () => clearTimeout(timer),
        d.messages.onMessage(ctx.sessionId, ({ queued }) => message(queued)),
        watcher.onReading(ref, hear),
      );
      // A read it starts is heard by `hear` as well; hearing one reading twice changes nothing.
      watcher.watch(ref, holder, { maxAgeMs: WAIT_FRESH_MS, runs: until === "checks" }).then((live) => hear({ live, error: null }), (error: Error) => hear({ live: null, error }));
    }).finally(() => {
      for (const undo of cleanup) undo();
      watcher.unwatch(ref, holder);
      mine.delete(stopped);
      if (mine.size === 0 && waits.get(ctx.sessionId) === mine) waits.delete(ctx.sessionId);
    });
    for (const w of d.messages.queuedFor(ctx.sessionId)) heardQueued.add(w);
    return result;
  };

  const status = async (ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> => {
    const args = parseArgs(StatusArgs, raw); if ("error" in args) return args.error;
    const named = args.value.prs;
    let refs: (PrRef | string)[];
    if (named) refs = await Promise.all(named.map((pr) => refOf(ctx, pr)));
    else {
      try { refs = await openOf(ctx); } catch (e) { return err(problem(e, d.watcher().limitedUntil())); }
      if (refs.length === 0) return ok("No open pull requests that this session or its sub-agents opened with `gh pr create`. Name others in `prs`.");
    }
    const once = [...new Map(refs.map((r) => [typeof r === "string" ? r : prKey(r), r])).values()];
    const lines = await inTurn(once, (r) => (typeof r === "string" ? Promise.resolve({ line: r, read: false }) : lineFor(ctx, r)));
    const text = lines.map((l) => `- ${l.line}`).join("\n");
    return lines.some((l) => l.read) ? ok(text) : err(text);
  };

  const lineFor = async (ctx: ProviderCallContext, ref: PrRef): Promise<{ line: string; read: boolean }> => {
    const watcher = d.watcher();
    const holder = `agent:${ctx.sessionId}~${++seq}`;
    try {
      return { line: lineOf(await watcher.watch(ref, holder, { maxAgeMs: watcher.agentPaceMs() })), read: true };
    } catch (e) {
      const why = problem(e, watcher.limitedUntil());
      const last = watcher.lastReading(ref);
      return last ? { line: `${lineOf(last)} (as of ${spell(now() - last.checkedAt)} ago: ${why})`, read: true } : { line: `${prName(ref)}: ${why}`, read: false };
    } finally { watcher.unwatch(ref, holder); }
  };

  /** The open requests the session and the sub-agents under it opened. */
  const openOf = async (ctx: ProviderCallContext): Promise<PrRef[]> => {
    const me = d.sessions.get(ctx.sessionId);
    const family = new Map<string, Session>(me ? [[me.id, me]] : []);
    for (const s of family.values()) for (const child of d.sessions.listDispatchedBy(s.id)) if (CHILD_KINDS.has(child.dispatchedBy!.kind)) family.set(child.id, child);
    const refs = new Map<string, PrRef>();
    for (const s of family.values()) {
      if (s.id !== ctx.sessionId && s.activityAt < now() - OPENED_WITHIN_MS) continue;
      for (const url of await d.openedPrs(s)) {
        const ref = parsePrRef(url);
        if (ref) refs.set(prKey(ref), ref);
      }
    }
    if (refs.size === 0) return [];
    if (!d.gh) throw new RpcError("GH_MISSING", "gh is not installed on this Mac");
    // One list per repository says which are still open, so the merged ones are never read one by one.
    const repos = new Map([...refs.values()].map((r) => [`${r.owner}/${r.repo}`.toLowerCase(), r]));
    const open = new Map(await inTurn([...repos], async ([name, repo]) => [name, await d.gh!.openNumbers(repo)] as const));
    return [...refs.values()].filter((r) => open.get(`${r.owner}/${r.repo}`.toLowerCase())!.has(r.number));
  };

  return {
    tools: TOOLS,
    handlers: { pr_wait: wait, pr_status: status },
    release: (sessionId) => { for (const w of [...(waits.get(sessionId) ?? [])]) w.abort(); },
  };
}

/* ─────────────────────────── what a wait waits for ─────────────────────────── */

type Until = z.infer<typeof WaitArgs>["until"];
const STILL_WAITING: Record<Until, string> = { checks: "its checks are not all done", merged: "it has not merged", change: "nothing changed" };

/** Reads each reading for one wait: the sentence that ends it, or null to go on. `runs` are the runs
 *  started by hand at the reading's head, null until they have been read; `told` is what this session has
 *  already been told failed early at a head. */
function judgeFor(until: Until, startedAt: number, told: (sha: string) => Set<string>): { read(live: PrLive, runs: HeadRuns | null): string | null; moved(): string | null } {
  let first: PrLive | null = null;
  let head = { sha: "", since: startedAt };
  let mergeable: PrLive["mergeable"] = "unknown";
  return {
    moved: () => (first && first.headSha !== head.sha ? `The head moved from ${short(first.headSha)} to ${short(head.sha)} while you waited; this is the new one.` : null),
    read(live, runs) {
      const before = first;
      first ??= live;
      if (head.sha !== live.headSha) head = { sha: live.headSha, since: before ? live.checkedAt : startedAt };
      if (until === "change") {
        // "Not worked out yet" comes and goes on its own, so only a different known answer is a change.
        const was = mergeable;
        if (live.mergeable !== "unknown") mergeable = live.mergeable;
        if (!before) return live.state === "open" ? null : `It is already ${live.state}.`;
        const what = changes(before, live);
        if (live.mergeable !== "unknown" && live.mergeable !== was && (was !== "unknown" || live.mergeable === "conflicting")) {
          what.push(live.mergeable === "conflicting" ? `it now conflicts with ${live.base}` : `it no longer conflicts with ${live.base}`);
        }
        return what.length > 0 ? `Changed: ${what.join("; ")}.` : null;
      }
      if (live.state === "merged") return "It has merged.";
      if (live.state === "closed") return "It was closed without merging.";
      if (until === "merged") {
        if (live.draft) return "It is a draft, so it cannot merge until someone marks it ready for review.";
        if (live.mergeable === "conflicting") return `It conflicts with ${live.base}, so it cannot merge until someone resolves that.`;
        return null;
      }
      if (live.checks.some((c) => c.required && c.state === "failure")) return "A required check failed.";
      const byHand = runs?.runs ?? [];
      // With no check required, any failure is worth reading at once. The jobs still going are named, so
      // their results are looked at too before a push, and the fixes go up together.
      const going = [...live.checks.filter((c) => c.phase !== "done").map((c) => word(c.name)), ...byHand.filter((r) => r.phase !== "done").map((r) => `${word(r.name)} (started by hand)`)];
      // By run id for those started by hand: several at one head can share their workflow's name.
      const failed = new Map([
        ...live.checks.filter((c) => c.state === "failure").map((c) => [`check ${c.name}`, word(c.name)] as const),
        ...byHand.filter((r) => r.conclusion === "failure").map((r) => [`run ${r.id}`, `${word(r.name)} (started by hand)`] as const),
      ]);
      const early = told(live.headSha);
      if (!live.checks.some((c) => c.required) && [...failed.keys()].some((k) => !early.has(k)) && going.length > 0) {
        for (const k of failed.keys()) early.add(k);
        const named = going.length > STILL_RUNNING_NAMED ? `${going.slice(0, STILL_RUNNING_NAMED).join(", ")} and ${going.length - STILL_RUNNING_NAMED} more` : going.join(", ");
        return `${[...failed.values()].join(", ")} failed, and ${going.length} ${going.length === 1 ? "job is" : "jobs are"} still running: ${named}. `
          + "Read the failure now, but before you push a fix, call pr_wait again and read how the others end, so every fix goes up in one push. "
          + "It returns early again only for a failure it has not told you of.";
      }
      if (runs === null) return null;
      if (live.checks.length === 0 && byHand.length === 0) {
        if (live.checkedAt - head.since < NO_CHECKS_MS) return null;
        const why = live.mergeable === "conflicting" ? ` It conflicts with ${live.base}, and GitHub does not run a request's checks until that is resolved.`
          : live.draft ? " It is a draft, and some repositories run no checks until it is ready for review." : "";
        return `No checks have started at this head, so there is nothing to wait for.${why}`;
      }
      if (going.length > 0) return null;
      if (live.checks.length > 0 ? !checksFinished(live) : live.checkedAt - head.since < NO_CHECKS_MS) return null;
      return failed.size > 0 ? "Every check is done, and not all passed." : "Every check is done, and none failed.";
    },
  };
}

function changes(a: PrLive, b: PrLive): string[] {
  const out: string[] = [];
  if (a.state !== b.state) out.push(b.state === "open" ? "it was reopened" : b.state === "merged" ? "it merged" : "it was closed");
  if (a.draft !== b.draft) out.push(b.draft ? "it is a draft again" : "it is ready for review");
  if (a.headSha !== b.headSha) out.push("new commits were pushed");
  if (a.decision !== b.decision) out.push(`review: ${reviewWords(b)}`);
  const verdict = (l: PrLive) => (l.checks.length === 0 ? "none" : checksFinished(l) ? "finished" : "running");
  const failing = (l: PrLive) => new Set(l.checks.filter((c) => c.state === "failure").map((c) => c.name));
  const [was, is] = [failing(a), failing(b)];
  const failed = [...is].filter((n) => !was.has(n));
  if (failed.length > 0) out.push(`failed: ${failed.map(word).join(", ")}`);
  else if ([...was].some((n) => !is.has(n))) out.push("a failed check is no longer failing");
  if (verdict(a) !== verdict(b) && verdict(b) !== "none") out.push(verdict(b) === "finished" ? "its checks finished" : "its checks started");
  return out;
}

/* ───────────────────────────────── words ───────────────────────────────── */

const short = (sha: string): string => sha.slice(0, 7);
/** A title or a check's name as one short line: whoever wrote it, it is a name here and nothing more. */
const word = (s: string): string => clip(s.replace(/\s+/g, " ").trim(), 120);

function checkWords(checks: readonly PrCheck[]): string {
  if (checks.length === 0) return "no checks";
  const n = (pick: (c: PrCheck) => boolean) => checks.filter(pick).length;
  const parts = ([
    [n((c) => c.state === "success"), "passed"], [n((c) => c.state === "failure"), "failed"],
    [n((c) => c.state === "skipped" || c.state === "neutral"), "skipped"],
    [n((c) => c.phase === "running"), "running"], [n((c) => c.phase === "queued"), "queued"],
  ] as const).filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`);
  return `${checks.length} check${checks.length === 1 ? "" : "s"}: ${parts.join(", ")}`;
}

function runWords(runs: readonly DispatchedRun[]): string {
  const n = (pick: (r: DispatchedRun) => boolean) => runs.filter(pick).length;
  const parts = ([
    [n((r) => r.conclusion === "success"), "passed"], [n((r) => r.conclusion === "failure"), "failed"],
    [n((r) => r.conclusion === "cancelled"), "cancelled"], [n((r) => r.conclusion === "skipped"), "skipped"],
    [n((r) => r.phase === "running"), "running"], [n((r) => r.phase === "queued"), "queued"],
  ] as const).filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`);
  return `${runs.length} ${runs.length === 1 ? "run" : "runs"} started by hand: ${parts.join(", ")}`;
}

const reviewWords = (live: PrLive): string =>
  live.decision === "approved" ? "approved" : live.decision === "changes_requested" ? "changes requested" : live.decision === "review_required" ? "required, not given yet" : "none required";

function mergeWords(live: PrLive): string {
  if (live.mergeable === "conflicting") return `conflicts with ${live.base}`;
  if (live.mergeable === "unknown") return "GitHub has not worked out whether it can merge";
  if (live.draft) return "no conflicts, but a draft";
  if (live.mergeState === "blocked") return "no conflicts, but a branch rule blocks the merge";
  if (live.mergeState === "behind") return `no conflicts, but behind ${live.base}`;
  return "can merge";
}

function lineOf(live: PrLive): string {
  const head = `${prName(live.ref)} "${word(live.title)}", head ${short(live.headSha)}`;
  if (live.state !== "open") return `${head}: ${live.state}. ${checkWords(live.checks)}`;
  return `${head}: ${checkWords(live.checks)}. Review: ${reviewWords(live)}. Merge: ${mergeWords(live)}`;
}

/** One request in full: its line, each failure with its link, the runs started by hand at its head when
 *  they were read, and that the head moved if it did. */
function report(live: PrLive, moved: string | null, runs: HeadRuns | null): string {
  const failed = live.checks.filter((c) => c.state === "failure")
    .map((c) => `- failed: ${word(c.name)}${c.workflow ? ` (${word(c.workflow)})` : ""}${c.required ? ", required" : ""}${c.url ? ` ${c.url}` : ""}`);
  const byHand = runs?.runs ?? [];
  const runLines = [
    ...(byHand.length > 0 ? [`${runWords(byHand)}.`] : []),
    ...byHand.filter((r) => r.conclusion === "failure").map((r) => `- failed: ${word(r.name)}, started by hand${r.url ? ` ${r.url}` : ""}`),
    ...(runs?.error ? [`The runs started by hand at this head could not be read: ${runs.error.replace(/\.$/, "")}.`] : []),
  ];
  return [...(moved ? [moved] : []), lineOf(live), ...failed, ...runLines].join("\n");
}

/** Why GitHub was not read, as a sentence. */
function problem(e: unknown, limitedUntil: number | null): string {
  const code = e instanceof RpcError ? e.code : null;
  if (code === "GH_MISSING") return "`gh`, GitHub's command line tool, is not installed here, and Realm reads pull requests through it.";
  if (code === "GH_SIGNED_OUT") return "`gh` is not signed in to GitHub. `gh auth login` in a terminal pane signs it in.";
  if (code === "PR_NOT_FOUND") return "GitHub has no pull request there, or the account `gh` is signed in as cannot see it.";
  if (code === "GH_RATE_LIMITED") {
    return `This account's hourly GitHub limit is spent.${limitedUntil ? ` Realm reads again when it refills, at ${new Date(limitedUntil).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.` : ""}`;
  }
  return `GitHub could not be read: ${(e instanceof Error ? e.message : String(e)).replace(/\.$/, "")}.`;
}

function spell(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`;
}

/* ───────────────────────────────── reading ───────────────────────────────── */

/** `one` over each item, a few at a time, in order. */
async function inTurn<T, R>(items: readonly T[], one: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await one(items[i]!);
  }));
  return out;
}

/** The repository a checkout's pull requests are in, chosen as `gh` chooses it: the one it was told to
 *  use (`gh repo set-default`), else `upstream`, which is a fork's parent, else `github`, `origin`, or whichever there is. */
export async function repoOf(git: GitRun, cwd: string): Promise<{ owner: string; repo: string } | null> {
  try {
    const [chosen, listed] = await Promise.all([git(cwd, ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"]), git(cwd, ["remote", "-v"])]);
    const remotes = new Map<string, { owner: string; repo: string }>();
    for (const line of listed.code === 0 ? listed.stdout.split("\n") : []) {
      const [, name, url] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? [];
      const repo = url ? parseGitHubRemote(url) : null;
      if (repo) remotes.set(name!, repo);
    }
    const [, remote, value] = /^remote\.(.+)\.gh-resolved (\S+)/m.exec(chosen.stdout) ?? [];
    const told = value === "base" ? remotes.get(remote!) : value ? parseGitHubRemote(`https://github.com/${value}`) : null;
    return told ?? remotes.get("upstream") ?? remotes.get("github") ?? remotes.get("origin") ?? [...remotes.values()][0] ?? null;
  } catch { return null; }
}
