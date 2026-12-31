import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  BoardSlugSchema, FigmaFileKeySchema, FigmaNodeIdSchema, LibraryComponentSchema, LibraryFileSchema, USER_IMPORT, figmaLink,
  type BoardCard, type BoardLibrary, type BoardOp, type FigmaImportResult, type FigmaJob, type FigmaLookResult, type FigmaPick, type FigmaRefreshResult, type FigmaReport,
  type FigmaStatus, type LibraryFile,
} from "@realm/contracts";
import { hashText } from "../../documents/files";
import type { SecretStore } from "../../computers/secrets";
import { RpcError } from "../../store/rows";
import type { BoardService } from "../board-service";
import { importedLibrariesDir, insideFolder, within } from "../library";
import { FigmaClient, FigmaError, fetchPicture, type FigmaFile, type PictureKind, type PictureOptions } from "./client";
import { convertFigma, islandsOf, type ConvertReport, type ConvertResult, type PreviousComponent } from "./convert";
import { Fonts, carriedFonts, fontFace, type CarriedFont } from "./fonts";
import { slug } from "./names";
import { figmaNameOf, pictureDetail, withHidden } from "./report-detail";
import type { FigmaNode, FigmaNodes } from "./types";

/** The secret store's name for the Figma token. */
export const FIGMA_TOKEN_SERVICE = "realm-figma-token";

/**
 * The fidelity score's place in an import (Boards K4, "Fidelity check"), `figmaCheck` in the server.
 * `run` is handed the converted library, Figma's own PNG of each variant by node id, Figma's SVG of
 * each and the islands, and answers with the library and files to write (a component that fails is
 * swapped for Figma's picture of it) and a score per component, by its Figma node id. When none is
 * plugged in, or `ready` says there is no window to draw in, no PNG is asked of Figma.
 */
export type FigmaScore = {
  ready(): boolean;
  run(input: {
    library: LibraryFile;
    files: Map<string, Uint8Array | string>;
    /** The library's whole folder to draw from: `files`, with the components it already held. */
    folder: ReadonlyMap<string, Uint8Array | string>;
    nodes: FigmaNodes;
    pngs: ReadonlyMap<string, Uint8Array>;
    svgs: Readonly<Record<string, string>>;
    islands: ReadonlySet<string>;
    /** The fonts Realm carries that the library's text uses: written with it, as the import does. */
    fonts: readonly CarriedFont[];
    signal: AbortSignal;
    progress(done: number, total: number): void;
  }): Promise<{ library: LibraryFile; files: Map<string, Uint8Array | string>; scores: ReadonlyMap<string, NonNullable<FigmaReport["score"]>> }>;
};

/** The one notice an import gives when its components could not be checked. */
export const NOT_CHECKED = "Realm could not check these components against Figma's pictures, because there is no window to draw them in. They come in as converted.";

/** Thrown by a score whose window went away while it ran: the import goes on with the library as converted. */
export class NotChecked extends Error {}

export type FigmaImportsDeps = {
  home: string;
  secrets: SecretStore;
  boards: Pick<BoardService, "folder" | "read" | "apply" | "writeAssets">;
  publish(job: FigmaJob): void;
  fonts?: Fonts;
  score?: FigmaScore;
  /** Tests and live checks only: a made-up Figma, and how its pictures may be fetched. */
  api?: string;
  pictures?: Pick<PictureOptions, "protocols" | "allowAddress">;
  /** Tests only: runs once the new library is written beside the old, before it is renamed into place. */
  beforeSwap?: (staged: string) => Promise<void>;
  now?: () => number;
};

type Job = FigmaJob & { abort: AbortController; dir: string; committing: boolean; token: string; ended: Promise<FigmaJob>; end: (j: FigmaJob) => void };
type Link = { key: string; node: string | null };

/** How many pictures are fetched at once. */
const PICTURES_AT_ONCE = 16;
/** How long a look's reading of a file stands in for an import's, so an import right after it calls Figma once less. */
const LOOK_KEPT_MS = 10 * 60_000;
/** The gap between what a board already holds and the screens an import places. */
const GAP = 160;

/**
 * Figma files onto boards: the token, the look at a link, and the import job. The token is read from
 * the secret store only for a call, handed only to `FigmaClient`, and never answered, logged or kept
 * anywhere else: not in an error, an event, a board or a library.
 */
export class FigmaImports {
  private readonly jobs = new Map<string, Job>();
  private readonly latest = new Map<string, Job>();
  private readonly looked = new Map<string, { at: number; name: string; version: string | null }>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly fonts: Fonts;
  private readonly now: () => number;

  constructor(private readonly d: FigmaImportsDeps) {
    this.fonts = d.fonts ?? new Fonts();
    this.now = d.now ?? Date.now;
  }

  /* ── The token ─────────────────────────────────────────────────────────────────────────────────── */

  async status(): Promise<FigmaStatus> {
    if (!(await this.d.secrets.has(FIGMA_TOKEN_SERVICE))) return { connected: false, handle: null };
    return { connected: true, handle: await this.handle() };
  }

  /** Checks the token with Figma, then keeps it. Says plainly what is wrong when Figma refuses it. */
  async connect(token: string): Promise<FigmaStatus> {
    const client = this.client(token);
    try {
      await client.probe("file");
      await client.probe("library");
    } catch (e) {
      throw asRpc(e, token);
    }
    // The handle needs `current_user:read`, which an import does not: a token without it is still kept.
    const me = await client.me().catch(() => null);
    await this.d.secrets.set(FIGMA_TOKEN_SERVICE, token);
    await writeFile(this.handleFile(), `${JSON.stringify({ handle: me?.handle || null })}\n`, { mode: 0o600 });
    return { connected: true, handle: me?.handle || null };
  }

  async disconnect(): Promise<FigmaStatus> {
    await this.d.secrets.delete(FIGMA_TOKEN_SERVICE);
    await rm(this.handleFile(), { force: true });
    return { connected: false, handle: null };
  }

  private handleFile(): string { return join(this.d.home, "figma.json"); }

  private async handle(): Promise<string | null> {
    try {
      const { handle } = JSON.parse(await readFile(this.handleFile(), "utf8")) as { handle?: unknown };
      return typeof handle === "string" && handle ? handle : null;
    } catch { return null; }
  }

  private async token(): Promise<string> {
    const token = await this.d.secrets.get(FIGMA_TOKEN_SERVICE);
    if (!token) throw new RpcError("FIGMA_NOT_CONNECTED", "Connect Figma first: paste a personal access token in the import sheet.");
    return token;
  }

  private client(token: string, o: { signal?: AbortSignal; onWait?: (until: number) => void } = {}): FigmaClient {
    return new FigmaClient({ token, base: this.d.api, now: this.now, ...o });
  }

  /* ── Look ──────────────────────────────────────────────────────────────────────────────────────── */

  /** The file a link names, its pages and what a person can pick on each, from one `files?depth=2`. */
  async look(raw: string): Promise<FigmaLookResult> {
    const link = readLink(raw);
    const token = await this.token();
    void this.fonts.families();
    let file: FigmaFile;
    try {
      file = await this.client(token).file(link.key, 2);
    } catch (e) {
      throw asRpc(e, token);
    }
    const version = typeof file.version === "string" ? file.version : null;
    this.looked.set(link.key, { at: this.now(), name: String(file.name ?? ""), version });
    const pages = (file.document?.children ?? []).map((page) => ({
      id: page.id,
      name: String(page.name ?? ""),
      picks: (page.children ?? []).flatMap((n): FigmaPick[] => {
        const kind = n.type === "COMPONENT_SET" ? "component_set" : n.type === "COMPONENT" ? "component" : n.type === "FRAME" ? "frame" : null;
        if (!kind || !FigmaNodeIdSchema.safeParse(n.id).success) return [];
        const box = n.absoluteBoundingBox;
        return [{ id: n.id, name: String(n.name ?? ""), kind, width: box?.width ?? null, height: box?.height ?? null }];
      }),
    }));
    let linked: FigmaPick | null = null;
    if (link.node) {
      linked = pages.flatMap((p) => p.picks).find((p) => p.id === link.node) ?? null;
      if (!linked) {
        const set = file.componentSets?.[link.node];
        const component = file.components?.[link.node];
        linked = {
          id: link.node, name: String(set?.name ?? component?.name ?? "The linked layer"),
          kind: set ? "component_set" : component ? "component" : "frame", width: null, height: null,
        };
      }
      for (const p of pages) p.picks.sort((a, b) => Number(b.id === link.node) - Number(a.id === link.node));
    }
    return { file: { key: link.key, name: String(file.name ?? ""), version, lastModified: typeof file.lastModified === "string" ? file.lastModified : null }, linked, pages };
  }

  /* ── Import ────────────────────────────────────────────────────────────────────────────────────── */

  /** Starts an import into a board and answers at once with its job. One import per board at a time. */
  async start(p: { spaceId: string; board: string; link: string; nodes: string[]; keep: "board" | "mine"; replace?: string[] }): Promise<{ job: string }> {
    const link = readLink(p.link);
    const token = await this.token();
    const dir = await this.d.boards.folder(p.spaceId, p.board);
    if ([...this.jobs.values()].some((j) => j.dir === dir)) throw new RpcError("BUSY", "An import into this board is already running.");
    let end!: (j: FigmaJob) => void;
    const ended = new Promise<FigmaJob>((r) => { end = r; });
    const job: Job = {
      job: randomBytes(6).toString("hex"), spaceId: p.spaceId, board: p.board, state: "running", step: "Reading the file", done: 0, total: 0,
      waitUntil: null, result: null, error: null, abort: new AbortController(), dir, committing: false, token, ended, end,
    };
    this.jobs.set(job.job, job);
    this.latest.set(dir, job);
    this.publish(job);
    void this.run(job, link, [...new Set(p.nodes)], p.keep, new Set(p.replace)).then(
      (result) => this.finish(job, { state: "done", step: "Done", result }),
      (e: unknown) => this.finish(job, job.abort.signal.aborted && !job.committing
        ? { state: "cancelled", step: "Cancelled", error: null }
        : { state: "failed", step: "Failed", error: hide(errorText(e), token) }),
    );
    return { job: job.job };
  }

  /**
   * Get the latest from Figma for a library on a board, or for one screen card. Asks Figma for the
   * file's version first, in one call: when every part is up to date with it, nothing is started
   * and `since` says when it was made. The library's own version is not enough: an import of one
   * frame or one component moves it on for the rest. Otherwise imports again exactly the nodes the library's components
   * and the board's screens from that file came from (only the card's frame, for a card), into the
   * place the library is kept, and answers with the job.
   */
  async refresh(p: { spaceId: string; board: string; library?: string; card?: string }): Promise<FigmaRefreshResult> {
    if ((p.library === undefined) === (p.card === undefined)) throw new RpcError("BAD_PARAMS", "Name a library or a card to get the latest of.");
    const state = await this.d.boards.read(p.spaceId, p.board);
    const fromFigma = (l: BoardLibrary): string | null => {
      const source = l.source as { kind: string; file?: unknown };
      return source.kind === "figma" && typeof source.file === "string" ? source.file : null;
    };
    let key: string;
    let card: BoardCard | undefined;
    if (p.card) {
      card = state.doc.cards.find((c) => c.id === p.card);
      if (!card?.figma) throw new RpcError("NOT_FROM_FIGMA", "That card did not come from Figma.");
      key = card.figma.file;
    } else {
      const listed = state.doc.libraries.find((l) => l.id === p.library);
      const file = listed ? fromFigma(listed) : null;
      if (!file) throw new RpcError("NOT_FROM_FIGMA", "That library did not come from Figma.");
      key = file;
    }
    if (!FigmaFileKeySchema.safeParse(key).success) throw new RpcError("BAD_LINK", "The Figma file this came from has a key Figma does not make.");
    const keep = state.doc.libraries.find((l) => fromFigma(l) === key)?.license.scope === USER_IMPORT ? "mine" : "board";
    const parent = keep === "mine" ? importedLibrariesDir(this.d.home) : join(await this.d.boards.folder(p.spaceId, p.board), "libraries");
    const root = await realpath(parent).catch(() => null);
    const before = root ? await figmaLibraryOf(root, key) : null;
    const parts: { node?: string; version?: string | null }[] = (card ? [card.figma!] : [
      ...(before?.file.components ?? []).map(refOf),
      ...state.doc.cards.flatMap((c) => (c.figma?.file === key ? [c.figma] : [])),
    ]).filter((f) => FigmaNodeIdSchema.safeParse(f.node).success);
    const nodes = [...new Set(parts.map((f) => f.node!))];
    if (!nodes.length) throw new RpcError("NOTHING_FROM_FIGMA", "Nothing on this board came from that Figma file's components or frames.");

    const token = await this.token();
    let file: FigmaFile;
    try {
      file = await this.client(token).file(key, 1);
    } catch (e) {
      throw asRpc(e, token);
    }
    const version = typeof file.version === "string" ? file.version : null;
    if (version !== null && parts.every((f) => f.version === version)) {
      const since = typeof file.lastModified === "string" ? file.lastModified : (before?.file.source as { importedAt?: unknown } | undefined)?.importedAt;
      return { job: null, since: typeof since === "string" ? since : null };
    }
    // The import goes on from this reading of the file, so it asks Figma for it no second time.
    this.looked.set(key, { at: this.now(), name: String(file.name ?? ""), version });
    const { job } = await this.start({ spaceId: p.spaceId, board: p.board, link: `https://www.figma.com/design/${key}/`, nodes, keep });
    return { job, since: null };
  }

  /** The job once it has ended: done, failed or cancelled. */
  async ended(id: string): Promise<FigmaJob | null> {
    const job = this.jobs.get(id) ?? [...this.latest.values()].find((j) => j.job === id);
    return job ? job.ended : null;
  }

  async job(spaceId: string, board: string): Promise<FigmaJob | null> {
    const job = this.latest.get(await this.d.boards.folder(spaceId, board));
    return job ? view(job) : null;
  }

  /** Stops a job before it writes anything. Once it is writing, it finishes. */
  cancel(id: string): { cancelled: boolean } {
    const job = this.jobs.get(id);
    if (!job || job.committing) return { cancelled: false };
    job.abort.abort();
    return { cancelled: true };
  }

  close(): void {
    for (const job of this.jobs.values()) if (!job.committing) job.abort.abort();
  }

  private publish(job: Job): void { this.d.publish(view(job)); }

  /** Says nothing about a job that has ended: a picture still on its way when another failed lands after it. */
  private update(job: Job, change: Partial<FigmaJob>): void {
    if (!this.jobs.has(job.job)) return;
    Object.assign(job, { state: "running", waitUntil: null }, change);
    this.publish(job);
  }

  private finish(job: Job, change: Partial<FigmaJob>): void {
    this.jobs.delete(job.job);
    Object.assign(job, { waitUntil: null, done: 0, total: 0 }, change);
    job.token = "";
    this.publish(job);
    job.end(view(job));
  }

  private async run(job: Job, link: Link, ids: string[], keep: "board" | "mine", replace: ReadonlySet<string>): Promise<FigmaImportResult> {
    const signal = job.abort.signal;
    const client = this.client(job.token, {
      signal,
      onWait: (until) => this.update(job, { state: "waiting", step: `Figma asked Realm to wait. Going on at ${clock(until)}.`, waitUntil: until }),
    });
    const fonts = this.fonts.families();
    const looked = this.looked.get(link.key);
    // The file's name and version and the nodes' trees need nothing of each other, so they are asked for together.
    const [meta, nodes] = await Promise.all([
      looked && this.now() - looked.at < LOOK_KEPT_MS ? looked : client.file(link.key, 1).then((f) => ({
        name: String(f.name ?? ""), version: typeof f.version === "string" ? f.version : null,
      })),
      client.nodes(link.key, ids),
    ]);
    const missing = ids.filter((id) => !nodes[id]?.document);
    const docs = ids.map((id) => nodes[id]?.document).filter((n): n is FigmaNode => !!n);
    const components = docs.filter((n) => n.type === "COMPONENT_SET" || n.type === "COMPONENT").length;
    if (!this.fonts.ready) this.update(job, { step: "Checking which fonts are installed" });
    const families = await fonts;
    const frames = docs.length - components;
    const reading = [components && count(components, "component"), frames && count(frames, "frame")].filter(Boolean).join(" and ");
    this.update(job, { step: `Reading ${reading || "the file"}` });
    const islands = islandsOf(nodes, families);
    const refs = imageRefsIn(docs);
    const score = this.d.score?.ready() ? this.d.score : null;
    const variants = score ? docs.flatMap((n) => (n.type === "COMPONENT_SET" ? (n.children ?? []).filter((c) => c.type === "COMPONENT") : n.type === "COMPONENT" ? [n] : [])).map((n) => n.id) : [];
    // Where Figma put each kind of picture: three lists that need nothing of each other, asked for side by side.
    const none: Readonly<Record<string, string | null>> = {};
    const [svgUrls, fillUrls, pngUrls] = await Promise.all([
      islands.length ? client.images(link.key, islands, "svg") : none,
      refs.size ? client.imageFills(link.key) : none,
      variants.length ? client.images(link.key, variants, "png", 2) : none,
    ]);
    const wanted: { id: string; url: string; kind: PictureKind; into: "svg" | "fill" | "png" }[] = [
      ...Object.entries(svgUrls).filter(([, u]) => u).map(([id, url]) => ({ id, url: url!, kind: "svg" as const, into: "svg" as const })),
      ...[...refs].filter((r) => fillUrls[r]).map((id) => ({ id, url: fillUrls[id]!, kind: "image" as const, into: "fill" as const })),
      ...Object.entries(pngUrls).filter(([, u]) => u).map(([id, url]) => ({ id, url: url!, kind: "png" as const, into: "png" as const })),
    ];
    const svgs: Record<string, string> = {};
    const images: Record<string, Uint8Array> = {};
    const pngs = new Map<string, Uint8Array>();
    let fetched = 0;
    this.update(job, { step: "Drawing pictures", done: 0, total: wanted.length });
    await inBatches(wanted, PICTURES_AT_ONCE, async (w) => {
      const bytes = await fetchPicture(w.url, w.kind, { signal, ...this.d.pictures });
      if (w.into === "svg") svgs[w.id] = Buffer.from(bytes).toString("utf8");
      else if (w.into === "fill") images[w.id] = bytes;
      else pngs.set(w.id, bytes);
      this.update(job, { step: "Drawing pictures", done: ++fetched, total: wanted.length });
    });

    if (signal.aborted) throw new FigmaError("CANCELLED", "The import was cancelled.");
    this.update(job, { step: "Writing the library", done: 0, total: 0 });
    const parent = keep === "mine" ? importedLibrariesDir(this.d.home) : join(job.dir, "libraries");
    const license = keep === "mine" ? { id: "figma-import", scope: USER_IMPORT } : { id: "figma-import", scope: "board" };
    const written = await this.locked(parent, async () => {
      const root = await libraryParent(parent, keep === "board" ? job.dir : null);
      const before = await figmaLibraryOf(root, link.key);
      const id = before?.file.id ?? await freeId(root, meta.name);
      if (keep === "board" && (await this.d.boards.read(job.spaceId, job.board)).doc.libraries.some((l) => l.id === id && l.license.scope === USER_IMPORT)) {
        throw new RpcError("USER_IMPORT", "This board already uses this file's library from this Mac only. Import it as yours instead.");
      }
      let converted = convertFigma({
        nodes, svgs, images, fonts: families,
        library: { id, name: meta.name || "Figma", license, fileKey: link.key, version: meta.version ?? undefined },
        previous: before ? previousOf(before.file) : undefined,
        taken: before ? await ownNames(before) : undefined,
      });
      // Figma's own name, emoji and path and all, is what the Library shows; the made name stays the id.
      for (const c of converted.library.components) {
        const ref = refOf(c);
        const name = ref.node ? figmaNameOf(nodes, ref.node, c.name) : undefined;
        if (name) (ref as { name?: string }).name = name;
      }
      let scores: ReadonlyMap<string, NonNullable<FigmaReport["score"]>> = new Map();
      const checking = converted.library.components.length;
      let checked = false;
      if (score && checking) {
        const step = (done: number) => this.update(job, { step: "Checking components against Figma", done, total: checking });
        step(0);
        const scored = await score.run({
          library: converted.library, files: converted.files, nodes, pngs, svgs, islands: new Set(islands), signal,
          folder: before ? await withEarlier(converted, before) : converted.files,
          fonts: fontsFor(converted.reports.filter((r) => r.kind === "component"), before), progress: (done) => step(done),
        }).catch((e: unknown) => {
          if (e instanceof NotChecked && !signal.aborted) return null;
          throw e;
        });
        if (scored) {
          converted = { ...converted, library: scored.library, files: scored.files };
          const detailed = new Map(scored.scores);
          for (const c of scored.library.components) {
            const node = refOf(c).node;
            const detail = pictureDetail(c);
            if (node && detail && detailed.get(node)?.kind === "picture") detailed.set(node, { ...detailed.get(node)!, ...detail });
          }
          scores = detailed;
          checked = true;
        }
        this.update(job, { step: "Writing the library", done: 0, total: 0 });
      }
      const merged = await merge(converted, before, ids, missing, replace, this.now());
      if (this.d.score && checking && !checked) merged.notices.push(NOT_CHECKED);
      // Figma gives no picture of some components (one that is all hidden, say), and those go unscored.
      const unscored = checked ? merged.reports.filter((x) => x.kind === "component" && x.outcome !== "kept" && x.outcome !== "gone" && !scores.has(x.node)).map((x) => x.name) : [];
      if (unscored.length) merged.notices.push(`Figma gave no picture of ${andList(unscored)}, so Realm could not check ${unscored.length === 1 ? "it" : "them"} against Figma.`);
      if (signal.aborted) throw new FigmaError("CANCELLED", "The import was cancelled.");
      job.committing = true;
      await stageAndSwap(root, id, merged.files, before && { dir: before.dir, without: merged.replaced }, this.d.beforeSwap);
      return { id, library: merged.library, reports: merged.reports.map((r) => ({ ...r, ...(scores.get(r.node) ? { score: scores.get(r.node)! } : {}) })), notices: merged.notices, screens: converted.screens, screenReports: converted.reports.filter((r) => r.kind === "screen") };
    });

    const listed: BoardLibrary = { id: written.id, name: written.library.name, source: written.library.source, license: written.library.license };
    const state = await this.d.boards.read(job.spaceId, job.board);
    const libraries = state.doc.libraries.filter((l) => l.id !== listed.id).concat(listed);
    if (JSON.stringify(libraries) !== JSON.stringify(state.doc.libraries)) await this.d.boards.apply(job.spaceId, job.board, { op: "board.set", libraries }, "you");

    const placed = await this.placeScreens(job, link.key, meta.version, written.screens, written.screenReports, state, missing, replace);
    const notices = written.notices.filter((n) => !placed.gone.some((r) => n === goneLayer(r.node)));
    const named = [...written.reports, ...placed.reports].map((r) => {
      const figmaName = figmaNameOf(nodes, r.node, r.name);
      return figmaName ? { ...r, figmaName } : r;
    });
    const reports = withHidden(named, nodes, svgs);
    return { library: { id: written.id, name: written.library.name, keep }, cards: placed.cards, undo: placed.undo, reports, notices, calls: client.calls };
  }

  /**
   * The screens onto the board. A frame whose card is on the board (found by the file and node on its
   * `figma`) is updated where it stands: its body and size, and its title unless it was renamed here,
   * with its id, place, comments, arrows and section left as they are. That happens only while the
   * card's body is still what the last import wrote, or the frame is in `replace`; otherwise the card is
   * kept and reported. Every other frame becomes a new card, placed to the right of what the board holds.
   * A card in the bin is not on the board, so its frame comes in as a new one. A frame asked for that
   * Figma no longer has keeps its card, and is reported. The ops are sent in order and taken back as one.
   */
  private async placeScreens(
    job: Job, file: string, version: string | null, screens: readonly ConvertResult["screens"][number][], screenReports: readonly ConvertReport[],
    state: Awaited<ReturnType<BoardService["read"]>>, missing: readonly string[], replace: ReadonlySet<string>,
  ): Promise<{ cards: string[]; undo: BoardOp[]; reports: FigmaReport[]; gone: FigmaReport[] }> {
    const here = new Map<string, BoardCard>();
    for (const c of state.doc.cards) if (c.kind === "screen" && c.figma?.file === file && !here.has(c.figma.node)) here.set(c.figma.node, c);
    // A card kept as it was changed here is not up to date: Get the latest asks again, and offers Figma's again.
    const upToDate = async (c: BoardCard) => {
      if (c.figma!.version !== version) await this.d.boards.apply(job.spaceId, job.board, { op: "card.set", id: c.id, fields: { figma: { ...c.figma!, version } } }, "you");
    };
    const gone: FigmaReport[] = [];
    for (const node of missing) {
      const c = here.get(node);
      if (!c) continue;
      await upToDate(c);
      gone.push({ ...emptyReport(c.title, node), kind: "screen", outcome: "gone" });
    }
    if (!screens.length) return { cards: [], undo: [], reports: gone, gone };

    this.update(job, { step: `Placing ${count(screens.length, "screen")}` });
    const assets = new Map<string, Uint8Array | string>();
    const fontsUsed = new Set(screenReports.flatMap((r) => r.fontsUsed));
    const carried = carriedFonts().filter((f) => fontsUsed.has(f.family));
    for (const font of carried) assets.set(`assets/fonts/${font.name}`, await readFile(font.file));
    for (const s of screens) for (const [rel, bytes] of s.assets) assets.set(rel, bytes);
    if (assets.size) await this.d.boards.writeAssets(job.spaceId, job.board, assets);

    const { spaceId, board } = job;
    const bodies = new Map((await this.d.boards.read(spaceId, board, [...here.values()].map((c) => c.id))).bodies.map((b) => [b.id, b]));
    const undo: BoardOp[] = [];
    const cards: string[] = [];
    const outcomes = new Map<string, FigmaReport["outcome"]>();
    const fresh: { s: ConvertResult["screens"][number]; body: string }[] = [];
    for (const s of screens) {
      const body = withFonts(s.html, carried, (f) => `assets/fonts/${f.name}`);
      const card = here.get(s.node);
      if (!card) { fresh.push({ s, body }); continue; }
      const now = bodies.get(card.id);
      if (!now || (now.hash !== card.figma!.hash && !replace.has(s.node))) { outcomes.set(s.node, "kept"); continue; }
      const w = Math.max(1, s.width), h = Math.max(1, s.height);
      // A title the person changed here stays theirs; one still as the last import named it follows Figma.
      const title = card.figma!.name !== undefined && card.title === card.figma!.name ? s.title : card.title;
      if (now.text === body && card.w === w && card.h === h && card.title === title) { await upToDate(card); outcomes.set(s.node, "unchanged"); continue; }
      if (now.text !== body) {
        const r = await this.d.boards.apply(spaceId, board, { op: "card.body", id: card.id, text: body, baseHash: now.hash }, "you");
        // Changed here while the import ran: kept, as one changed before it.
        if (r.conflict) { outcomes.set(s.node, "kept"); continue; }
        if (r.inverse) undo.push(r.inverse);
      }
      const r = await this.d.boards.apply(spaceId, board, {
        op: "card.set", id: card.id, fields: { w, h, title, figma: { file, node: s.node, version, hash: hashText(body), name: s.title } },
      }, "you");
      if (r.inverse) undo.push(r.inverse);
      cards.push(card.id);
      outcomes.set(s.node, "updated");
    }
    if (fresh.length) {
      const at = place(fresh.map((f) => f.s), state.doc.cards);
      const answer = await this.d.boards.apply(spaceId, board, {
        op: "card.add",
        cards: fresh.map(({ s, body }, i) => ({
          card: { kind: "screen", title: s.title, ...at[i]!, z: 0, by: "you", rev: 1, figma: { file, node: s.node, version, hash: hashText(body), name: s.title } },
          body,
        })),
      }, "you");
      cards.push(...answer.cards);
      if (answer.inverse) undo.push(answer.inverse);
    }
    const reports = screenReports.map((r) => toReport(r, outcomes.get(r.node) ?? "added"));
    return { cards, undo, reports: [...reports, ...gone], gone };
  }

  /** One writer at a time into a libraries folder, so two imports never pick one id or swap one folder. */
  private locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(key) ?? Promise.resolve()).then(fn, fn);
    this.locks.set(key, run.catch(() => {}));
    return run;
  }
}

/* ── Links ─────────────────────────────────────────────────────────────────────────────────────── */

/** A Figma design file's key and the node its link points at, or a refusal saying what is wrong with the link. */
export function readLink(raw: string): Link {
  const f = figmaLink(raw);
  if (!f) throw new RpcError("BAD_LINK", "That is not a link to a Figma file.");
  const parts = new URL(f.url).pathname.split("/").filter(Boolean);
  if (parts[0] === "proto") throw new RpcError("BAD_LINK", "That is a prototype link. Open the design file in Figma and copy its link instead.");
  if (parts[0] === "board" || parts[0] === "slides" || parts[0] === "deck") throw new RpcError("BAD_LINK", "That link is not to a design file. Realm imports from Figma design files.");
  if (parts.includes("branch")) throw new RpcError("BAD_LINK", "That is a link to a branch. Realm imports from the main file: open it in Figma and copy its link.");
  if (!FigmaFileKeySchema.safeParse(f.key).success) throw new RpcError("BAD_LINK", "That link's file key is not one Figma makes.");
  if (f.nodeId !== null && !FigmaNodeIdSchema.safeParse(f.nodeId).success) throw new RpcError("BAD_LINK", "That link's node-id is not one Figma makes.");
  return { key: f.key, node: f.nodeId };
}

/* ── The library on disk ───────────────────────────────────────────────────────────────────────── */

type Before = { dir: string; file: LibraryFile; styles: string | null };
/** `replaced`: the files an earlier import wrote that this one's take the place of. */
type Merged = { library: LibraryFile; files: Map<string, Uint8Array | string>; replaced: Set<string>; reports: FigmaReport[]; notices: string[] };
type LibraryComponent = LibraryFile["components"][number];
type Ref = { node?: string; key?: string; hash?: string; css?: string; cls?: string; entry?: string; version?: string | null; props?: Record<string, string>; swaps?: Record<string, string> };

/** The libraries folder, made if need be, links resolved; for a board's, refused when it leads out of the board. */
async function libraryParent(parent: string, board: string | null): Promise<string> {
  await mkdir(parent, { recursive: true });
  const root = await realpath(parent);
  if (board && !within(board, root)) throw new RpcError("BAD_PATH", "The board's libraries folder leads out of the board.");
  return root;
}

/** The library an earlier import of this file wrote into `root`, found by the file key in its source. */
async function figmaLibraryOf(root: string, key: string): Promise<Before | null> {
  for (const name of (await readdir(root).catch(() => [] as string[])).sort()) {
    if (!BoardSlugSchema.safeParse(name).success) continue;
    const dir = await realpath(join(root, name)).catch(() => null);
    if (!dir || !within(root, dir)) continue;
    const json = await insideFolder(dir, "library.json");
    if (!json) continue;
    let parsed;
    try { parsed = LibraryFileSchema.safeParse(JSON.parse(await readFile(json, "utf8"))); } catch { continue; }
    if (!parsed.success || parsed.data.id !== name) continue;
    const source = parsed.data.source as { kind: string; file?: unknown };
    if (source.kind !== "figma" || source.file !== key) continue;
    const css = await insideFolder(dir, "styles.css");
    return { dir, file: parsed.data, styles: css ? await readFile(css, "utf8") : null };
  }
  return null;
}

/** A new library's id from the file's name: one no folder in `root` has. */
async function freeId(root: string, name: string): Promise<string> {
  const taken = new Set((await readdir(root).catch(() => [] as string[])).map((n) => n.toLowerCase()));
  const stem = slug(name, "figma", 40);
  for (let n = 1; ; n++) {
    const id = n === 1 ? stem : `${stem}-${n}`;
    if (!taken.has(id)) return id;
  }
}

const refOf = (x: object): Ref => {
  const figma = (x as { figma?: unknown }).figma;
  return figma && typeof figma === "object" ? figma as Ref : {};
};

/** What the earlier import named each component, for the converter to keep. */
function previousOf(file: LibraryFile): Record<string, PreviousComponent> {
  const out: Record<string, PreviousComponent> = {};
  for (const c of file.components) {
    const ref = refOf(c);
    if (!ref.key || out[ref.key]) continue;
    const files: Record<string, string> = {};
    const variants: Record<string, { props: Record<string, string>; swaps: Record<string, string> }> = {};
    for (const v of c.variants) {
      const { key, swaps } = refOf(v);
      if (!key || files[key]) continue;
      files[key] = v.file;
      variants[key] = { props: v.props, swaps: swaps ?? {} };
    }
    out[ref.key] = { name: c.name, files, variants, props: ref.props && typeof ref.props === "object" ? ref.props : {}, ...(typeof ref.cls === "string" ? { cls: ref.cls } : {}) };
  }
  return out;
}

/** What a person or an agent named here themselves, for the converter to keep its new names off. */
async function ownNames(before: Before): Promise<{ components: string[]; files: string[]; classes: string[] }> {
  const imported = new Set(Object.values(previousOf(before.file)).flatMap((p) => Object.values(p.files)));
  return {
    components: [...before.file.components.filter((c) => !refOf(c).key).map((c) => c.name), ...ownSections(before).map(([name]) => name)],
    files: (await listFiles(before.dir, "c")).filter((f) => !imported.has(f)).map((f) => f.toLowerCase()),
    // Every class the library's components have: one this import does not bring again keeps its own.
    classes: before.file.components.map((c) => refOf(c).cls).filter((c): c is string => typeof c === "string"),
  };
}

const sha = (content: Uint8Array | string): string => createHash("sha256").update(content).digest("hex");

const CSS_MARK = /^\/\* (.+) \*\/$/gm;

/** styles.css by component: each part starts with the converter's `/* Name *\/` line. A name met twice is one part. */
function sections(css: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!css) return out;
  const marks = [...css.matchAll(CSS_MARK)];
  marks.forEach((m, i) => {
    const part = css.slice(m.index!, marks[i + 1]?.index ?? css.length).trimEnd();
    const first = out.get(m[1]!);
    out.set(m[1]!, first === undefined ? part : `${first}\n\n${part}`);
  });
  return out;
}

/** The parts of styles.css that are no component's: written here by a person or an agent. */
function ownSections(before: Before): [string, string][] {
  const names = new Set(before.file.components.map((c) => c.name));
  return [...sections(before.styles)].filter(([name]) => !names.has(name));
}

/** The fonts Realm carries that these reports' text uses, or that the library held already for a component not among them. */
function fontsFor(reports: readonly ConvertReport[], before: Before | null): CarriedFont[] {
  const used = new Set(reports.flatMap((r) => r.fontsUsed));
  return carriedFonts().filter((f) => used.has(f.family) || before?.styles?.includes(fontFace(f, `assets/${f.name}`)));
}

/**
 * The library's folder as this import's components are drawn from while they are checked: its own, and
 * what an earlier import wrote that it does not bring again, which one of them may nest.
 */
async function withEarlier(r: ConvertResult, before: Before): Promise<Map<string, Uint8Array | string>> {
  const files = new Map(r.files);
  const names = new Set(r.library.components.map((c) => c.name));
  const rest = before.file.components.filter((c) => !names.has(c.name));
  if (!rest.length) return files;
  for (const rel of [...rest.flatMap((c) => c.variants.map((v) => v.file)), ...await listFiles(before.dir, "assets")]) {
    const abs = files.has(rel) ? null : await insideFolder(before.dir, rel);
    if (abs) files.set(rel, await readFile(abs));
  }
  const css = sections(before.styles);
  files.set("styles.css", [r.files.get("styles.css"), ...rest.map((c) => css.get(c.name))].filter(Boolean).join("\n\n"));
  files.set("library.json", JSON.stringify({ ...r.library, components: [...r.library.components, ...rest] }));
  return files;
}

/** An earlier import's tokens with this one's laid over them, group by group. */
function withTokens(old: string, now: string): string {
  const out = JSON.parse(old) as Record<string, object>;
  for (const [group, tokens] of Object.entries(JSON.parse(now) as Record<string, object>)) out[group] = { ...out[group], ...tokens };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** What styles.css says before its first part, without the font faces an import puts there. */
function ownHead(css: string | null): string {
  if (!css) return "";
  const mark = css.search(CSS_MARK);
  let head = mark < 0 ? css : css.slice(0, mark);
  for (const f of carriedFonts()) head = head.replace(fontFace(f, `assets/${f.name}`), "");
  return head.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The new conversion laid over what an earlier import wrote. A component found again by its key is
 * updated in place, unless a person edited it here since (one of its files, its part of styles.css or
 * its entry in library.json no longer has the hash the import wrote): then it is kept as it is, and the
 * report says so. A component the import does not bring again is kept; one whose node was asked for and
 * Figma no longer has is reported as gone. One named in `replace` is written over with Figma's, edited
 * or not. Whatever else is in the folder is the owner's and stays: `stageAndSwap` carries over every
 * file that is neither in `files` nor in `replaced`.
 */
async function merge(r: ConvertResult, before: Before | null, asked: readonly string[], missing: readonly string[], replace: ReadonlySet<string>, now: number): Promise<Merged> {
  const files = new Map([...r.files].filter(([path]) => !path.startsWith("c/") && path !== "styles.css" && path !== "library.json" && path !== "tokens.json"));
  const fresh = sections(r.files.get("styles.css") as string | undefined ?? null);
  const old = sections(before?.styles ?? null);
  const oldByKey = new Map<string, LibraryComponent>();
  for (const c of before?.file.components ?? []) { const { key } = refOf(c); if (key && !oldByKey.has(key)) oldByKey.set(key, c); }
  const reports: FigmaReport[] = [];
  const notices: string[] = [];
  const components: LibraryComponent[] = [];
  const css: string[] = [];
  const reportOf = new Map(r.reports.filter((x) => x.kind === "component").map((x) => [x.node, x]));
  const used = new Set<LibraryComponent>();
  const replaced = new Set<string>();

  // Written by this import, so stamped with its hashes; a kept one keeps the hashes of the import that wrote it.
  const newlyWritten = new Set<string>();
  const carry = (c: LibraryComponent) => {
    components.push(c);
    const part = old.get(c.name);
    if (part) css.push(part);
  };

  for (const c of r.library.components) {
    const ref = refOf(c);
    const was = ref.key ? oldByKey.get(ref.key) : undefined;
    const report = reportOf.get(ref.node ?? "");
    if (was) {
      used.add(was);
      if (!replace.has(ref.node ?? "") && await editedHere(was, before!, old)) {
        carry(was);
        if (report) reports.push(toReport(report, "kept"));
        continue;
      }
      for (const v of was.variants) replaced.add(v.file);
    }
    for (const v of c.variants) files.set(v.file, r.files.get(v.file)!);
    components.push(c);
    newlyWritten.add(c.name);
    const part = fresh.get(c.name);
    if (part) css.push(part);
    // Taking Figma's writes over a change made here, so it is an update even when Figma's is as the last import wrote it.
    if (report) reports.push(toReport(report, !was ? "new" : !replace.has(ref.node ?? "") && sameAsBefore(c, was, part, r.files) ? "unchanged" : "updated"));
  }
  for (const c of before?.file.components ?? []) {
    const ref = refOf(c);
    if (used.has(c) || components.some((x) => x.name === c.name)) continue;
    carry(c);
    // Asked for, and not among what Figma gave back as a component: gone from Figma, and kept here.
    if (ref.node && asked.includes(ref.node) && !(ref.key && used.has(oldByKey.get(ref.key)!))) reports.push({ ...emptyReport(c.name, ref.node), outcome: "gone" });
  }
  for (const c of components) if (!newlyWritten.has(c.name)) for (const v of c.variants) replaced.delete(v.file);
  // A picture is named by its content, so one already there under the same name is the same or was edited here.
  for (const rel of before ? await listFiles(before.dir, "assets") : []) files.delete(rel);
  for (const id of missing) if (!reports.some((x) => x.node === id)) notices.push(goneLayer(id));

  const carried = fontsFor(r.reports, before);
  for (const font of carried) files.set(`assets/${font.name}`, await readFile(font.file));
  const head = carried.map((f) => fontFace(f, `assets/${f.name}`)).join("\n");
  // The owner's own head goes first, where an @import still counts.
  const own = before ? ownSections(before).map(([, part]) => part) : [];
  files.set("styles.css", `${[ownHead(before?.styles ?? null), head, ...css, ...own].filter(Boolean).join("\n\n")}\n`);

  const tokens = r.files.get("tokens.json");
  const oldTokens = before ? await insideFolder(before.dir, "tokens.json") : null;
  const oldTokensText = oldTokens ? await readFile(oldTokens, "utf8") : null;
  const tokensHash = (before?.file.source as { tokens?: unknown } | undefined)?.tokens;
  let tokensKept = false;
  if (oldTokensText !== null && tokensHash !== sha(oldTokensText)) {
    files.set("tokens.json", oldTokensText);
    tokensKept = true;
    notices.push("tokens.json was edited here since the last import, so Realm kept it as it is.");
  } else if (tokens !== undefined) {
    // A component this import does not bring again may be drawn from tokens it does not name.
    const partial = components.some((c) => !newlyWritten.has(c.name) && !used.has(c));
    files.set("tokens.json", partial && oldTokensText !== null ? withTokens(oldTokensText, tokens.toString()) : tokens);
  }

  // The version each part is up to date with, for Get the latest: a kept one's stays, one gone from Figma
  // has nothing newer. And the hashes of what this import wrote, so the next one can tell an edit here
  // from its own work.
  const version = (r.library.source as { version?: string }).version;
  const stamped = components.map((c) => !newlyWritten.has(c.name) ? (!used.has(c) && asked.includes(refOf(c).node ?? "") ? { ...c, figma: { ...refOf(c), version } } : c) : ({
    ...c,
    figma: { ...refOf(c), version, css: sha(css.find((p) => p.startsWith(`/* ${c.name} */`)) ?? ""), entry: entryHash(c) },
    variants: c.variants.map((v) => ({ ...v, figma: { ...refOf(v), hash: sha(files.get(v.file) ?? "") } })),
  }));
  const tokensOut = files.get("tokens.json");
  const library = LibraryFileSchema.parse({
    ...before?.file,
    ...r.library,
    source: {
      ...r.library.source, importedAt: new Date(now).toISOString(),
      ...(tokensOut !== undefined && !tokensKept ? { tokens: sha(tokensOut) } : tokensHash ? { tokens: tokensHash } : {}),
    },
    components: stamped,
  });
  files.set("library.json", `${JSON.stringify(library, null, 2)}\n`);
  return { library, files, replaced, reports, notices };
}

/** Whether a component brought in again is just what the last import wrote: its files, its part of styles.css and its entry. */
function sameAsBefore(c: LibraryComponent, was: LibraryComponent, part: string | undefined, files: ReadonlyMap<string, Uint8Array | string>): boolean {
  if (sha(part ?? "") !== refOf(was).css || entryHash(c) !== refOf(was).entry || c.variants.length !== was.variants.length) return false;
  return c.variants.every((v) => {
    const old = was.variants.find((o) => o.file === v.file);
    return old !== undefined && refOf(old).hash === sha(files.get(v.file) ?? "");
  });
}

/** A component's entry in library.json, without what an import stamps on it. */
function entryHash(c: LibraryComponent): string {
  const { figma: _, ...entry } = LibraryComponentSchema.parse(c);
  return sha(JSON.stringify({ ...entry, variants: entry.variants.map(({ figma: _ref, ...v }) => v) }));
}

/** Whether a person changed a component here since the import that wrote it: its entry, one of its files, or its part of styles.css. */
async function editedHere(c: LibraryComponent, before: Before, old: Map<string, string>): Promise<boolean> {
  const ref = refOf(c);
  if (ref.css !== undefined && sha(old.get(c.name) ?? "") !== ref.css) return true;
  if (ref.entry !== undefined && entryHash(c) !== ref.entry) return true;
  for (const v of c.variants) {
    const hash = refOf(v).hash;
    if (hash === undefined) continue;
    const abs = await insideFolder(before.dir, v.file);
    if (!abs || sha(await readFile(abs)) !== hash) return true;
  }
  return false;
}

async function listFiles(dir: string, sub: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string) => {
    for (const e of await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])) {
      const path = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(path);
      else if (e.isFile()) out.push(path);
    }
  };
  await walk(sub);
  return out;
}

/** A path the library may hold: plain names under its folder, never `..`, absolute or hidden. */
const SAFE_PATH = /^(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*$/i;

/**
 * Writes the library whole beside the old one, then renames it into place, so a reader sees the old
 * library or the new one and never half of either. Every file of the old one that is neither written
 * again nor `without` is copied across, links as links. The old folder goes only once the new one is in.
 */
async function stageAndSwap(root: string, id: string, files: ReadonlyMap<string, Uint8Array | string>, old: { dir: string; without: ReadonlySet<string> } | null, beforeSwap?: (staged: string) => Promise<void>): Promise<void> {
  BoardSlugSchema.parse(id);
  const target = join(root, id);
  const staged = join(root, `.${id}.importing-${randomBytes(4).toString("hex")}`);
  await mkdir(staged);
  try {
    for (const [rel, content] of files) {
      if (!SAFE_PATH.test(rel) || isAbsolute(rel) || rel.split("/").some((p) => p === "..")) throw new RpcError("BAD_PATH", `The import named a file Realm will not write: ${JSON.stringify(rel)}`);
      const abs = join(staged, rel);
      if (!within(staged, abs)) throw new RpcError("BAD_PATH", `The import named a file outside its library: ${JSON.stringify(rel)}`);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content, { flag: "wx" });
    }
    if (old) {
      await cp(old.dir, staged, {
        recursive: true, verbatimSymlinks: true, force: false,
        filter: (from) => { const rel = relative(old.dir, from).split(sep).join("/"); return !files.has(rel) && !old.without.has(rel); },
      });
    }
    await beforeSwap?.(staged);
  } catch (e) {
    await rm(staged, { recursive: true, force: true });
    throw e;
  }
  const replaced = join(root, `.${id}.replaced-${randomBytes(4).toString("hex")}`);
  const had = await rename(target, replaced).then(() => true, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return false;
    throw e;
  });
  try {
    await rename(staged, target);
  } catch (e) {
    if (had) await rename(replaced, target);
    await rm(staged, { recursive: true, force: true });
    throw e;
  }
  if (had) await rm(replaced, { recursive: true, force: true });
}

/* ── Screens ───────────────────────────────────────────────────────────────────────────────────── */

/**
 * Where each screen goes: laid out as the frames lie to each other in Figma, to the right of what the
 * board already holds, top-aligned with it.
 */
function place(screens: readonly ConvertResult["screens"][number][], cards: readonly { x: number; y: number; w: number; h: number }[]) {
  const minX = Math.min(...screens.map((s) => s.x));
  const minY = Math.min(...screens.map((s) => s.y));
  const left = cards.length ? Math.max(...cards.map((c) => c.x + c.w)) + GAP : 0;
  const top = cards.length ? Math.min(...cards.map((c) => c.y)) : 0;
  return screens.map((s) => ({ x: left + s.x - minX, y: top + s.y - minY, w: Math.max(1, s.width), h: Math.max(1, s.height) }));
}

function withFonts(html: string, fonts: readonly CarriedFont[], url: (f: CarriedFont) => string): string {
  if (!fonts.length || !html.startsWith("<style>\n")) return html;
  return `<style>\n${fonts.map((f) => fontFace(f, url(f))).join("\n")}\n${html.slice("<style>\n".length)}`;
}

/* ── Small parts ───────────────────────────────────────────────────────────────────────────────── */

function imageRefsIn(nodes: readonly FigmaNode[]): Set<string> {
  const out = new Set<string>();
  const visit = (n: FigmaNode) => {
    for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) if (p.type === "IMAGE" && p.imageRef && /^[a-f0-9]{8,64}$/i.test(p.imageRef)) out.add(p.imageRef);
    for (const c of n.children ?? []) visit(c);
  };
  nodes.forEach(visit);
  return out;
}

/** `size` at a time. The first to fail fails the whole, and nothing more is started. */
async function inBatches<T>(items: readonly T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    try { while (next < items.length) await fn(items[next++]!); } catch (e) { next = items.length; throw e; }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

const toReport = (r: ConvertReport, outcome: FigmaReport["outcome"]): FigmaReport => ({
  kind: r.kind, name: r.name, node: r.node, outcome, islands: r.islands, fontsUsed: r.fontsUsed, fontsMissing: r.fontsMissing,
  drawnOut: r.drawnOut, unlinked: r.unlinked, leftOut: r.leftOut,
});

const emptyReport = (name: string, node: string): Omit<FigmaReport, "outcome"> =>
  ({ kind: "component", name, node, islands: [], fontsUsed: [], fontsMissing: [], drawnOut: [], unlinked: [], leftOut: [] });

const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Button", "Button and Chip", "Button, Chip and Card". */
const andList = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const goneLayer = (id: string): string => `Figma has no layer ${id} in this file any more.`;

const clock = (at: number): string => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const view = (job: Job): FigmaJob => ({
  job: job.job, spaceId: job.spaceId, board: job.board, state: job.state, step: job.step, done: job.done, total: job.total,
  waitUntil: job.waitUntil, result: job.result, error: job.error,
});

/** Any text with the token taken out, should it ever be in it. */
const hide = (text: string, token: string): string => (token ? text.split(token).join("…") : text);

function errorText(e: unknown): string {
  if (e instanceof FigmaError || e instanceof RpcError) return e.message;
  return `Realm could not finish the import: ${(e as Error)?.message ?? String(e)}`;
}

function asRpc(e: unknown, token: string): Error {
  if (e instanceof FigmaError) return new RpcError(`FIGMA_${e.code}`, hide(e.message, token));
  if (e instanceof RpcError) return e;
  return new Error(hide((e as Error)?.message ?? String(e), token));
}
