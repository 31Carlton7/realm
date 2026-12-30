import { randomBytes } from "node:crypto";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  BOARD_FORMAT, BoardArrowSchema, BoardCardSchema, BoardSectionSchema, BoardCommentsSchema, BoardSchema, BoardTokensSchema, FILE_CARD_KINDS, KnownCardSchema, USER_IMPORT, shownSections, threadAuthor,
  type Board, type BoardApplyResult, type BoardArrow, type BoardCard, type BoardComments, type BoardOp, type BoardState, type CommentThread, type CanvasChangedSchema, type LibraryListing,
} from "@realm/contracts";
import type { z } from "zod";
import { hashText, readDocument, readIfExists, writeDocument } from "../documents/files";
import { DocumentWatcher } from "../documents/watcher";
import { RpcError } from "../store/rows";
import { componentBody, servedCard, type OutsideLibraries } from "./card-page";
import { NOT_AN_INSTANCE, detachInstance, insertComponent, setInstance } from "./component-edit";
import { ELEMENT_BY_SCRIPT, findOne, partOf, setStyles, setText, textOf, type HtmlEditResult } from "./html-edit";
import { INSTANCE_ATTRIBUTE, VARIANT_ATTRIBUTE, attribute, listLibraries, parseVariant, userImportOf, usesOf } from "./library";
import {
  BOARD_JSON, COMMENTS_JSON, TOKENS_JSON, boardFolder, boardText, cardPath, inBoard, keepBroken, moveFromBin, moveToBin, parseBoard, readOwn, safeJson, userImportIds, writeOwn,
  type Broken,
} from "./board-files";

export type BoardServiceDeps = {
  /** The space's own folder, and every folder of it a board may be in. */
  folders(spaceId: string): { primary: string; all: string[] };
  publish(event: z.infer<typeof CanvasChangedSchema>): void;
  /** The libraries outside a board: the person's imports in Realm's home, and the kits Realm ships. */
  libraries?: OutsideLibraries;
  now?: () => number;
  watchDebounceMs?: number;
};

type Open = {
  spaceId: string; dir: string; name: string;
  /** The hash of board.json as last read or written. Another hash on disk means someone else wrote it. */
  hash: string | null;
  /** The last board.json that parsed, shown read-only while the file on disk is broken. */
  good: Board | null;
  broken: Broken | null;
  comments: BoardComments; commentsHash: string | null;
  /** Why comments.json cannot be used. The last comments that could be read are kept, and none are written. */
  commentsBroken: string | null;
  rev: number;
  selection: string[];
  /** For each screen read so far, the files besides its own that its page is drawn from. */
  drawn: Map<string, Set<string>>;
  queue: Promise<unknown>;
};

type Applied = {
  cards: string[]; inverse: BoardOp | null; conflict?: BoardApplyResult["conflict"]; refused?: string; hash?: string; board?: Board; comments?: BoardComments;
  /** A `card.edit` that only asked whether it could be made: nothing was written. */
  checked?: true;
};
type CardEdit = Extract<BoardOp, { op: "card.edit" }>;

export const CHANGED_SINCE = "This element has changed since that edit, so Realm left it as it is.";
export const CHANGED_WHILE_SAVING = "The card changed while this edit was being saved; try it again.";
export const MISSING_COMPONENT = "Realm cannot find this component's library on this Mac, so it cannot be detached.";

const emptyBoard = (): Board => BoardSchema.parse({ format: BOARD_FORMAT });
/** Fields `card.set` and `board.set` never take: the service's own, and machine-specific paths. */
const OWN_FIELDS = ["id", "kind", "file", "rev", "uses"];
const PATH_FIELDS = ["path", "worktree", "cwd"];
const DEFAULT_EXT: Record<string, string> = { screen: "html", note: "md" };

/**
 * The one writer of a board's board.json and comments.json (SPEC §3). Every change is an op, applied
 * under a lock per board to a fresh read of the file, to the named card and fields only, and written
 * atomically; every write is one `canvas.changed`. Card bodies go through the documents' base-hash
 * guard. Outside edits are heard through a DocumentWatcher. A broken board.json is never written over.
 * Nothing is deleted: a removed card's file goes to `.bin/`.
 */
export class BoardService {
  private boards = new Map<string, Open>();
  private watcher: DocumentWatcher;
  /** The hash Realm last wrote to each file. The watcher can read a write before it is told of it. */
  private written = new Map<string, string>();

  constructor(private d: BoardServiceDeps) {
    this.watcher = new DocumentWatcher((abs) => void this.outsideChange(abs), d.watchDebounceMs);
  }

  async read(spaceId: string, board: string, bodies: readonly string[] = []): Promise<BoardState> {
    const b = await this.open(spaceId, board);
    return this.locked(b, async () => { await this.refresh(b); return this.state(b, bodies); });
  }

  async apply(spaceId: string, board: string, op: BoardOp, by: string): Promise<BoardApplyResult> {
    const b = await this.open(spaceId, board);
    return this.locked(b, async () => {
      await this.refresh(b);
      const isComment = op.op.startsWith("comment.");
      if (isComment && b.commentsBroken) throw new RpcError("BOARD_BROKEN", `${b.commentsBroken}; fix it or move it aside to comment`);
      if (!isComment && b.broken) throw new RpcError("BOARD_BROKEN", `${BOARD_JSON} cannot be used (${b.broken.message}); restore the last good board first`);
      const doc = structuredClone(b.good ?? emptyBoard());
      const done = await this.applyOp(b, doc, op, by);
      if (done.conflict) return { rev: b.rev, cards: [], inverse: null, conflict: done.conflict };
      if (done.refused) return { rev: b.rev, cards: [], inverse: null, conflict: null, refused: done.refused };
      if (done.checked) return { rev: b.rev, cards: [], inverse: null, conflict: null };
      if (done.board) await this.writeBoard(b, done.board);
      if (done.comments) await this.writeComments(b, done.comments);
      return { rev: this.changed(b, done.cards), cards: done.cards, inverse: done.inverse, conflict: null, ...(done.hash ? { hash: done.hash } : {}) };
    });
  }

  /** The window's selection, kept here and never in the file, so opening a board never dirties it. */
  async select(spaceId: string, board: string, cards: string[]): Promise<{ ok: true }> {
    (await this.open(spaceId, board)).selection = cards;
    return { ok: true };
  }

  /** Restore last good: the broken file is kept as board.json.broken (never over an earlier one) first. */
  async restore(spaceId: string, board: string): Promise<BoardState> {
    const b = await this.open(spaceId, board);
    return this.locked(b, async () => {
      await this.refresh(b);
      if (b.broken) {
        if (!b.good) throw new RpcError("NO_LAST_GOOD", `${BOARD_JSON} has not parsed since Realm started, so there is no last good board to restore`);
        await keepBroken(b.dir);
        await this.writeBoard(b, b.good);
        b.broken = null;
        this.changed(b, b.good.cards.map((c) => c.id));
      }
      return this.state(b, []);
    });
  }

  /** The board's folder, links resolved. */
  async folder(spaceId: string, board: string): Promise<string> {
    return (await this.open(spaceId, board)).dir;
  }

  /**
   * Files that are not cards, such as a screen's pictures, written into the board under its lock and
   * by the same path rules as a card's file. One already there is left as it is: these are named by
   * their content.
   */
  async writeAssets(spaceId: string, board: string, files: ReadonlyMap<string, Uint8Array | string>): Promise<void> {
    const b = await this.open(spaceId, board);
    await this.locked(b, async () => {
      const ui = userImportIds(b.good ?? emptyBoard());
      for (const [rel, content] of files) {
        const abs = await cardPath(b.dir, rel, ui, { create: true });
        await writeFile(abs, content, { flag: "wx" }).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
      }
    });
  }

  close(): void {
    this.watcher.close();
  }

  // ------------------------------------------------------------------ the board's files

  private async open(spaceId: string, board: string): Promise<Open> {
    const { primary, all } = this.d.folders(spaceId);
    const { dir, name } = await boardFolder(primary, all, board);
    let b = this.boards.get(dir);
    if (!b) {
      b = { spaceId, dir, name, hash: null, good: null, broken: null, comments: { threads: [], removed: [] }, commentsHash: null, commentsBroken: null, rev: 0, selection: [], drawn: new Map(), queue: Promise.resolve() };
      this.boards.set(dir, b);
      await this.locked(b, () => this.refresh(b!));
      for (const f of [BOARD_JSON, COMMENTS_JSON]) await this.watcher.watch(join(dir, f));
      await this.watchCards(b);
    }
    return b;
  }

  /** One op at a time per board, in the order they came. */
  private locked<T>(b: Open, fn: () => Promise<T>): Promise<T> {
    const run = b.queue.then(fn, fn);
    b.queue = run.catch(() => {});
    return run;
  }

  /** Re-read whatever someone else wrote since the service last read or wrote it. */
  private async refresh(b: Open): Promise<void> {
    let text: string | null = null;
    let hash: string | null = null;
    let unreadable: string | null = null;
    try {
      const file = await readOwn(b.dir, BOARD_JSON);
      if (file) ({ text, hash } = file);
    } catch (e) {
      unreadable = (e as Error).message; // past the size guard, a link, or a folder by that name
    }
    if (unreadable) {
      b.broken = { file: BOARD_JSON, line: null, message: unreadable };
      b.hash = "unreadable"; // no file's hash, so the next read that works is parsed again
    }
    else if (hash !== b.hash) {
      b.hash = hash;
      const parsed = text === null ? { doc: b.good ?? emptyBoard() } : parseBoard(text);
      if ("doc" in parsed) { b.good = parsed.doc; b.broken = null; } else b.broken = parsed.broken;
    }
    let comments: Awaited<ReturnType<typeof readOwn>>;
    try {
      comments = await readOwn(b.dir, COMMENTS_JSON);
    } catch (e) {
      b.commentsBroken = (e as Error).message;
      b.commentsHash = "unreadable";
      return;
    }
    if ((comments?.hash ?? null) !== b.commentsHash) {
      b.commentsHash = comments?.hash ?? null;
      const parsed = comments ? BoardCommentsSchema.safeParse(safeJson(comments.text)) : { success: true as const, data: { threads: [], removed: [] } };
      b.commentsBroken = parsed.success ? null : `${COMMENTS_JSON} does not parse`;
      if (parsed.success) b.comments = parsed.data;
    }
  }

  private async writeBoard(b: Open, doc: Board): Promise<void> {
    const text = boardText(doc);
    await writeOwn(b.dir, BOARD_JSON, text);
    b.hash = hashText(text);
    b.good = doc;
    this.noteWrite(join(b.dir, BOARD_JSON), b.hash);
    await this.watchCards(b);
  }

  private async writeComments(b: Open, comments: BoardComments): Promise<void> {
    const text = boardText(comments);
    await writeOwn(b.dir, COMMENTS_JSON, text);
    b.comments = comments;
    b.commentsHash = hashText(text);
    this.noteWrite(join(b.dir, COMMENTS_JSON), b.commentsHash);
  }

  private noteWrite(abs: string, hash: string): void {
    this.written.set(abs, hash);
    this.watcher.noteWrite(abs, hash);
  }

  private async watchCards(b: Open): Promise<void> {
    const ui = userImportIds(b.good ?? emptyBoard());
    for (const c of b.good?.cards ?? []) {
      const abs = c.file ? await cardPath(b.dir, c.file, ui).catch(() => null) : null;
      if (abs) await this.watcher.watch(abs);
    }
  }

  private changed(b: Open, cards: string[]): number {
    b.rev++;
    this.d.publish({ spaceId: b.spaceId, board: b.name, rev: b.rev, cards, broken: b.broken });
    return b.rev;
  }

  /** The watcher heard a file of an open board change: board.json, comments.json or a card's file. */
  private async outsideChange(abs: string): Promise<void> {
    const b = [...this.boards.values()].find((o) => abs.startsWith(o.dir + sep));
    // Asked under the lock, so a write still being made has been noted by the time this looks, and of the
    // file as it is now: Realm may have saved again since the watcher read it.
    if (b && await this.locked(b, async () => this.isOwnWrite(abs, (await readIfExists(abs).catch(() => null))?.hash ?? null))) return;
    // A component, a library's stylesheet or the tokens: only the screens drawn from it load again.
    for (const o of this.boards.values()) {
      const users = [...o.drawn].filter(([, files]) => files.has(abs)).map(([id]) => id);
      if (users.length) await this.locked(o, async () => { this.changed(o, users); });
    }
    if (!b) return;
    await this.locked(b, async () => {
      const before = b.good;
      const wasBroken = b.broken;
      await this.refresh(b);
      const rel = inBoard(b.dir, abs);
      // The read above can take in more than the file heard: a git checkout writes board.json and a card's file together.
      const cards = b.broken ? [] : changedCards(before, b.good);
      if (rel === BOARD_JSON || cards.length) await this.watchCards(b);
      if (rel === BOARD_JSON) {
        if (b.broken && wasBroken) return;
        this.changed(b, cards);
      } else if (rel === COMMENTS_JSON) {
        this.changed(b, cards);
      } else {
        const card = b.good?.cards.find((c) => c.file === rel);
        if (card) await this.followUses(b, card.id, abs);
        const named = new Set(card ? [card.id, ...cards] : cards);
        if (named.size) this.changed(b, [...named]);
      }
    });
  }

  /** Once someone else has written the file, Realm's own text coming back is their change too. */
  private isOwnWrite(abs: string, hash: string | null): boolean {
    if (hash !== null && this.written.get(abs) === hash) return true;
    this.written.delete(abs);
    return false;
  }

  /**
   * Keep a screen's `uses` in step with its file after someone else wrote it, writing board.json only
   * when the list changed and the board is not broken.
   */
  private async followUses(b: Open, id: string, abs: string): Promise<void> {
    if (!b.good || b.broken) return;
    const card = b.good.cards.find((c) => c.id === id);
    if (card?.kind !== "screen") return;
    const file = await readIfExists(abs).catch(() => null);
    const doc = structuredClone(b.good);
    const next = doc.cards.find((c) => c.id === id)!;
    if (!setUses(next, file?.text ?? "")) return;
    await this.writeBoard(b, doc);
  }

  /** The libraries this board can use, from the place that wins for each id (`library.ts`). */
  async libraries(spaceId: string, board: string): Promise<{ libraries: LibraryListing[]; notices: string[] }> {
    const b = await this.open(spaceId, board);
    return this.locked(b, async () => {
      await this.refresh(b);
      const doc = b.broken ? null : b.good ?? emptyBoard();
      const roots = { board: b.dir, userImport: userImportOf(doc), imported: this.d.libraries?.imported ?? null, shipped: this.d.libraries?.shipped ?? null };
      return listLibraries(roots, (doc ?? b.good ?? emptyBoard()).libraries.map((l) => l.id));
    });
  }

  private async state(b: Open, bodyIds: readonly string[]): Promise<BoardState> {
    const doc = b.good ?? emptyBoard();
    const ui = userImportIds(doc);
    const notices: string[] = [];
    if (b.commentsBroken) notices.push(`${b.commentsBroken}, so these are the last comments Realm could read.`);
    for (const id of ui) {
      const there = await readdir(join(b.dir, "libraries", id)).catch(() => null);
      if (there?.length) notices.push(`libraries/${id} holds files of a library licensed for this Mac only. Realm does not read, serve or write them; move them out of the board before sharing it.`);
    }
    const bodies: BoardState["bodies"] = [];
    for (const id of bodyIds) {
      const card = doc.cards.find((c) => c.id === id);
      if (!card?.file || card.kind === "image") continue;
      try {
        const { text, hash } = await readDocument(await cardPath(b.dir, card.file, ui), { refuseBinary: true });
        bodies.push(card.kind === "screen" ? { id, text, hash, look: await this.look(b, id, text) } : { id, text, hash });
      } catch (e) {
        notices.push(`Card ${id}: ${(e as Error).message}`);
      }
    }
    const tokensFile = await readOwn(b.dir, TOKENS_JSON).catch((e: Error) => { notices.push(`${e.message}, so the board has no tokens.`); return null; });
    const tokens = tokensFile ? BoardTokensSchema.safeParse(safeJson(tokensFile.text)) : null;
    if (tokens && !tokens.success) notices.push(`${TOKENS_JSON} does not parse, so the board has no tokens.`);
    return { board: b.name, rev: b.rev, doc, comments: b.comments, tokens: tokens?.success ? tokens.data : null, broken: b.broken, notices, selection: b.selection, bodies };
  }

  /** A hash of the files a screen is drawn from besides its own, each of them watched from now on. */
  private async look(b: Open, id: string, text: string): Promise<string> {
    const { files } = await servedCard(text, "", b.dir, b.broken ? null : b.good, this.d.libraries);
    b.drawn.set(id, new Set(files.keys()));
    for (const abs of files.keys()) await this.watcher.watch(abs);
    return hashText([...files].sort(([x], [y]) => x.localeCompare(y)).map(([abs, hash]) => `${abs}\0${hash}`).join("\n"));
  }

  // ------------------------------------------------------------------ ops

  /** One `card.component` change applied to a screen's source, or the sentence saying why it was not. */
  private async componentHtml(b: Open, doc: Board, html: string, op: Extract<BoardOp, { op: "card.component" }>): Promise<HtmlEditResult> {
    if (op.insert) return insertComponent(html, op.insert.component, op.insert.into, op.insert.at);
    if (op.instance) return setInstance(html, op.instance.selector, op.instance.variant, op.instance.props);
    if (op.detach) {
      const el = findOne(html, op.detach.selector);
      if (!el) return { ok: false, reason: ELEMENT_BY_SCRIPT };
      const ref = attribute(el, INSTANCE_ATTRIBUTE);
      if (ref === undefined) return { ok: false, reason: NOT_AN_INSTANCE };
      const roots = { board: b.dir, userImport: userImportOf(doc), imported: this.d.libraries?.imported ?? null, shipped: this.d.libraries?.shipped ?? null };
      const name = ref.trim();
      const body = await componentBody(roots, name, parseVariant(attribute(el, VARIANT_ATTRIBUTE) ?? ""));
      if (body === null) return { ok: false, reason: MISSING_COMPONENT };
      return detachInstance(html, op.detach.selector, name.slice(0, name.indexOf("/")), body);
    }
    // An undo puts the earlier file back only while it still reads as the change left it.
    return html === op.undo!.was ? { ok: true, html: op.undo!.put } : { ok: false, reason: CHANGED_SINCE };
  }

  private async applyOp(b: Open, doc: Board, op: BoardOp, by: string): Promise<Applied> {
    const ui = userImportIds(doc);
    const now = this.d.now?.() ?? Date.now();
    const cardOf = (id: string): BoardCard => {
      const card = doc.cards.find((c) => c.id === id);
      if (!card) throw new RpcError("NOT_FOUND", `no card ${id} on this board`);
      return card;
    };
    switch (op.op) {
      case "card.add": {
        const taken = new Set([...doc.cards, ...doc.removed.map((r) => r.card)].map((c) => c.id));
        const added: { card: BoardCard; abs: string | null; body?: string }[] = [];
        // Everything is checked before anything is written, so a refused card leaves no stray files.
        for (const { card: given, body } of op.cards) {
          const id = given.id ?? freshId(taken);
          if (taken.has(id)) throw new RpcError("EXISTS", `card ${id} is already on this board`);
          taken.add(id);
          const file = given.file ?? (DEFAULT_EXT[given.kind] ? `cards/${id}.${DEFAULT_EXT[given.kind]}` : undefined);
          const parsed = KnownCardSchema.safeParse({ ...given, id, file, by, rev: 1 });
          if (!parsed.success) throw new RpcError("BAD_CARD", `card ${id}: ${parsed.error.issues[0]!.path.join(".")} ${parsed.error.issues[0]!.message}`);
          const card = BoardCardSchema.parse(parsed.data);
          delete card.uses;
          if (card.kind === "screen" && body !== undefined) setUses(card, body);
          let abs: string | null = null;
          if (card.file) abs = await cardPath(b.dir, card.file, ui, { create: body !== undefined });
          if (card.kind === "screen" && body === undefined && abs) setUses(card, (await readIfExists(abs).catch(() => null))?.text ?? "");
          if (body !== undefined) {
            if (card.kind !== "screen" && card.kind !== "note") throw new RpcError("BAD_CARD", `a ${card.kind} card has no text body`);
            if (await readIfExists(abs!).catch(() => true)) throw new RpcError("EXISTS", `${card.file} is already there; name another file or leave out the body`);
          }
          added.push({ card, abs, body });
        }
        for (const a of added) {
          if (a.body === undefined) continue;
          const out = await writeDocument(a.abs!, a.body, null);
          if (!out.ok) throw new RpcError("EXISTS", `${a.card.file} appeared while it was being written`);
          this.noteWrite(a.abs!, out.hash);
        }
        doc.cards.push(...added.map((a) => a.card));
        const ids = added.map((a) => a.card.id);
        return { board: doc, cards: ids, inverse: { op: "card.remove", ids } };
      }
      case "card.set": {
        const card = cardOf(op.id);
        const fields = withoutKeys(op.fields, OWN_FIELDS, "card.set");
        const before: Record<string, unknown> = {};
        for (const k of Object.keys(fields)) before[k] = (card as Record<string, unknown>)[k];
        const next = BoardCardSchema.safeParse({ ...card, ...fields, rev: card.rev + 1 });
        if (!next.success) throw new RpcError("BAD_CARD", `card ${op.id}: ${next.error.issues[0]!.message}`);
        doc.cards[doc.cards.indexOf(card)] = next.data;
        return { board: doc, cards: [op.id], inverse: { op: "card.set", id: op.id, fields: before } };
      }
      case "card.body": {
        const card = cardOf(op.id);
        if (!card.file || (card.kind !== "screen" && card.kind !== "note")) throw new RpcError("BAD_CARD", `card ${op.id} has no text body`);
        const abs = await cardPath(b.dir, card.file, ui, { create: true });
        const old = await readIfExists(abs);
        const out = await writeDocument(abs, op.text, op.baseHash);
        if (!out.ok) return { cards: [], inverse: null, conflict: { id: op.id, currentText: out.currentText, currentHash: out.currentHash } };
        this.noteWrite(abs, out.hash);
        card.rev++;
        if (card.kind === "screen") setUses(card, op.text);
        return { board: doc, cards: [op.id], hash: out.hash, inverse: { op: "card.body", id: op.id, text: old?.text ?? "", baseHash: out.hash } };
      }
      case "card.edit": {
        const card = cardOf(op.id);
        if (card.kind !== "screen" || !card.file) throw new RpcError("BAD_CARD", `card ${op.id} is not a screen`);
        if ([op.styles, op.text, op.undo].filter((x) => x !== undefined).length !== 1) throw new RpcError("BAD_OP", "card.edit takes one of styles, text or undo");
        const abs = await cardPath(b.dir, card.file, ui);
        // Read here, under the lock, never taken from the window: the agent may have written the file since.
        const file = await readIfExists(abs);
        if (!file) throw new RpcError("NOT_FOUND", `${card.file} is not there`);
        const done = editHtml(file.text, op);
        // Typed in place since `base`. The file moved on, and the element no longer reads as it did when
        // the typing began: the agent changed it meanwhile, so nothing is written and the person chooses.
        if (op.text?.base !== undefined && op.text.base !== file.hash && !done.ok) {
          const theirs = textOf(file.text, op.selector);
          return { cards: [], inverse: null, conflict: { id: op.id, currentText: file.text, currentHash: file.hash, ...(theirs === null ? {} : { theirs }) } };
        }
        if (!done.ok) return { cards: [], inverse: null, refused: done.reason };
        if (op.text?.check) return { cards: [], inverse: null, checked: true };
        const part = op.styles ? "tag" : op.text ? "inner" : op.undo!.part;
        const before = partOf(file.text, op.selector, part), after = partOf(done.html, op.selector, part);
        const out = await writeDocument(abs, done.html, file.hash);
        if (!out.ok) return { cards: [], inverse: null, refused: CHANGED_WHILE_SAVING };
        this.noteWrite(abs, out.hash);
        card.rev++;
        setUses(card, done.html);
        const undo = before && after ? { part, was: done.html.slice(after.from, after.to), put: file.text.slice(before.from, before.to) } : null;
        return { board: doc, cards: [op.id], hash: out.hash, inverse: undo && { op: "card.edit", id: op.id, selector: op.selector, undo } };
      }
      case "card.component": {
        const card = cardOf(op.id);
        if (card.kind !== "screen" || !card.file) throw new RpcError("BAD_CARD", `card ${op.id} is not a screen`);
        if ([op.insert, op.instance, op.detach, op.undo].filter((x) => x !== undefined).length !== 1) throw new RpcError("BAD_OP", "card.component takes one of insert, instance, detach or undo");
        const abs = await cardPath(b.dir, card.file, ui);
        // Read here, under the lock, as card.edit reads: the agent may have written the file since.
        const file = await readIfExists(abs);
        if (!file) throw new RpcError("NOT_FOUND", `${card.file} is not there`);
        const done = await this.componentHtml(b, doc, file.text, op);
        if (!done.ok) return { cards: [], inverse: null, refused: done.reason };
        const out = await writeDocument(abs, done.html, file.hash);
        if (!out.ok) return { cards: [], inverse: null, refused: CHANGED_WHILE_SAVING };
        this.noteWrite(abs, out.hash);
        card.rev++;
        setUses(card, done.html);
        return { board: doc, cards: [op.id], hash: out.hash, inverse: { op: "card.component", id: op.id, undo: { was: done.html, put: file.text } } };
      }
      case "card.remove": {
        const cards = [...new Set(op.ids)].map(cardOf);
        // Its threads go with it. With comments.json unusable they are left where they are, unwritten.
        const comments = b.commentsBroken ? null : structuredClone(b.comments);
        for (const card of cards) {
          // Its arrows go with it, kept on its bin entry so they come back when it does.
          const arrows = doc.arrows.filter((a) => a.from === card.id || a.to === card.id);
          doc.arrows = doc.arrows.filter((a) => !arrows.includes(a));
          let bin: string | null = null;
          const shared = doc.cards.some((c) => c !== card && c.file === card.file);
          if (card.file && FILE_CARD_KINDS.has(card.kind) && !shared) {
            const abs = await cardPath(b.dir, card.file, ui).catch(() => null);
            if (abs && (await stat(abs).catch(() => null))?.isFile()) bin = await moveToBin(b.dir, abs);
          }
          const threads = comments?.threads.filter((t) => t.card === card.id) ?? [];
          if (comments && threads.length) {
            comments.threads = comments.threads.filter((t) => !threads.includes(t));
            comments.removed.push(...threads);
          }
          doc.cards.splice(doc.cards.indexOf(card), 1);
          doc.removed.push({ card, bin, at: now, ...(arrows.length ? { arrows } : {}), ...(threads.length ? { threads: threads.map((t) => t.id) } : {}) });
        }
        const ids = cards.map((c) => c.id);
        const moved = comments && comments.removed.length !== b.comments.removed.length;
        return { board: doc, cards: ids, inverse: { op: "card.restore", ids }, ...(moved ? { comments } : {}) };
      }
      case "card.restore": {
        const ids = [...new Set(op.ids)];
        const pending: BoardArrow[] = [];
        const threads: string[] = [];
        // Every id is checked before any file moves, so a refused restore leaves the bin as it was.
        for (const id of ids) {
          if (doc.cards.some((c) => c.id === id)) throw new RpcError("EXISTS", `card ${id} is already on the board`);
          if (!doc.removed.some((r) => r.card.id === id)) throw new RpcError("NOT_FOUND", `card ${id} is not in the bin`);
        }
        for (const id of ids) {
          const at = doc.removed.map((r) => r.card.id).lastIndexOf(id);
          const { card, bin, arrows = [], threads: went = [] } = doc.removed[at]!;
          threads.push(...went);
          const file = bin && card.file ? await moveFromBin(b.dir, bin, card.file, ui) : card.file;
          doc.removed.splice(at, 1);
          doc.cards.push(file === undefined ? card : { ...card, file });
          pending.push(...arrows);
        }
        // An arrow comes back once both its cards are on the board; until then it waits with the one still in the bin.
        for (const arrow of pending) {
          const away = [arrow.from, arrow.to].find((id) => !doc.cards.some((c) => c.id === id));
          const entry = away === undefined ? null : [...doc.removed].reverse().find((r) => r.card.id === away);
          if (away === undefined) { if (!doc.arrows.some((a) => a.id === arrow.id)) doc.arrows.push(arrow); }
          else if (entry) entry.arrows = [...(entry.arrows ?? []), arrow];
        }
        const comments = threads.length && !b.commentsBroken ? structuredClone(b.comments) : null;
        if (comments) {
          const back = comments.removed.filter((t) => threads.includes(t.id));
          comments.removed = comments.removed.filter((t) => !back.includes(t));
          comments.threads.push(...back);
        }
        return { board: doc, cards: ids, inverse: { op: "card.remove", ids }, ...(comments ? { comments } : {}) };
      }
      case "section.add": {
        const taken = new Set(doc.sections.map((s) => s.id));
        const added = op.sections.map((given) => {
          const id = given.id ?? freshId(taken);
          if (taken.has(id)) throw new RpcError("EXISTS", `section ${id} is already on this board`);
          taken.add(id);
          return BoardSectionSchema.parse({ ...given, id });
        });
        doc.sections.push(...added);
        return { board: doc, cards: [], inverse: { op: "section.remove", ids: added.map((s) => s.id) } };
      }
      case "section.set": {
        const section = doc.sections.find((s) => s.id === op.id);
        if (!section) throw new RpcError("NOT_FOUND", `no section ${op.id} on this board`);
        const fields = withoutKeys(op.fields, ["id"], "section.set");
        const before: Record<string, unknown> = {};
        for (const k of Object.keys(fields)) before[k] = (section as Record<string, unknown>)[k];
        const next = BoardSectionSchema.safeParse({ ...section, ...fields });
        if (!next.success) throw new RpcError("BAD_SECTION", `section ${op.id}: ${next.error.issues[0]!.path.join(".")} ${next.error.issues[0]!.message}`);
        doc.sections[doc.sections.indexOf(section)] = next.data;
        return { board: doc, cards: [], inverse: { op: "section.set", id: op.id, fields: before } };
      }
      case "section.remove": {
        const gone = [...new Set(op.ids)].map((id) => {
          const s = doc.sections.find((x) => x.id === id);
          if (!s) throw new RpcError("NOT_FOUND", `no section ${id} on this board`);
          return s;
        });
        // Only the section goes: the cards in it stay where they are.
        doc.sections = doc.sections.filter((s) => !gone.includes(s));
        // A section with no whole place was never drawn, and its undo cannot add one back.
        const back = shownSections(gone);
        return { board: doc, cards: [], inverse: back.length ? { op: "section.add", sections: back } : null };
      }
      case "arrow.add": {
        const taken = new Set(doc.arrows.map((a) => a.id));
        const added: BoardArrow[] = [];
        for (const given of op.arrows) {
          if (given.from === given.to) throw new RpcError("BAD_ARROW", `an arrow joins two cards, not card ${given.from} to itself`);
          cardOf(given.from); cardOf(given.to);
          if ([...doc.arrows, ...added].some((a) => a.from === given.from && a.to === given.to)) throw new RpcError("EXISTS", `there is already an arrow from ${given.from} to ${given.to}`);
          const id = given.id ?? freshId(taken);
          if (taken.has(id)) throw new RpcError("EXISTS", `arrow ${id} is already on this board`);
          taken.add(id);
          added.push(BoardArrowSchema.parse({ ...given, id }));
        }
        doc.arrows.push(...added);
        return { board: doc, cards: [], inverse: { op: "arrow.remove", ids: added.map((a) => a.id) } };
      }
      case "arrow.set": {
        const arrow = doc.arrows.find((a) => a.id === op.id);
        if (!arrow) throw new RpcError("NOT_FOUND", `no arrow ${op.id} on this board`);
        const was = arrow.label ?? "";
        if (op.label) arrow.label = op.label; else delete arrow.label;
        return { board: doc, cards: [], inverse: { op: "arrow.set", id: op.id, label: was } };
      }
      case "arrow.remove": {
        const gone = [...new Set(op.ids)].map((id) => {
          const a = doc.arrows.find((x) => x.id === id);
          if (!a) throw new RpcError("NOT_FOUND", `no arrow ${id} on this board`);
          return a;
        });
        doc.arrows = doc.arrows.filter((a) => !gone.includes(a));
        return { board: doc, cards: [], inverse: { op: "arrow.add", arrows: gone } };
      }
      case "board.set": {
        const { op: _, ...fields } = op;
        for (const v of fields.variants ?? []) withoutKeys(v, PATH_FIELDS, "a variant names its branch, and");
        for (const lib of fields.libraries ?? []) {
          const extra = Object.keys(lib).filter((k) => !["id", "name", "source", "license"].includes(k));
          if (lib.license.scope === USER_IMPORT && extra.length) {
            throw new RpcError("USER_IMPORT", `library ${lib.id} is licensed for this Mac only: the board keeps its id, name, source and license, not ${extra.join(", ")}`);
          }
        }
        const before: Record<string, unknown> = {};
        for (const k of Object.keys(fields)) before[k] = (doc as Record<string, unknown>)[k];
        Object.assign(doc, fields);
        return { board: doc, cards: [], inverse: { op: "board.set", ...before } as BoardOp };
      }
      case "comment.add": {
        cardOf(op.card);
        const comments = structuredClone(b.comments);
        const taken = new Set([...comments.threads, ...comments.removed].map((t) => t.id));
        const id = freshId(taken, 4);
        comments.threads.push({ id, card: op.card, at: op.at, resolved: false, messages: [{ id: freshId(new Set(), 3), by, at: now, text: op.text }] });
        return { comments, cards: [op.card], inverse: { op: "comment.remove", thread: id } };
      }
      case "comment.reply":
      case "comment.resolve":
      case "comment.retract": {
        const comments = structuredClone(b.comments);
        const thread = threadOf(comments.threads, op.thread);
        if (op.op === "comment.reply") {
          const id = freshId(new Set(thread.messages.flatMap((m) => (m.id ? [m.id] : []))), 3);
          thread.messages.push({ id, by, at: now, text: op.text });
          return { comments, cards: [thread.card], inverse: { op: "comment.retract", thread: op.thread, message: id, retracted: true } };
        }
        if (op.op === "comment.retract") {
          const message = thread.messages.find((m) => m.id === op.message);
          if (!message) throw new RpcError("NOT_FOUND", `no message ${op.message} in thread ${op.thread}`);
          if (message.by !== by) throw new RpcError("NOT_YOURS", "only whoever wrote a message can take it back");
          if (message === thread.messages[0]) throw new RpcError("BAD_OP", "a thread's first message goes with the thread: delete the thread instead");
          const was = message.retracted === true;
          if (op.retracted) message.retracted = true; else delete message.retracted;
          return { comments, cards: [thread.card], inverse: { op: "comment.retract", thread: op.thread, message: op.message, retracted: was } };
        }
        const was = thread.resolved;
        thread.resolved = op.resolved;
        return { comments, cards: [thread.card], inverse: { op: "comment.resolve", thread: op.thread, resolved: was } };
      }
      case "comment.remove":
      case "comment.restore": {
        const comments = structuredClone(b.comments);
        const [from, to] = op.op === "comment.remove" ? [comments.threads, comments.removed] : [comments.removed, comments.threads];
        const thread = threadOf(from, op.thread);
        if (threadAuthor(thread) !== by) throw new RpcError("NOT_YOURS", "only whoever started a thread can delete it or bring it back");
        if (op.op === "comment.restore") cardOf(thread.card);
        from.splice(from.indexOf(thread), 1);
        to.push(thread);
        return { comments, cards: [thread.card], inverse: { op: op.op === "comment.remove" ? "comment.restore" : "comment.remove", thread: op.thread } };
      }
    }
  }
}

/** One inspector edit applied to a screen's source, or the sentence saying why it was not. An undo puts
 *  the element's earlier bytes back only while it still reads as the edit left it. */
function editHtml(html: string, op: CardEdit): HtmlEditResult {
  if (op.styles) return setStyles(html, op.selector, op.styles);
  if (op.text) return setText(html, op.selector, op.text.was, op.text.to);
  const { part, was, put } = op.undo!;
  const at = partOf(html, op.selector, part);
  if (!at || html.slice(at.from, at.to) !== was) return { ok: false, reason: CHANGED_SINCE };
  return { ok: true, html: html.slice(0, at.from) + put + html.slice(at.to) };
}

/** Set a screen's `uses` from its HTML, leaving the field out when it uses none. True when it changed. */
function setUses(card: BoardCard, html: string): boolean {
  const uses = usesOf(html);
  const before = JSON.stringify(card.uses ?? []);
  if (uses.length) card.uses = uses;
  else delete card.uses;
  return JSON.stringify(uses) !== before;
}

/** A hex id of `bytes` bytes none of `taken` has: six characters for a card, eight for a thread. */
function freshId(taken: ReadonlySet<string>, bytes = 3): string {
  for (;;) {
    const id = randomBytes(bytes).toString("hex");
    if (!taken.has(id)) return id;
  }
}

function threadOf(threads: CommentThread[], id: string): CommentThread {
  const thread = threads.find((t) => t.id === id);
  if (!thread) throw new RpcError("NOT_FOUND", `no comment thread ${id} on this board`);
  return thread;
}

function withoutKeys<T extends object>(fields: T, refused: readonly string[], what: string): T {
  const bad = Object.keys(fields).filter((k) => refused.includes(k));
  if (bad.length) throw new RpcError("BAD_FIELD", `${what} cannot set ${bad.join(", ")}`);
  return fields;
}

/** The cards whose entry differs between two reads, including ones added or gone. */
function changedCards(before: Board | null, after: Board | null): string[] {
  const was = new Map((before?.cards ?? []).map((c) => [c.id, JSON.stringify(c)]));
  const now = new Map((after?.cards ?? []).map((c) => [c.id, JSON.stringify(c)]));
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id));
}
