import { setTimeout as sleep } from "node:timers/promises";
import { WRITE_TOOL_NAMES, bareToolName, writtenPathOf, type DelegatedRun, type DelegationOutcome, type StoredSessionEvent } from "@realm/contracts";

/**
 * The delegation engine (Plan 13 W1) — the one settle/drain implementation behind BOTH delegation
 * tools (`browser_agent_run` and `agent_run`), extracted verbatim from Plan 11 W5's
 * `BrowserAgentService`. Extracted rather than forked on purpose: the cancelled-wins ordering below
 * was a live-found bug once, and two copies of this loop is how it gets re-introduced in exactly one
 * of them (`structure.test.ts` pins the single-copy fact).
 *
 * The engine owns two things and nothing else:
 *
 *   - **The run registry** — the delegated runs of each PARENT session, across every tool, and the
 *     line they wait in when the machine is already running as many as it should.
 *     `SessionService.interrupt`'s one `parentInterrupted` call cancels all of them. In memory, deliberately: an in-flight MCP call cannot outlive the process.
 *   - **The settle wait** — `drain()`, the `live-agent-check` idiom scoped to events after `fromSeq`,
 *     plus `watch()`, which runs that same drain in the BACKGROUND for a detached run.
 *
 * What the engine does NOT own: child records, toolset restrictions, permission-mode capping,
 * environments, budgets, result phrasing. Those are per-tool policy and live with each tool.
 *
 * **Blocking vs detached, and why `hasRun` still means what it always did.** Until Plan 24 a parent
 * had at most ONE run, so "has a run" and "is blocked inside a delegation call" were the same
 * sentence. They are not any more: `agent_start` leaves a run in the registry while its parent goes
 * on doing other things. Every predicate that meant *blocked* — the browser agent's refusal, the
 * reviewer's, and `ask`'s askability check on a PEER — must keep meaning blocked, so `hasRun`
 * counts only NON-detached runs and detached ones are invisible to it.
 *
 * **The line.** How many sub-agents work at once is the machine's to say (`atOnce`), and one past that
 * is not refused: it waits its turn. There is one line for the whole of Realm. A sub-agent a person
 * started goes first; the rest take turns between leads, oldest first within a lead, so one teammate's
 * twenty tasks do not hold up another's one. A run that has begun is never stopped to make room.
 */
/** How often a child idle on background work is asked again whether that work is still running, and
 *  how long work that ended without waking the child is given to wake it. Each read can be a `ps`. */
export const BACKGROUND_RECHECK_MS = 1000;

export class DelegationEngine {
  /** The runs of each parent session — see the class doc comment. A parent with none holds no entry
   *  (`end` prunes the empty array), so `runs.size` is the number of parents currently delegating. */
  private readonly runs = new Map<string, ActiveRun[]>();
  /** The runs waiting their turn, oldest first: what starts each one, and what settles one that never
   *  starts. A run leaves it when a slot is its own, or when it is stopped or deleted. */
  private readonly line = new Map<ActiveRun, Waiter>();
  /** Slots taken for runs still being set up (`reserve`). */
  private reserved = 0;
  /** When each lead's last run began, as a count: whose turn it is next. */
  private readonly served = new Map<string, number>();
  private turns = 0;
  private closed = false;

  constructor(private readonly d: {
    sessions: {
      events(id: string, afterSeq: number, limit: number): StoredSessionEvent[];
      interrupt(id: string): Promise<void>;
      /** Whether the child's engine is still running a command or sub-agent it started in the
       *  background. Absent, a turn that ends is the run's end, as it was before this was read. */
      holdsBackgroundWork?(id: string): Promise<boolean>;
    };
    /** How many runs may work at once, read each time a slot is given out, because it follows the
     *  machine (`agentsAtOnce`). Absent, nothing ever waits. */
    atOnce?: () => number;
    /** Called with a parent whose live set just changed — a run began, settled, or was collected.
     *  The engine announces the CHANGE and nothing else: the listener reads the new set back off
     *  `liveRuns`, so there is still exactly one description of who is waiting on what, and nobody
     *  can be handed a snapshot the registry has already moved past. Optional, and its failures are
     *  swallowed (`announce`), because a delegation must not be abortable by whoever is watching. */
    onChange?: (parentSessionId: string, childSessionId?: string, placesOnly?: true) => void;
  }) {}

  private list(parentSessionId: string): ActiveRun[] {
    return this.runs.get(parentSessionId) ?? [];
  }

  /**
   * Whether this parent is BLOCKED inside a delegation call right now. The caller words its own
   * refusal — the browser tool's exact message predates the engine and must not drift.
   *
   * Detached runs are deliberately invisible here: a parent that fired `agent_start` and walked away
   * is not blocked, and every caller of this predicate (the browser agent's refusal, the reviewer's,
   * and `ask`'s askability check on a peer) is asking about being blocked. See the class doc comment.
   */
  hasRun(parentSessionId: string): boolean {
    return this.list(parentSessionId).some((r) => !r.detached);
  }

  /** Whether this session is either end of a run still executing — a parent waiting on a child, or the
   *  child itself. What the idle-engine reaper asks before it stops a session's engine. A run still in
   *  line is not executing: its child has no engine yet, and keeping an idle lead's up for it would hold
   *  the very memory the run is waiting for. */
  involves(sessionId: string): boolean {
    for (const runs of this.runs.values()) {
      if (runs.some((r) => r.done === null && r.place === undefined && (r.parentSessionId === sessionId || r.childSessionId === sessionId))) return true;
    }
    return false;
  }

  /** Whether a parent is still waiting on this session's report: the child of a run still executing.
   *  A peer asked a question (`interruptOnCancel: false`) is nobody's child, and answers in prose. */
  awaitsReport(childSessionId: string): boolean {
    for (const runs of this.runs.values()) {
      if (runs.some((r) => r.done === null && r.interruptOnCancel && r.childSessionId === childSessionId)) return true;
    }
    return false;
  }

  /** The parent's runs that have not SETTLED: the ones at work and the ones still in line. A
   *  settled-but-unclaimed detached run holds a result, not a machine, and is not listed here. */
  running(parentSessionId: string): ActiveRun[] {
    return this.list(parentSessionId).filter((r) => r.done === null);
  }

  /** A listener's failure is its own. `begin` is called on the delegation's happy path and `watch`'s
   *  settle runs unobserved in the background: a throw from either would abort a real run over a
   *  notification nobody needed. */
  private announce(parentSessionId: string, childSessionId?: string, placesOnly?: true): void {
    try { this.d.onChange?.(parentSessionId, childSessionId, placesOnly); } catch { /* the registry is unaffected; the listener resyncs */ }
  }

  /** The parent's live runs as the renderer reads them (`DelegatedRunSchema`). Derived here rather
   *  than at either call site, so the broadcast and the fetch cannot describe the registry
   *  differently and nothing outside this class has to know what "live" counts as. */
  liveRuns(parentSessionId: string): DelegatedRun[] {
    return this.running(parentSessionId).map((r) => ({
      sessionId: r.childSessionId, startedAt: r.startedAt, detached: r.detached, owned: r.interruptOnCancel,
      ...(r.place !== undefined ? { place: r.place } : {}),
    }));
  }

  /** Whether a person started this session's run themselves, which its parent's Stop leaves running. */
  startedByPerson(childSessionId: string): boolean {
    for (const runs of this.runs.values()) if (runs.some((r) => r.byPerson && r.childSessionId === childSessionId)) return true;
    return false;
  }

  /** Every run of this parent the registry still holds, settled ones included — `agent_status`'s
   *  read, and what `agent_wait` resolves a handle against. */
  runsOf(parentSessionId: string): ActiveRun[] {
    return [...this.list(parentSessionId)];
  }

  /* ---------------------------------------- the line ----------------------------------------- */

  /** How many runs hold a slot. A question to a peer started no agent, so it holds none; nor does a run
   *  whose child is waiting on the person, which can sit for hours and is not what loads the machine. */
  private occupied(): number {
    let n = this.reserved;
    for (const list of this.runs.values()) {
      for (const r of list) if (r.done === null && r.place === undefined && r.interruptOnCancel && r.pausedSince == null) n += 1;
    }
    return n;
  }

  /** How many sub-agents are at work across Realm: the runs holding a slot, less those being set up. */
  atWork(): number {
    return this.occupied() - this.reserved;
  }

  /** Take a slot for a run about to be set up, or null when it has to wait its turn (`queue`). The
   *  answer gives the slot back: call it once the run has begun, or was refused after all. */
  reserve(): (() => void) | null {
    if (this.line.size > 0 || this.occupied() >= this.limit()) return null;
    this.reserved += 1;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.reserved -= 1;
      this.advance();
    };
  }

  private limit(): number {
    return this.d.atOnce?.() ?? Number.POSITIVE_INFINITY;
  }

  /**
   * Register a run that waits its turn. `start` is called once, when a slot is its own, and resolves
   * when the run settles; it asks `launch` just before the goal goes out. `run.settled` resolves however
   * the run ends, begun or not.
   */
  queue(parentSessionId: string, targetSessionId: string, start: (run: ActiveRun) => Promise<SettledRun>, opts: { detached?: boolean; byPerson?: boolean } = {}): ActiveRun {
    const run = this.build(parentSessionId, targetSessionId, opts);
    run.settled = new Promise((resolve) => {
      this.line.set(run, { start, settle: (s) => { this.finish(run, s); resolve(s); } });
    });
    run.place = this.line.size;
    this.runs.set(parentSessionId, [...this.list(parentSessionId), run]);
    this.announce(parentSessionId, targetSessionId);
    this.advance();
    return run;
  }

  /** The line in the order it will be served: a person's own sub-agents, then one from each lead in
   *  turn, starting with the lead that has gone longest without one. */
  waiting(): ActiveRun[] {
    const byLead = new Map<string, ActiveRun[]>();
    const order: ActiveRun[] = [];
    for (const run of this.line.keys()) {
      if (run.byPerson) order.push(run);
      else byLead.set(run.parentSessionId, [...(byLead.get(run.parentSessionId) ?? []), run]);
    }
    const leads = [...byLead].sort(([a], [b]) => (this.served.get(a) ?? 0) - (this.served.get(b) ?? 0)).map(([, runs]) => runs);
    for (let i = 0; leads.some((runs) => i < runs.length); i++) for (const runs of leads) if (runs[i]) order.push(runs[i]!);
    return order;
  }

  /** Whether this session is a child whose goal has not gone out: still in line, or being set up. */
  awaitsGoal(childSessionId: string): boolean {
    return this.unbegun(childSessionId) !== undefined;
  }

  private unbegun(childSessionId: string): ActiveRun | undefined {
    for (const runs of this.runs.values()) {
      const run = runs.find((r) => r.childSessionId === childSessionId && r.done === null && (r.place !== undefined || r.starting));
      if (run) return run;
    }
    return undefined;
  }

  /** Give every free slot to the next in line. Called whenever a slot may have come free: a run ended,
   *  its child began waiting on the person, or the machine can run more than it could. */
  advance(): void {
    if (this.closed || this.line.size === 0) return;
    while (this.line.size > 0 && this.occupied() < this.limit()) this.grant(this.waiting()[0]!);
    const moved = new Set<string>();
    this.waiting().forEach((run, i) => {
      if (run.place === i + 1) return;
      run.place = i + 1;
      moved.add(run.parentSessionId);
    });
    for (const parent of moved) this.announce(parent, undefined, true);
  }

  private grant(run: ActiveRun): void {
    const { start, settle } = this.line.get(run)!;
    this.line.delete(run);
    delete run.place;
    run.starting = true;
    run.startedAt = Date.now();
    this.tookTurn(run);
    void start(run).then(settle, (e: unknown) => settle(neverBegan("failed", `It could not start: ${e instanceof Error ? e.message : String(e)}`)));
    this.announce(run.parentSessionId, run.childSessionId);
  }

  /** A sub-agent the person started is not the lead's turn. */
  private tookTurn(run: ActiveRun): void {
    if (run.interruptOnCancel && !run.byPerson) this.served.set(run.parentSessionId, ++this.turns);
  }

  /** The run's goal is about to go out, and its working time starts now. Answers how it ended instead
   *  when it was stopped, or its child deleted, while it was being set up: then nothing is sent. */
  launch(run: ActiveRun): SettledRun | null {
    run.starting = false;
    run.startedAt = Date.now();
    return run.cut ? neverBegan(run.cut) : null;
  }

  /** A child was stopped or deleted. When its goal has not gone out there is no turn to stop, so its run
   *  is settled here; one that is at work settles off its own transcript (`drain`). */
  dropWaiting(childSessionId: string, outcome: "stopped" | "gone"): void {
    const run = this.unbegun(childSessionId);
    if (run) this.cut(run, outcome);
  }

  private cut(run: ActiveRun, outcome: DelegationOutcome): void {
    const waiter = this.line.get(run);
    // It has a slot and is being set up: `launch` reads this before the goal goes out.
    if (!waiter) { run.cut ??= outcome; return; }
    this.line.delete(run);
    delete run.place;
    waiter.settle(neverBegan(outcome));
  }

  private finish(run: ActiveRun, settled: SettledRun): void {
    if (run.done === null) {
      run.done = settled;
      this.announce(run.parentSessionId, run.childSessionId);
    }
    this.advance();
  }

  /** The server is stopping: nothing in line starts from here on. */
  close(): void {
    this.closed = true;
  }

  /**
   * Register a run that begins now. The caller has already checked `hasRun` and refused, or taken a slot
   * (`reserve`); this is the write.
   *
   * `interruptOnCancel` defaults TRUE so every delegation call site is byte-unchanged: a delegated
   * child is ours, and a stop on the parent must not leave a ghost agent running. Plan 20's ask
   * passes false — the session it targets is a PEER, not a child. See `parentInterrupted`.
   *
   * `detached` marks a run nobody is currently awaiting (`agent_start`). It changes exactly two
   * things: `hasRun` ignores it, and its drain is expected to be running in the background under
   * `watch` rather than under the caller's own await.
   */
  begin(parentSessionId: string, targetSessionId: string, opts: { interruptOnCancel?: boolean; detached?: boolean; byPerson?: boolean } = {}): ActiveRun {
    const run = this.build(parentSessionId, targetSessionId, opts);
    this.tookTurn(run);
    this.runs.set(parentSessionId, [...this.list(parentSessionId), run]);
    this.announce(parentSessionId, run.childSessionId);
    return run;
  }

  /** A settled child was given more work (`agent_send`): its old run, collected or not, makes way for a
   *  fresh detached one, which the caller `watch`es like any other. */
  revive(parentSessionId: string, childSessionId: string): ActiveRun {
    this.runs.set(parentSessionId, this.list(parentSessionId).filter((r) => !(r.childSessionId === childSessionId && r.done !== null)));
    return this.begin(parentSessionId, childSessionId, { detached: true });
  }

  private build(parentSessionId: string, targetSessionId: string, opts: { interruptOnCancel?: boolean; detached?: boolean; byPerson?: boolean }): ActiveRun {
    return {
      parentSessionId, childSessionId: targetSessionId, cancelled: false, startedAt: Date.now(),
      interruptOnCancel: opts.interruptOnCancel ?? true,
      detached: opts.detached ?? false, done: null, settled: null,
      ...(opts.byPerson ? { byPerson: true } : {}),
    };
  }

  /**
   * Nobody is blocked on this run any more — its caller went away mid-wait — but it is still running
   * under its own deadline. It becomes what an `agent_start` run is: invisible to `hasRun`, and held
   * for `agent_wait` to collect once it settles.
   */
  detach(run: ActiveRun): void {
    if (run.detached) return;
    run.detached = true;
    this.announce(run.parentSessionId, run.childSessionId);
  }

  /**
   * The run is over (any outcome) — always called from the tool's `finally`.
   *
   * Omitting `run` removes ALL of the parent's runs, which is what `release` (the parent session was
   * deleted) means and what every pre-Plan-24 caller meant when a parent could only have one. A
   * caller that may have siblings in flight — only `agent_run`/`agent_wait` — passes its own run, so
   * a sibling's `finally` can never evict a detached run whose report has not been collected yet.
   */
  end(parentSessionId: string, run?: ActiveRun): void {
    const held = this.list(parentSessionId);
    // `release` (the parent session was deleted) reaches here for EVERY session, almost none of
    // which ever delegated. Nothing changed, so nothing is announced.
    if (held.length === 0) return;
    const rest = run ? held.filter((r) => r !== run) : [];
    if (rest.length > 0) this.runs.set(parentSessionId, rest);
    else { this.runs.delete(parentSessionId); this.served.delete(parentSessionId); }
    this.announce(parentSessionId, run?.childSessionId);
    this.advance();
  }

  /** The PARENT was interrupted: ALL its delegated runs are cancelled and their children interrupted
   *  — a stop on the delegating session must not leave a ghost agent running, and after `agent_start`
   *  there may be several. Called from `SessionService.interrupt` for every session; a session with
   *  no active run is a no-op.
   *
   *  `sparePeople` is the stop of the parent's TURN: a run a person started (a teammate added from the
   *  prompter) is theirs rather than the turn's, has a Stop of its own on the prompter's row, and is
   *  left running. A parent that is deleted spares nothing — there is no session left to help. */
  parentInterrupted(sessionId: string, opts: { sparePeople?: boolean; spareDetached?: boolean } = {}): void {
    for (const run of this.list(sessionId)) {
      if (run.cancelled) continue;
      if (opts.sparePeople && run.byPerson) continue;
      // `agent_start`'s children, which nobody is blocked on: the work goes on when only the turn that
      // started it is stopped.
      if (opts.spareDetached && run.detached) continue;
      run.cancelled = true;
      if (run.place !== undefined || run.starting) { this.cut(run, "interrupted"); continue; }
      // A delegated CHILD is ours to stop. A PEER being asked a question is not: it was doing its own
      // work before the question arrived and is still doing it, and stopping it because the ASKER was
      // stopped would destroy work nobody asked to cancel. Cancelling the wait is the whole action.
      if (run.interruptOnCancel) void this.d.sessions.interrupt(run.childSessionId).catch(() => { /* child may be gone already */ });
    }
  }

  /**
   * Start this run's settle wait in the BACKGROUND — the same `drain`, not a second one, just nobody
   * awaiting it yet. Both delegation shapes go through here: `agent_run` calls `watch` and then
   * immediately awaits `run.settled`, `agent_start` calls `watch` and returns. One code path, so a
   * detached run cannot settle by rules the blocking one does not have.
   *
   * The watcher owns the deadline whether or not anyone ever waits, which is the whole reason it is
   * started at spawn instead of at `agent_wait`: a parent that fires three children and then forgets
   * them must still not leave three agents running forever, and drain's own timeout interrupts the
   * child. `agent_wait`'s timeout is therefore a separate, shorter thing — giving up on LISTENING,
   * which never stops the child.
   */
  watch(run: ActiveRun, childId: string, fromSeq: number, deadline: number, pollMs: number, opts: WatchOptions = {}): void {
    run.settled = this.drain(childId, fromSeq, run, deadline, pollMs, undefined, opts.grace).then(async (s) => {
      // Read before `done` is set, so whoever collects the run gets the files with the rest of it.
      const worktreeFiles = opts.worktreeFiles ? await opts.worktreeFiles().catch(() => null) : null;
      const settled = worktreeFiles ? { ...s, worktreeFiles } : s;
      this.finish(run, settled);
      return settled;
    });
    // drain resolves for every outcome rather than throwing, but an unobserved promise that somehow
    // did reject would take the process down — and a detached run is unobserved by construction.
    void run.settled.catch(() => { /* surfaced through run.done / the awaiting tool */ });
  }

  /**
   * Wait for a set of already-watched runs to settle — `agent_wait`'s wait, and the reason that tool
   * needs no timer of its own (`structure.test.ts` forbids one in the tools).
   *
   * The deadline here is a LISTENING budget, not an execution one: it gives up on waiting and returns
   * `timeout`, leaving every child running under its own `watch` deadline. That asymmetry is the
   * point of detached runs — a parent may stop listening and come back later — and it is why this
   * never interrupts anything, unlike `drain`'s timeout.
   *
   * Polls `run.done` rather than racing the `settled` promises so that `mode: "any"` does not have to
   * abandon promises it is no longer interested in, and so a run that settled BEFORE this call (the
   * common case: fire three, do other work, collect) resolves on the first pass with no wait at all.
   *
   * `onTick` is called on every pass that is still waiting — what the waiting tool reports as its
   * progress, so a long wait is never silent on the wire. `signal` is the caller's own cancellation:
   * once it aborts nobody is listening, and the wait returns `aborted` on the next pass, leaving every
   * run exactly as it was.
   *
   * `wake` ends the wait early with `woken`, at once rather than on the next pass: `agent_wait` fires
   * it when a message for the waiting session arrives. Runs that settled by then are still `settled`.
   */
  async awaitRuns(runs: ActiveRun[], mode: "all" | "any", deadline: number, pollMs: number,
    opts: { onTick?: () => void; signal?: AbortSignal; wake?: AbortSignal } = {}): Promise<"settled" | "timeout" | "aborted" | "woken"> {
    if (runs.length === 0) return "settled";
    const satisfied = (): boolean => mode === "all" ? runs.every((r) => r.done !== null) : runs.some((r) => r.done !== null);
    for (;;) {
      if (satisfied()) return "settled";
      if (opts.signal?.aborted) return "aborted";
      if (opts.wake?.aborted) return "woken";
      opts.onTick?.();
      // A cancelled run whose drain has returned is `done`; one whose parent was interrupted mid-poll
      // resolves on the next pass. Either way the loop below is what notices, so there is no separate
      // cancellation branch here.
      if (Date.now() >= deadline) return "timeout";
      await sleep(pollMs, undefined, { signal: opts.wake }).catch(() => {});
    }
  }

  /**
   * Advance past `cursor`, folding the slice into last-status / last-assistant-text. Returns the new
   * cursor, or `null` when the session is gone (its events threw). `awaitAnswer`'s transcript read.
   *
   * Turn boundaries are detected HERE, not by comparing `lastStatus` across polls: a single batch can
   * hold an entire turn (running → text → idle), so a caller watching only the batch's final status
   * would never see the `running` at all.
   */
  private scan(id: string, cursor: number, acc: TranscriptScan): number | null {
    let batch: StoredSessionEvent[];
    try { batch = this.d.sessions.events(id, cursor, 500); } catch { return null; }
    let last = cursor;
    for (const stored of batch) {
      last = stored.seq;
      const ev = stored.event;
      if (ev.type === "status") {
        // A turn STARTS here. Everything buffered before it belongs to the previous turn — for an
        // interjection that is the work the peer was already doing, which is not a reply to anything.
        if (ev.payload.status === "running" && acc.lastStatus !== "running") { acc.sawTurnStart = true; acc.finalText = null; }
        acc.lastStatus = ev.payload.status;
      }
      if (ev.type === "assistant_text") acc.finalText = ev.payload.text;
    }
    return last;
  }

  /**
   * The interjection wait (Plan 20) — `drain`'s sibling, and deliberately NOT `drain`. Three
   * differences, each a decision rather than an accident:
   *
   *   - The settle condition is an ANSWER (a resolved `answer` box, written by the `agent_answer`
   *     tool), not the peer's turn ending. A peer's turn ending is its own business.
   *   - A timeout does NOT interrupt the peer. `drain` interrupts because the child is ours; the peer
   *     is not, and killing a peer's own work for being slow to answer someone else is indefensible.
   *   - The fallback: a peer that settles to idle with assistant text and never called `agent_answer`
   *     has still, in the only sense that matters, replied. That text is returned, labelled as such,
   *     rather than the asker hanging for the full budget.
   *
   * Cancelled wins first, for `drain`'s reason: a peer that answers in the same poll window as the
   * asker's interrupt must report cancelled, because nobody is listening any more.
   *
   * **The fallback only counts text from a turn that STARTED after the question.** `drain` needs no
   * such rule — its child is born for the run, so every event it sees belongs to it. Here the target
   * was already mid-turn, and the events just after `fromSeq` are the tail of the work it was doing
   * BEFORE being asked: the interrupt ends that turn, so an `idle` arrives carrying assistant text
   * that predates the question entirely. Without `sawTurnStart` the very act of interrupting a busy
   * peer is read as it having answered, and the asker is handed a fragment of the peer's unrelated
   * work as its "reply". `finalText` is cleared at each turn boundary for the same reason.
   */
  async awaitAnswer(input: { targetId: string; fromSeq: number; run: ActiveRun; answer: { text: string | null };
    deadline: number; pollMs: number }): Promise<SettledAsk> {
    const { targetId, run, answer, deadline, pollMs } = input;
    let cursor = input.fromSeq;
    const acc: TranscriptScan = { lastStatus: null, finalText: null, sawTurnStart: false };
    for (;;) {
      const next = this.scan(targetId, cursor, acc);
      if (next === null) return { outcome: "gone", answer: null, lastStatus: acc.lastStatus };
      cursor = next;
      if (run.cancelled) return { outcome: "cancelled", answer: null, lastStatus: acc.lastStatus };
      if (answer.text !== null) return { outcome: "answered", answer: answer.text, lastStatus: acc.lastStatus };
      if (acc.sawTurnStart && acc.lastStatus === "idle" && acc.finalText !== null) return { outcome: "replied", answer: acc.finalText, lastStatus: acc.lastStatus };
      if (acc.lastStatus === "error" || acc.lastStatus === "ended") return { outcome: "failed", answer: null, lastStatus: acc.lastStatus };
      // No interrupt here, unlike drain's timeout. See the doc comment.
      if (Date.now() >= deadline) return { outcome: "timeout", answer: null, lastStatus: acc.lastStatus };
      await sleep(pollMs);
    }
  }

  /**
   * The settle wait — `live-agent-check`'s drain idiom, scoped to events AFTER `fromSeq` so history
   * from before this run can never satisfy the condition. Settled means: the child's LAST status in
   * the slice is `idle` AND at least one `assistant_text` arrived — the turn actually ran and ended.
   * The adapter's start-of-life `idle` (emitted before the turn begins) cannot settle it, because no
   * assistant_text exists yet; a turn that is still running cannot either, because its last status
   * is `running`/`waiting_permission` until the adapter closes the turn.
   *
   * **The budget is working time.** While the child is `waiting_permission` it is waiting on the user,
   * not working, so the clock stops: the span is added to the deadline once the child moves on, and a
   * child held on a prompt is never timed out for it. Interrupting a child for something the user did
   * (or has not yet done) would be blaming it for the wait. A child can therefore sit on a prompt
   * indefinitely — the user owns that wait, and the lead's interrupt or deletion still ends it.
   *
   * **A grace before the interrupt.** With `grace`, the deadline first asks the child for its report
   * and gives it `grace.ms` more to write one. Only a turn that follows the request can settle the
   * run then: the stop that delivers the request ends the turn the child was in, and that turn's
   * `idle` is not an answer. A child that answers settles as `timeout` with `reported: true` and what
   * it said since the request in `report`; one that does not is interrupted when the grace runs out,
   * as before.
   *
   * **A turn that ends on background work is not the end.** A child that ends its turn with a
   * command or sub-agent it started still running (a Monitor, a `run_in_background` Bash, a background
   * agent) is waiting on it: the harness wakes it with the result and it carries on. So a finish is
   * only taken once nothing is running behind it, and after a hold only from a turn that answered
   * since: one that ran, spoke or called a tool, then went idle. Claude wakes its agent with no `running` status — the
   * work's `background_task` stop, an `init` and an `idle` come first, and the reply a second or more
   * later — so any of those after a hold means a turn is coming, and the run waits for it. Work that
   * goes with none of them is given `BACKGROUND_RECHECK_MS` to wake the child. The deadline is not
   * paused by any of this: work that never reports back is a timeout like any other.
   *
   * Every message the child said and every file a write call of its named is kept on the result, so
   * a run that is cut short still hands back the work it did and not only its last line.
   */
  async drain(childId: string, fromSeq: number, run: ActiveRun, deadline: number, pollMs: number, onTick?: () => void, grace?: Grace): Promise<SettledRun> {
    let last = fromSeq;
    const texts: string[] = [];
    const report: string[] = [];
    const edited = new Set<string>();
    // When the report was asked for; whether the message asking has reached the transcript; the
    // child's status since it did. What it has said since is its report.
    let askedAt: number | null = null;
    let requestSeen = false;
    let statusSinceRequest: string | null = null;
    // When the child started waiting on the user, while it still is.
    let pausedSince: number | null = null;
    let lastStatus: string | null = null;
    let finalText: string | null = null;
    // A plan is the child's report, and what it says after one, until it is next sent a message, is
    // added to the plan rather than put in its place.
    let afterPlan = false;
    // Whether the child's last status said a person pressed stop — taken from the SAME event as the
    // status and replaced by every later one, like `lastStatus` itself, so what is judged is how the
    // slice ENDS: a stop the child was then sent past (a steered message) and a turn that went on to
    // finish reads as the finish.
    let stopped = false;
    // The background read: its last answer, when and at which event it was taken, whether any read has
    // held the run; since that hold, whether the child was woken, began answering, and finished
    // answering; and when the work was last seen gone.
    let holding = false;
    let checkedAt = 0;
    let checkedSeq = -1;
    let held = false;
    let woke = false;
    let answering = false;
    let resumed = false;
    let clearedAt: number | null = null;
    const stillWorking = async (): Promise<boolean> => {
      if (last !== checkedSeq || Date.now() - checkedAt >= BACKGROUND_RECHECK_MS) {
        checkedSeq = last;
        checkedAt = Date.now();
        holding = (await this.d.sessions.holdsBackgroundWork?.(childId).catch(() => false)) ?? false;
        if (holding) { held = true; woke = false; answering = false; resumed = false; clearedAt = null; }
      }
      if (holding) return true;
      if (!held || resumed) return false;
      if (woke) return true;
      clearedAt ??= Date.now();
      return Date.now() - clearedAt < BACKGROUND_RECHECK_MS;
    };
    const settle = (outcome: DelegationOutcome): SettledRun => ({
      outcome, finalText, lastStatus, texts, editedFiles: [...edited],
      ...(askedAt !== null ? { reported: report.length > 0, report } : {}),
      ...(held ? { background: holding ? "running" as const : "settled" as const } : {}),
    });
    for (;;) {
      let batch: StoredSessionEvent[];
      try { batch = this.d.sessions.events(childId, last, 500); } catch { return settle("gone"); }
      for (const stored of batch) {
        last = stored.seq;
        const ev = stored.event;
        if (ev.type === "status") {
          lastStatus = ev.payload.status;
          stopped = ev.payload.interrupted === true;
          if (requestSeen) statusSinceRequest = lastStatus;
        }
        if (held) {
          if (ev.type === "init" || ev.type === "background_task") woke = true;
          if (ev.type === "assistant_text" || ev.type === "tool_call" || (ev.type === "status" && ev.payload.status === "running")) { woke = true; answering = true; }
          else if (ev.type === "status" && ev.payload.status === "idle" && answering) resumed = true;
        }
        if (ev.type === "assistant_text") {
          finalText = afterPlan ? `${finalText}\n\n${ev.payload.text}` : ev.payload.text;
          texts.push(ev.payload.text);
          if (requestSeen) report.push(ev.payload.text);
        }
        if (ev.type === "plan" && ev.payload.text) {
          finalText = ev.payload.text;
          afterPlan = true;
          texts.push(ev.payload.text);
          if (requestSeen) report.push(ev.payload.text);
        }
        if (ev.type === "tool_call") for (const path of editedPaths(ev.payload.name, ev.payload.input)) edited.add(path);
        if (ev.type === "user_message") afterPlan = false;
        if (ev.type === "user_message" && askedAt !== null) requestSeen = true;
      }
      // Cancellation wins over everything, including a turn that settled in the same poll window:
      // once the parent interrupted, the honest answer is "this run was cancelled (here is the
      // partial text)" — proven live: an interrupted Claude child winds down to idle WITH earlier
      // assistant text present, and checking settled first mislabels that as a clean finish.
      if (run.cancelled) return settle("interrupted");
      // The same wind-down, reached from the CHILD's own stop rather than the parent's: idle, with
      // whatever it had said so far, which is exactly what a finish looks like. The adapter's
      // `interrupted` mark is the whole difference, so it is read before the finish is — the parent
      // was being told "Delegated agent finished." about work a person had cut short. It settles even
      // with nothing said: a child stopped before its first word is still stopped, and waiting out its
      // budget for a report that is never coming would end in a timeout that lies about why.
      if (askedAt === null) {
        if (lastStatus === "idle" && stopped) return settle("stopped");
        if (lastStatus === "idle" && finalText !== null && !(await stillWorking())) return settle("done");
      } else if (statusSinceRequest === "idle") {
        if (stopped) return settle("stopped");
        if (report.length > 0) return settle("timeout");
      }
      if (lastStatus === "error" || lastStatus === "ended") return settle("failed");
      if (lastStatus === "waiting_permission") pausedSince ??= Date.now();
      else if (pausedSince !== null) { const span = Date.now() - pausedSince; deadline += span; run.pausedMs = (run.pausedMs ?? 0) + span; pausedSince = null; }
      // Kept on the run as well, so the lead's Agents tab can say how much of the budget is spent.
      const heldOnPerson = pausedSince !== null && run.pausedSince == null;
      run.pausedSince = pausedSince;
      if (heldOnPerson) this.advance();
      if (pausedSince === null && Date.now() >= deadline) {
        if (grace && askedAt === null) {
          askedAt = Date.now();
          deadline = askedAt + grace.ms;
          void grace.askForReport().catch(() => { /* the child may have just ended; the grace runs out */ });
        } else {
          void this.d.sessions.interrupt(childId).catch(() => { /* best effort — it may have just ended */ });
          return settle("timeout");
        }
      }
      onTick?.();
      await sleep(pollMs);
    }
  }
}

/**
 * `childSessionId` is the TARGET of the wait: a delegated child for the delegation tools, a peer
 * session for Plan 20's ask — which is what `interruptOnCancel: false` distinguishes. It doubles as
 * the run's HANDLE: `agent_start` hands the child's session id back, and `agent_wait` resolves a
 * handle by matching it here. No second identifier space, and the handle an agent holds is the same
 * string that names the pane it can go read.
 *
 * `settled` is the background drain's promise (set by `watch`); `done` is its result, written when
 * that promise resolves. `done !== null` is the difference between a run that is still burning a
 * process and one that is only holding a report nobody has collected — which is why a slot is held
 * while `done === null` and `agent_status` reads both.
 */
export type ActiveRun = {
  /** The registry's key, carried on the run as well. `watch` resolves in the background holding only
   *  the run, and a settle nobody can attribute to a parent is a settle nobody can be told about.
   *  `begin` is the only place a run is built, so the two cannot disagree. */
  parentSessionId: string;
  childSessionId: string;
  cancelled: boolean;
  /** When the run began, or joined the line while it is waiting — wall clock, because its only reader
   *  is a human watching a duration tick up in a pane. */
  startedAt: number;
  /** Its place in line, from 1, while it waits its turn. Absent once a slot is its own. */
  place?: number;
  /** It has a slot, and its worktree and session are being set up: the goal has not gone out. */
  starting?: boolean;
  /** How it ended when it was cut short in that moment (`launch`). */
  cut?: DelegationOutcome;
  interruptOnCancel: boolean;
  detached: boolean;
  /** A person started it — a teammate added from the prompter — rather than the parent's agent. The
   *  parent's Stop leaves it running (`parentInterrupted`'s `sparePeople`). */
  byPerson?: boolean;
  /** The time the child has spent waiting on the user and is not charged for, as `drain` has seen
   *  it: the closed spans, and the open one's start while it is still waiting. */
  pausedMs?: number;
  pausedSince?: number | null;
  settled: Promise<SettledRun> | null;
  done: SettledRun | null;
};
/** `outcome` is the contracts vocabulary rather than a union spelled here: `session.agentSettled`
 *  carries it to the renderer as-is. */
export type SettledRun = {
  outcome: DelegationOutcome; finalText: string | null; lastStatus: string | null;
  /** Every message the child said during the run, in order; `finalText` is the last of them. */
  texts: string[];
  /** The files its write calls named (Edit, Write, apply_patch…), in the order it first touched them. */
  editedFiles: string[];
  /** What git says changed in a worktree the child had to itself, when `watch` was given a reader. */
  worktreeFiles?: WorktreeFiles;
  /** Set when the budget ran out and the child was asked for its report: whether it answered. */
  reported?: boolean;
  /** What it said after the request reached it and before it settled: its report. */
  report?: string[];
  /** Set when a turn of the child's ended with background work still running: whether that work had
   *  finished when the run settled, or was still running. */
  background?: "settled" | "running";
  /** Set when its goal never went out, and why. */
  neverBegan?: string;
};

type Waiter = { start: (run: ActiveRun) => Promise<SettledRun>; settle: (settled: SettledRun) => void };

/** How a run that never began reads to whoever collects it. */
export function neverBegan(outcome: DelegationOutcome, why = "It was still waiting for the Mac and never began."): SettledRun {
  return { outcome, finalText: null, lastStatus: null, texts: [], editedFiles: [], neverBegan: why };
}

/** Every file changed in `path` since the commit `base`. */
export type WorktreeFiles = { files: string[]; path: string; base: string };

/** The deadline's first step, when a run has one: ask the child for its report, then wait `ms`. */
export type Grace = { ms: number; askForReport: () => Promise<void> };
export type WatchOptions = { grace?: Grace; worktreeFiles?: () => Promise<WorktreeFiles> };

/** The files a write call names: one path for Claude's tools, every change for Codex's `apply_patch`. */
export function editedPaths(name: string, input: Record<string, unknown>): string[] {
  if (!WRITE_TOOL_NAMES.has(bareToolName(name))) return [];
  const one = writtenPathOf(input);
  if (one !== null) return [one];
  const changes = Array.isArray(input["changes"]) ? (input["changes"] as { path?: unknown }[]) : [];
  return changes.map((c) => c?.path).filter((p): p is string => typeof p === "string" && p !== "");
}
/** `sawTurnStart` is what makes the prose fallback safe — see `scan`. */
type TranscriptScan = { lastStatus: string | null; finalText: string | null; sawTurnStart: boolean };
/** `answered` = the peer called `agent_answer`. `replied` = it settled with prose instead, which the
 *  asker is told so it can weigh the difference. */
export type SettledAsk = {
  outcome: "answered" | "replied" | "cancelled" | "timeout" | "failed" | "gone";
  answer: string | null; lastStatus: string | null;
};

/** How much of its budget a run has spent by `now`: the time since it began, less the time it spent
 *  waiting on the user. */
export function workingMs(run: ActiveRun, now: number): number {
  const open = run.pausedSince != null ? now - run.pausedSince : 0;
  return Math.max(0, now - run.startedAt - (run.pausedMs ?? 0) - open);
}
