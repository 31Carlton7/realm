import { WRITE_TOOL_NAMES, bareToolName, mediaCandidatesIn, writtenPathOf, type ArtifactKind } from "@realm/contracts";
import type { Block } from "../panes/session/transcript-model";
import type { DraftRun } from "../panes/session/draft-run";

/**
 * The media viewer, as data: what it is showing, who its prompter talks to, and where in that
 * session's transcript its own exchange begins.
 *
 * One viewer for every file the app shows — the transcript's pictures and players, a prompter's or a
 * sent message's attachments, the Library's tiles, the documents pane's home, a session's summary and
 * its file browser. They each used to open their own: a lightbox for media, a sheet for everything
 * else, and the same screenshot reached from two lists opened two different ways. A list decides
 * WHICH files and which one first; everything after that is this.
 */

/** Where a file came from, when the surface showing it knows. The Library's index carries all four;
 *  a transcript or a session summary knows the path and nothing else, and draws no provenance rather
 *  than a half-filled one. A file the person ADDED to the Library is the one that knows its kind and
 *  nothing else: no session holds it, so the other three are null and the kind is the whole answer. */
export type FileProvenance = {
  sessionId: string | null;
  /** The space the session was in when the row was indexed. `revealSession` prefers its own live
   *  answer — a session that has since been MOVED would otherwise send the user to the old space. */
  spaceId: string | null;
  sessionTitle: string | null;
  kind: ArtifactKind;
};

/**
 * One file the viewer can show. `mime` and `name` where the list that opened it knew them — the
 * prompter's chips carry the picker's — and derived from the path where it did not.
 *
 * Provenance and the documents pane's reach are the FILE's, not the viewer's: the Library's page is
 * files from many sessions, and walking it with → moves the prompter to whichever session made the
 * file now on show.
 */
export type ViewerFile = {
  path: string; mime?: string; name?: string;
  from?: FileProvenance | null;
  /** Whether the documents pane can open it, from a list that knows. The kind alone says so for the
   *  space's own checkout; the documents pane's home answers for files OUTSIDE the checkout it is
   *  rooted at, which no kind can make it reach. */
  inPane?: boolean;
};

export type MarkTool = "pen" | "highlighter" | "arrow" | "box" | "text";
export type MarkColour = "red" | "yellow" | "green" | "blue" | "white";
/** A mark drawn over a picture, in the picture's own pixels, so it stays where it was drawn at any
 *  zoom, and as wide as it looked when it was drawn. A pen or highlighter line is its points; an arrow
 *  runs from its first point to its last; a box spans them; text stands on its one point, `width`
 *  being its size. Absent, the tool is the pen and the colour red, which is what marks were before. */
export type Mark = { points: [number, number][]; width: number; tool?: MarkTool; colour?: MarkColour; text?: string };
/** `drawing` is the pen being down on the picture; the marks outlive it, so putting the pen away to
 *  zoom or to read the picture keeps what was drawn. `tool` and `colour` are what the next mark is. */
export type Marking = { path: string; natural: { w: number; h: number }; marks: Mark[]; drawing: boolean; tool?: MarkTool; colour?: MarkColour };

export type OpenViewerInput = {
  /** The file and its siblings — the strip it sat in, the message's other attachments, the Library's
   *  page — in the order the list shows them, so ←/→ walks them the way the eye just did. */
  files: readonly ViewerFile[];
  index?: number;
  /**
   * The session the viewer was opened from: the owner of the prompter docked under it, even for a
   * file another session made. It is the session on screen behind the viewer, so a question asked
   * here is one the person sees land when the viewer closes. A file's own provenance names its
   * session only when no session opened the viewer — the Library, a documents pane of its own.
   */
  sessionId?: string | null;
  /** Where a session is made on the first send when there is none to ask — a Library file whose
   *  session has since been deleted, a documents pane of its own. */
  spaceId?: string | null;
  /** Where the keyboard goes back to on close. The element that had focus when the viewer opened,
   *  when the caller does not know better. */
  opener?: HTMLElement | null;
};

export type ViewerState = {
  /** Which look this is: a new one each time the viewer is opened, so nothing of the last look's — its
   *  exchange, the files its answers already put on the stage — carries into the next. */
  look: number;
  files: ViewerFile[];
  index: number;
  /** The session the viewer was opened from, which every question goes to while it can be reached. */
  sessionId: string | null;
  /** The session a first send made, with nobody to ask: the owner from then on of every file whose
   *  own session is gone. */
  started: string | null;
  /** Whether `started` has been kept in its space's list. It is made unlisted, and false until the
   *  person saves it from the answer; a look that ends unsaved deletes it. */
  saved?: boolean;
  spaceId: string | null;
  /**
   * Where this viewer's own exchange begins in its session's transcript, or null before its first
   * send: the block count then, and the moment it went. The exchange starts at the first user
   * message past both — a session mid-turn when the question went out goes on writing ITS turn first,
   * and that is not this exchange's; and a transcript still loading when the question went has no
   * count to trust, where the clock still says which question came after it.
   */
  thread: { sessionId: string; from: number; at: number } | null;
  /** The viewed file the person took off the next message. It comes back on with the next file
   *  viewed, or once the message has gone — the default is that a question about a file carries it. */
  detached: string | null;
  /** Where the prompter's next question goes when the person chose it in the foot's picker: a session
   *  id, or "new" for a session the send makes. Absent or null leaves it to `ownerOf`'s order. */
  target?: string | null;
  /** How a session made on the first send will run — its agent and model, and the level, fast mode
   *  and permission set on the prompter's card — chosen in the viewer's own prompter while there is
   *  no session yet. Null takes the last agent used, as it comes. */
  pick: DraftRun | null;
  /** Marking up the file on show: what has been drawn on it so far, and the size of the picture it
   *  was drawn against. Null is not marking. The marks are the file's, so moving to another file puts
   *  them away. */
  marking: Marking | null;
  /** The picture an exchange wrote beside the one it was asked about, once it has: the zoom bar then
   *  offers the two as Original and v2. Absent before an answer wrote anything. */
  version?: { original: string; made: string };
  opener: HTMLElement | null;
};

/** The viewer prompter's draft and its extra files, in the store's per-session maps under a key of
 *  its own: `setDraft`, `attachFiles` and the attachment cap all apply to it unchanged, and the draft
 *  survives the viewer closing on a stray Escape the way a session's survives a pane remount. */
export const VIEWER_SLOT = "media-viewer";

/**
 * Whom the prompter asks about `file`, the first of these that can still be reached: the session the
 * viewer was opened from, the session that made the file, the session a first send made. Null is
 * nobody yet: the next send makes a session.
 */
export function ownerOf(v: Pick<ViewerState, "sessionId" | "started" | "target">, file: ViewerFile | undefined, reachable: (sessionId: string) => boolean): string | null {
  if (v.target === "new") return null;
  for (const id of [v.target, v.sessionId, file?.from?.sessionId, v.started]) if (id && reachable(id)) return id;
  return null;
}

/** Where this viewer's exchange starts in `blocks`: the first user message at or after `from`, sent
 *  no earlier than `at`, or -1 while the question has not landed (a send queued behind a turn). */
export function exchangeStart(blocks: readonly Block[], from: number, at = 0): number {
  for (let i = Math.max(0, from); i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === "user" && b.ts >= at) return i;
  }
  return -1;
}

/** An agent's path, absolute: a relative one is relative to where the agent was standing. `~/` stays
 *  as written — only main can expand it, and the media scheme does. */
function absolute(path: string, cwd: string | null): string | null {
  if (path.startsWith("/") || path.startsWith("~/")) return path;
  if (!cwd) return null;
  const rel = path.replace(/^(\.\/)+/, "");
  return rel ? `${cwd.replace(/\/+$/, "")}/${rel}` : null;
}

/**
 * The files an exchange produced, as candidates for main to confirm: every file a write tool wrote,
 * then every piece of media the answer pointed at, in the order they appeared.
 *
 * Both, because agents change a picture both ways: a script that writes `hero-warm.png` is a Bash
 * call the index cannot see, and is found by the answer naming it — the transcript's own media strip
 * reads the same prose the same way (`mediaCandidatesIn`). A Write that failed wrote nothing, and a
 * message still streaming may be half a path; neither is a candidate.
 */
export function exchangeResults(blocks: readonly Block[], cwd: string | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (p: string | null) => { if (p && !seen.has(p)) { seen.add(p); out.push(p); } };
  for (const b of blocks) {
    if (b.kind === "tool" && b.result && !b.result.isError && WRITE_TOOL_NAMES.has(bareToolName(b.name))) {
      const written = writtenPathOf(b.input);
      add(written && absolute(written, cwd));
    }
    if (b.kind === "assistant" && !b.streaming) for (const p of mediaCandidatesIn(b.text, cwd)) add(p);
  }
  return out;
}

/** What the viewer's exchange says in its turn card: the question, the answer so far, when it began
 *  and, once the turn has ended, when it finished. `step` is the call the agent is in the middle of. */
export type ExchangeBand = { ask: string; answer: string | null; startedAt: number; endedAt: number | null; step: string | null };

export function bandOf(blocks: readonly Block[], busy: boolean): ExchangeBand | null {
  const first = blocks[0];
  if (!first || first.kind !== "user") return null;
  let answer: string | null = null;
  let step: string | null = null;
  /** The file the last successful write left, which a finished turn card names (30-image-viewer: "Wrote wallpaper-01-v2.jpg"). */
  let wrote: string | null = null;
  for (const b of blocks) {
    if (b.kind === "assistant" && b.text.trim()) answer = b.text.trim();
    if (b.kind === "tool") {
      const written = writtenPathOf(b.input);
      step = b.result === null ? `${bareToolName(b.name)}${written ? ` ${written.split("/").pop()}` : ""}` : step;
      if (written && b.result && !b.result.isError && WRITE_TOOL_NAMES.has(bareToolName(b.name))) wrote = written.split("/").pop()!;
    }
  }
  const last = blocks[blocks.length - 1]!;
  return { ask: first.text, answer, startedAt: first.ts, endedAt: busy ? null : last.ts, step: busy ? step : wrote ? `Wrote ${wrote}` : null };
}
