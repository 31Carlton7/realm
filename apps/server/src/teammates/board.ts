import {
  BOARD_PERSON, SHELL_TOOL_NAMES, TeamBoardArgsSchema, TeamBoardUpdateArgsSchema, bareToolName, boardActor, boardState, normalizeHandle, openedPrUrls, parsePrRef, prKey, prName, prUrl,
  verdictStale, type BoardRow, type OutcomeEvent, type PrLive, type PrRef, type Session, type SessionEvent,
} from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { repoOf } from "../code-review/agent-tools";
import { FINAL_ERRORS, checksFinished, type PrEvent, type PrWatcher } from "../code-review/watch";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok, parseArgs } from "../mcp/tool-result";
import { RpcError } from "../store/rows";
import type { GitRun } from "../workspace/git-exec";
import type { BoardPatch, BoardStore } from "./board-store";
import type { TeammatesService } from "./service";
import type { TeammateRow, TeammatesStore } from "./store";

/** How long the board gathers what it has to say to one teammate, so checks that fail and a conflict
 *  seen together are one turn. */
const GATHER_MS = 3_000;
/** Failed CI rounds after which a wake asks for what is known before another push. */
const ROUNDS_BEFORE_ASKING = 2;

/** The oldest reading a change to a row is made against. */
const FRESH_MS = 5_000;

const short = (sha: string): string => sha.slice(0, 7);
/** A title or a check's name on one line: whoever wrote it, it is a name here and nothing more. */
const word = (s: string): string => clip(s.replace(/\s+/g, " ").trim(), 120);

function age(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min < 60 ? `${min}m` : min < 48 * 60 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`;
}

/** What a reading says of its request, as the board keeps it. */
function seenIn(live: PrLive): BoardPatch {
  return {
    title: word(live.title) || prName(live.ref), headSha: live.headSha, draft: live.draft, state: live.state,
    checks: live.checks.length === 0 ? "none" : live.checks.some((c) => c.state === "failure") ? "failed" : checksFinished(live) ? "passed" : "running",
    // GitHub works a merge out again after every push, and says nothing meanwhile.
    ...(live.mergeable === "unknown" ? {} : { conflicts: live.mergeable === "conflicting" }),
  };
}

/**
 * The team board. A row is added when a teammate's session opens a pull request, is kept to what GitHub
 * says by the one watcher (`PrWatcher`), and carries what only an agent can say: the owner, who acts
 * next, a verdict on one head, a note.
 *
 * It wakes only whoever has to act: the owner when checks fail or the branch conflicts, `next` when the
 * checks pass or an agent hands the row over. A merge or a close is an FYI to the owner.
 */
export class TeamBoard {
  /** The rows whose requests are held on the watcher, and what lets go of each. */
  private readonly held = new Map<number, () => void>();
  /** `gh pr create` calls still waiting for their result, by tool use id. */
  private readonly creating = new Map<string, OutcomeEvent>();
  /** What is about to be said to each teammate. */
  private readonly saying = new Map<string, { lines: string[]; timer: ReturnType<typeof setTimeout> }>();
  private readonly unhear: () => void;

  constructor(private readonly d: {
    store: BoardStore;
    teammates: Pick<TeammatesStore, "get" | "list" | "byHandle" | "lead">;
    team: Pick<TeammatesService, "teamMessage" | "fromBoard">;
    sessions: { get(id: string): Session | null };
    watcher: Pick<PrWatcher, "watch" | "unwatch" | "onReading" | "onEvent">;
    git: GitRun;
    gatherMs?: number;
  }) {
    this.unhear = d.watcher.onEvent((e) => this.onPrEvent(e));
  }

  /** At boot: every open row's request is watched again. */
  start(): void {
    this.d.store.sweep();
    for (const row of this.d.store.openPrs()) void this.hold(row);
  }

  close(): void {
    this.unhear();
    for (const s of this.saying.values()) clearTimeout(s.timer);
    this.saying.clear();
    for (const id of [...this.held.keys()]) this.letGo(id);
  }

  /* ─────────────────────────── what Realm sees ─────────────────────────── */

  /** The session-event rail: a teammate's session that opens a pull request puts it on the board. */
  handleSessionEvent(session: Session, ev: SessionEvent): void {
    if (!session.teammateId) return;
    if (ev.type === "tool_call") {
      if (SHELL_TOOL_NAMES.has(bareToolName(ev.payload.name)) && JSON.stringify(ev.payload.input).includes("gh pr create")) this.creating.set(ev.payload.toolUseId, ev as OutcomeEvent);
      return;
    }
    if (ev.type !== "tool_result") return;
    const call = this.creating.get(ev.payload.toolUseId);
    if (!call) return;
    this.creating.delete(ev.payload.toolUseId);
    for (const url of openedPrUrls([call, ev as OutcomeEvent])) {
      const ref = parsePrRef(url);
      if (!ref || this.d.store.byPr(session.spaceId, ref)) continue;
      void this.hold(this.d.store.add({ spaceId: session.spaceId, pr: ref, title: prName(ref), ownerId: session.teammateId, sessionId: session.id }));
    }
  }

  /** Watch a row's request until it merges or closes. */
  private async hold(row: BoardRow): Promise<void> {
    const { pr, id } = row;
    if (!pr || row.state !== "open" || this.held.has(id)) return;
    const holder = `board:${id}`;
    const unhear = this.d.watcher.onReading(pr, ({ live, error }) => { if (live && error === null) this.take(id, live); });
    this.held.set(id, () => { unhear(); this.d.watcher.unwatch(pr, holder); });
    try {
      const live = await this.d.watcher.watch(pr, holder);
      if (this.held.has(id)) this.take(id, live);
    } catch (e) {
      // The watcher goes on trying where another read may help. Where none will, the next look at the board does.
      if (e instanceof RpcError && FINAL_ERRORS.has(e.code)) this.letGo(id);
      console.error(`[board] ${prName(pr)} could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private letGo(id: number): void {
    const undo = this.held.get(id);
    this.held.delete(id);
    undo?.();
  }

  /** Take a reading into its row. The one that ends the request closes the row and tells its owner. */
  private take(id: number, live: PrLive): void {
    const row = this.d.store.get(id);
    if (!row || row.state !== "open") return;
    const after = this.d.store.update(row, seenIn(live));
    if (after.state === "open") return;
    this.letGo(id);
    if (after.ownerId) this.d.team.fromBoard(after.ownerId, `Team board: ${named(after)} ${after.state === "merged" ? "merged" : "was closed without merging"}.`, { fyi: true });
  }

  private onPrEvent({ kind, ref, headSha, live, news }: PrEvent): void {
    if (kind === "merged") return; // `take` hears it from the reading, as it does a close
    for (const found of this.d.store.openFor(ref)) {
      this.take(found.id, live);
      if (!this.d.store.tell(found.id, kind, headSha)) continue;
      let row = this.d.store.get(found.id)!;
      if (kind === "checks_failed") row = this.d.store.update(row, { failedRounds: row.failedRounds + 1 });
      if (kind === "checks_finished") row = this.d.store.update(row, { failedRounds: 0 });
      // Realm's first look already found it so: the row says it, and nobody is woken for old news.
      if (!news) continue;
      if (kind === "checks_finished") this.wake(row, row.next, `every check passed at ${short(headSha)}. You are next on it${row.note ? `: ${row.note}` : ""}.`);
      else if (kind === "conflicts") this.wake(row, row.ownerId, `conflicts with ${word(live.base)} at ${short(headSha)}. It is yours.`);
      else {
        const failed = live.checks.filter((c) => c.state === "failure").map((c) => word(c.name));
        const names = failed.length > 5 ? `${failed.slice(0, 5).join(", ")} and ${failed.length - 5} more` : failed.join(", ");
        const again = row.failedRounds >= ROUNDS_BEFORE_ASKING
          ? ` That is ${row.failedRounds} failed CI rounds in a row. Before another push, say what you know: what fails, why, and what the next push will change.` : "";
        this.wake(row, row.ownerId, `checks failed at ${short(headSha)}: ${names}. It is yours.${again}`);
      }
    }
  }

  /** Say `what` of the row to a teammate, with anything else the board has for it in the next moments.
   *  Not when its session that opened the request is still at work: that one sees to it. */
  private wake(row: BoardRow, teammateId: string | null, what: string): void {
    if (!teammateId || teammateId === BOARD_PERSON) return;
    const opener = row.sessionId ? this.d.sessions.get(row.sessionId) : null;
    if (opener?.teammateId === teammateId && (opener.status === "running" || opener.status === "waiting_permission")) return;
    const line = `${named(row)} ${what} ${row.pr ? prUrl(row.pr) : ""}`.trim();
    const pending = this.saying.get(teammateId);
    if (pending) { pending.lines.push(line); return; }
    const timer = setTimeout(() => {
      const said = this.saying.get(teammateId);
      this.saying.delete(teammateId);
      if (said) this.d.team.fromBoard(teammateId, `Team board: ${said.lines.join("\n")}`);
    }, this.d.gatherMs ?? GATHER_MS);
    timer.unref?.();
    this.saying.set(teammateId, { lines: [line], timer });
  }

  /* ─────────────────────────────── the tools ─────────────────────────────── */

  /** `team_board`: the space's rows, a line each. */
  read(ctx: ProviderCallContext, raw: unknown = {}): CallToolResult {
    const a = parseArgs(TeamBoardArgsSchema, raw); if ("error" in a) return a.error;
    const { filter } = a.value;
    const me = this.d.sessions.get(ctx.sessionId)?.teammateId ?? null;
    if ((filter === "mine" || filter === "next") && !me) return err(`"${filter}" is for a teammate's own sessions, and this is not one. Leave filter out for the whole board.`);
    this.d.store.sweep();
    const rows = this.d.store.list(ctx.spaceId, filter === "all")
      .filter((r) => (filter === "mine" ? r.ownerId === me : filter === "next" ? boardActor(r) === me : true));
    for (const r of rows) void this.hold(r);
    if (rows.length === 0) return ok(filter === "mine" ? "You own nothing open on the board." : filter === "next" ? "Nothing on the board waits for you." : "The board is empty.");
    return ok(rows.map((r) => `- ${this.line(r)}`).join("\n"));
  }

  /** `team_board_update`: change one row, or add it, and wake whoever it hands the row to. */
  async update(ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
    const a = parseArgs(TeamBoardUpdateArgsSchema, raw); if ("error" in a) return a.error;
    const args = a.value;
    const caller = this.d.sessions.get(ctx.sessionId);
    if (!caller) return err("the calling session no longer exists.");
    const me = caller.teammateId ? this.d.teammates.get(caller.teammateId) : null;
    // Read before a row is added, so a call that names nobody known changes nothing.
    const owner = args.owner === undefined ? null : this.teammate(ctx.spaceId, args.owner);
    if (typeof owner === "string") return err(`${owner} Nothing changed.`);
    const wanted = args.next?.toLowerCase();
    const nextTo = wanted && wanted !== BOARD_PERSON && wanted !== "owner" ? this.teammate(ctx.spaceId, wanted) : null;
    if (typeof nextTo === "string") return err(`${nextTo} \`next\` also takes "owner" and "person". Nothing changed.`);

    const found = await this.rowFor(ctx, caller, args, owner?.id ?? me?.id ?? null);
    if (typeof found === "string") return err(`${found} Nothing changed.`);
    const row = await this.freshly(found);

    const patch: BoardPatch = {};
    if (args.title !== undefined && !row.pr) patch.title = word(args.title);
    if (owner) patch.ownerId = owner.id;
    if (args.note !== undefined) patch.note = args.note ? args.note.replace(/\s+/g, " ") : null;
    if (args.done !== undefined) patch.state = args.done ? (row.state === "open" ? "done" : row.state) : "open";
    if (args.verdict !== undefined) {
      const at = args.head?.toLowerCase();
      patch.verdict = args.verdict;
      patch.verdictHead = args.verdict === null ? null : at ? (row.headSha?.startsWith(at) ? row.headSha : at) : row.headSha;
      patch.verdictBy = args.verdict === null ? null : me ? `@${me.handle}` : `the session "${clip(caller.title, 80)}"`;
    }
    const ownerId = patch.ownerId ?? row.ownerId;
    if (wanted === "owner" && !ownerId) return err("that row has no owner to hand it to. Nothing else changed.");
    if (args.next !== undefined) patch.next = args.next === null ? null : wanted === BOARD_PERSON ? BOARD_PERSON : wanted === "owner" ? ownerId : nextTo!.id;
    // Fixes are the owner's to make, and whoever gave a verdict has acted.
    else if (args.verdict === "needs fixes") patch.next = ownerId;
    else if (args.verdict && me && row.next === me.id) patch.next = null;

    const after = this.d.store.update(row, patch);
    if (after.state === "open") void this.hold(after); else this.letGo(after.id);

    const handed = after.state === "open" && patch.next && patch.next !== me?.id ? patch.next : null;
    if (!handed) return ok(`Row ${this.line(after)}`);
    if (after === row) return ok(`Row ${this.line(after)}\nIt already said so. Nobody was woken.`);
    if (handed === BOARD_PERSON) return ok(`Row ${this.line(after)}\nIt waits for the person now. Nobody was woken: if it cannot wait, say so in your chat.`);
    const to = this.d.teammates.get(handed);
    if (!to || to.archived) return ok(`Row ${this.line(after)}\nIts next teammate is archived, so nobody was woken.`);
    const sent = await this.d.team.teamMessage(ctx, { to: to.handle, message: `The team board has you next on row ${this.line(after)}${after.pr ? ` · ${prUrl(after.pr)}` : ""}` });
    const said = sent.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
    return ok(`Row ${this.line(after)}\n${sent.isError ? `@${to.handle} was not told: ${said}` : `@${to.handle} was told, so it needs no message.`}`);
  }

  /** The row the call names, added when it is new to the board. A string says why there is none. */
  private async rowFor(ctx: ProviderCallContext, caller: Session, args: { row?: number; pr?: string | number; title?: string }, ownerId: string | null): Promise<BoardRow | string> {
    if (args.row !== undefined) {
      const row = this.d.store.get(args.row);
      return row?.spaceId === ctx.spaceId ? row : `there is no row ${args.row} on this space's board.`;
    }
    if (args.pr === undefined) {
      if (args.title === undefined) return "name the row: `row`, `pr`, or a `title` for new work without a pull request.";
      return this.d.store.add({ spaceId: ctx.spaceId, pr: null, title: word(args.title), ownerId, sessionId: caller.id });
    }
    const text = String(args.pr);
    const number = Number(/^#?(\d+)$/.exec(text)?.[1]);
    let ref: PrRef | null = parsePrRef(text);
    if (number) {
      const known = this.d.store.list(ctx.spaceId).filter((r) => r.pr?.number === number);
      if (known.length === 1) return known[0]!;
      const repo = caller.cwd ? await repoOf(this.d.git, caller.cwd) : null;
      if (!repo) return `#${number} needs a repository: give owner/repo#${number} or its URL.`;
      ref = { ...repo, number };
    }
    if (!ref) return `"${clip(text, 200)}" does not name a pull request. Give a number, owner/repo#number, or its github.com URL.`;
    const known = this.d.store.byPr(ctx.spaceId, ref);
    if (known) return known;
    const row = this.d.store.add({ spaceId: ctx.spaceId, pr: ref, title: args.title ? word(args.title) : prName(ref), ownerId, sessionId: null });
    await this.hold(row);
    return this.d.store.get(row.id)!;
  }

  /** The row at its request's newest head, which the board's own reads can be minutes behind: a verdict is pinned to it. */
  private async freshly(row: BoardRow): Promise<BoardRow> {
    if (!row.pr || row.state !== "open") return row;
    const holder = `board:${row.id}~update`;
    try { this.take(row.id, await this.d.watcher.watch(row.pr, holder, { maxAgeMs: FRESH_MS })); }
    catch { /* the row stays as it was last read */ }
    finally { this.d.watcher.unwatch(row.pr, holder); }
    return this.d.store.get(row.id)!;
  }

  private teammate(spaceId: string, to: string): TeammateRow | string {
    const handle = normalizeHandle(to);
    const row = this.d.teammates.byHandle(spaceId, handle) ?? (handle === "lead" ? this.d.teammates.lead(spaceId) : null);
    return row ?? `there is no @${handle} here. Teammates here: ${this.d.teammates.list(spaceId).map((t) => `@${t.handle}`).join(", ") || "none"}.`;
  }

  /** `12 · acme/widgets#7 "Faster search" · checks failed at abc1234 · owner @cto · next @review · 3h` */
  private line(r: BoardRow): string {
    const who = (id: string | null) => (id === null ? "nobody" : id === BOARD_PERSON ? "the person" : `@${this.d.teammates.get(id)?.handle ?? "gone"}`);
    const verdict = r.verdict && `verdict "${r.verdict}" by ${r.verdictBy}${r.verdictHead ? ` at ${short(r.verdictHead)}` : ""}${verdictStale(r) ? ", out of date" : ""}`;
    return [
      String(r.id), named(r), `${boardState(r)}${r.headSha ? ` at ${short(r.headSha)}` : ""}`, `owner ${who(r.ownerId)}`,
      ...(r.state === "open" ? [`next ${who(boardActor(r))}`] : []), ...(verdict ? [verdict] : []), ...(r.note ? [`note: ${r.note}`] : []), age(Date.now() - r.movedAt),
    ].join(" · ");
  }
}

const named = (r: BoardRow): string => (r.pr ? `${prName(r.pr)}${r.title === prName(r.pr) ? "" : ` "${r.title}"`}` : `"${r.title}"`);
