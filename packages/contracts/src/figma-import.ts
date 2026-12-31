import { z } from "zod";
import { BoardOpSchema, BoardRefSchema, BoardSlugSchema, CardIdSchema } from "./canvas";
import { IdSchema } from "./ids";

/**
 * Bringing a Figma file onto a board through Figma's REST API (Boards K4). The token is sent once by
 * `canvas.figmaConnect` and kept in the server's secret store; nothing answers with it again.
 */

/** A file's key as Figma's links carry it. Checked before it goes into an address. */
export const FigmaFileKeySchema = z.string().regex(/^[A-Za-z0-9]{10,64}$/, "a Figma file key");
/** A node's id on a page, `12:408`. Only top-level picks are imported, never a layer inside an instance. */
export const FigmaNodeIdSchema = z.string().regex(/^\d{1,12}:\d{1,12}$/, "a Figma node id such as 12:408");

/** Whether a token is kept, and the handle of the account it belongs to when Figma gave it. */
export const FigmaStatusSchema = z.object({ connected: z.boolean(), handle: z.string().nullable() });
export type FigmaStatus = z.infer<typeof FigmaStatusSchema>;

export const FigmaConnectParamsSchema = z.object({ token: z.string().trim().min(1).max(512) });

/** A thing on a page a person can pick: a component set, a component outside a set, or a frame. */
export const FigmaPickSchema = z.object({
  id: FigmaNodeIdSchema,
  name: z.string(),
  kind: z.enum(["component_set", "component", "frame"]),
  width: z.number().nullable(),
  height: z.number().nullable(),
});
export type FigmaPick = z.infer<typeof FigmaPickSchema>;

export const FigmaLookParamsSchema = z.object({ link: z.string().trim().min(1).max(2048) });
export const FigmaLookResultSchema = z.object({
  file: z.object({ key: FigmaFileKeySchema, name: z.string(), version: z.string().nullable(), lastModified: z.string().nullable() }),
  /** The node the link points at, when it has one: listed first so the sheet can preselect it. */
  linked: FigmaPickSchema.nullable(),
  pages: z.array(z.object({ id: z.string(), name: z.string(), picks: z.array(FigmaPickSchema) })),
});
export type FigmaLookResult = z.infer<typeof FigmaLookResultSchema>;

/**
 * `keep`: `board` writes the library into the board's own `libraries/<id>/`, so it travels with the
 * board; `mine` writes it into Realm's home on this Mac (`libraries/<id>/`), where every board on this
 * Mac can use it and none carries it away.
 */
export const FigmaImportParamsSchema = BoardRefSchema.extend({
  link: z.string().trim().min(1).max(2048),
  nodes: z.array(FigmaNodeIdSchema).min(1).max(1000),
  keep: z.enum(["board", "mine"]),
  /** Components edited here since the last import that this one writes over with Figma's, by node id ("Take Figma's"). */
  replace: z.array(FigmaNodeIdSchema).max(1000).optional(),
});

/** What happened to one component or screen: the converter's report, and what this import did with it. */
export const FigmaReportSchema = z.object({
  kind: z.enum(["component", "screen"]),
  name: z.string(),
  node: z.string(),
  /**
   * A component `new`, or a screen `added`; `updated` in place; `unchanged`, brought in again just as it
   * was; `kept` because it was edited here since the last import; or `gone` from Figma and kept.
   */
  outcome: z.enum(["new", "updated", "unchanged", "kept", "gone", "added"]),
  islands: z.array(z.object({ node: z.string(), name: z.string(), reason: z.string() })),
  fontsUsed: z.array(z.string()),
  fontsMissing: z.array(z.string()),
  drawnOut: z.array(z.string()),
  unlinked: z.array(z.object({ node: z.string(), name: z.string(), reason: z.string() })),
  leftOut: z.array(z.string()),
  /** Set by the fidelity score when it runs: whether the component is drawn as Realm's own HTML or as Figma's picture. */
  score: z.object({
    kind: z.enum(["editable", "picture"]),
    why: z.string(),
    /** For a picture: how many of its variants did not match, of how many, and the one that differed most with what differed. */
    failed: z.number().int().optional(),
    variants: z.number().int().optional(),
    worst: z.object({ name: z.string(), what: z.string() }).optional(),
  }).passthrough().optional(),
  /** The name Figma gives it, emoji, path and all, where it differs from `name`, which ids and files are made from. */
  figmaName: z.string().optional(),
  /** Layers hidden in Figma that can be turned on here: Figma draws no picture of a hidden layer, so they are empty boxes. */
  hidden: z.array(z.object({ node: z.string(), name: z.string() })).optional(),
});
export type FigmaReport = z.infer<typeof FigmaReportSchema>;

export const FigmaImportResultSchema = z.object({
  library: z.object({ id: BoardSlugSchema, name: z.string(), keep: z.enum(["board", "mine"]) }),
  /** The screen cards added or updated, and the ops that take them all back as one step of ⌘Z, in the order they were sent. */
  cards: z.array(CardIdSchema),
  undo: z.array(BoardOpSchema),
  reports: z.array(FigmaReportSchema),
  /** Sentences about the library as a whole, such as a styles.css edited here that was kept. */
  notices: z.array(z.string()),
  calls: z.number().int(),
});
export type FigmaImportResult = z.infer<typeof FigmaImportResultSchema>;

/**
 * One import's progress. `step` is a sentence ("Reading 140 components"); `done` of `total` counts the
 * step's work where it has any. `waitUntil` is set while Figma asked Realm to wait. A finished job
 * carries its `result`; a failed one its `error`, a sentence that never holds the token.
 */
export const FigmaJobSchema = z.object({
  job: z.string(),
  spaceId: IdSchema,
  board: z.string(),
  state: z.enum(["running", "waiting", "done", "failed", "cancelled"]),
  step: z.string(),
  done: z.number().int(),
  total: z.number().int(),
  waitUntil: z.number().nullable(),
  result: FigmaImportResultSchema.nullable(),
  error: z.string().nullable(),
});
export type FigmaJob = z.infer<typeof FigmaJobSchema>;

/**
 * Get the latest from Figma: import again exactly what a library and the board's screens came from.
 * `library` names the board's library from Figma; `card` names one screen, and only its frame is asked
 * for. The file's version is asked first, in one call: when it is the one already here, nothing is
 * started and `since` says when that version was made.
 */
export const FigmaRefreshParamsSchema = BoardRefSchema.extend({ library: BoardSlugSchema.optional(), card: CardIdSchema.optional() });
export const FigmaRefreshResultSchema = z.object({ job: z.string().nullable(), since: z.string().nullable() });
export type FigmaRefreshResult = z.infer<typeof FigmaRefreshResultSchema>;

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "12 components and 3 screens", "1 screen", or "" for nothing. */
export function pickedPhrase(components: number, screens: number): string {
  return [components ? counted(components, "component") : "", screens ? counted(screens, "screen") : ""].filter(Boolean).join(" and ");
}

/**
 * A finished import in one line, the same in the sheet's Done and in the agent's answer. A first import
 * says what is on the board; one that found earlier work here says what was updated, what is new and
 * what was kept because it was changed here.
 */
export function figmaDoneLine(r: FigmaImportResult): string {
  const n = (kind: FigmaReport["kind"], ...outcomes: FigmaReport["outcome"][]) => r.reports.filter((x) => x.kind === kind && outcomes.includes(x.outcome)).length;
  const again = r.reports.some((x) => x.outcome !== "new" && x.outcome !== "added");
  if (!again) {
    const phrase = pickedPhrase(n("component", "new"), n("screen", "added"));
    if (!phrase) return "Nothing new came in.";
    return `${phrase} ${n("component", "new") + n("screen", "added") === 1 ? "is" : "are"} on your board.`;
  }
  const updated = pickedPhrase(n("component", "updated"), n("screen", "updated"));
  const fresh = [n("component", "new") && counted(n("component", "new"), "new component"), n("screen", "added") && counted(n("screen", "added"), "new screen")].filter(Boolean).join(" and ");
  const kept = r.reports.filter((x) => x.outcome === "kept").length;
  const parts = [updated && `${updated} updated`, fresh, kept && `${kept} kept because you changed ${kept === 1 ? "it" : "them"} here`].filter(Boolean) as string[];
  if (!parts.length) return "Figma's file changed, but nothing this board uses did.";
  const line = parts.join(", ");
  return `${line[0]!.toUpperCase()}${line.slice(1)}.`;
}

/** What Get the latest says when the file has not moved on: "Nothing has changed since Dec 30, 9:12 AM." */
export function figmaSinceLine(since: string | null): string {
  const at = since ? new Date(since) : null;
  if (!at || Number.isNaN(at.getTime())) return "Nothing has changed in Figma since this was brought in.";
  return `Nothing has changed since ${at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`;
}

/**
 * The name a person reads for a Figma component or screen: its last path part, without emoji, a
 * leading dot or underscore, or a version number, its underscores as spaces and its first letter a
 * capital. "🖥 Desktop / 1.0 Alert" is "Alert" and ".Ghost / _tab_item" is "Tab item". Only what is
 * shown: ids, files and an agent's names keep the name they were made from.
 */
export function figmaShownName(name: string): string {
  return shownParts(name).at(-1) ?? (name.trim() || "Untitled");
}

/**
 * Shown names for a set of names, by name. Two that would read the same keep as much of their path
 * as tells them apart: "Desktop / Alert" and "Mobile / Alert".
 */
export function figmaShownNames(names: readonly string[]): Map<string, string> {
  const unique = [...new Set(names)];
  const parts = new Map(unique.map((n) => [n, shownParts(n)]));
  const out = new Map<string, string>();
  const shown = (n: string, depth: number) => {
    const p = parts.get(n)!;
    return p.length ? p.slice(Math.max(0, p.length - depth)).join(" / ") : n.trim() || "Untitled";
  };
  const depth = new Map(unique.map((n) => [n, 1]));
  for (let round = 0; round < 8; round++) {
    const byShown = new Map<string, string[]>();
    for (const n of unique) byShown.set(shown(n, depth.get(n)!), [...(byShown.get(shown(n, depth.get(n)!)) ?? []), n]);
    let grew = false;
    for (const same of byShown.values()) {
      if (same.length < 2) continue;
      for (const n of same) if (depth.get(n)! < parts.get(n)!.length) { depth.set(n, depth.get(n)! + 1); grew = true; }
    }
    if (!grew) break;
  }
  for (const n of unique) out.set(n, shown(n, depth.get(n)!));
  return out;
}

function shownParts(name: string): string[] {
  return name.split("/").map((part) => {
    const words = part
      .replace(/[^\p{L}\p{N}\s._'&()-]/gu, " ")
      .replace(/(^|\s)(?:v?\d+(?:\.\d+)+|v\d+)(?=\s|$)/gi, " ")
      .replace(/_/g, " ")
      .replace(/^[\s.-]+/, "")
      .replace(/\s+/g, " ")
      .trim();
    return words ? words[0]!.toUpperCase() + words.slice(1) : "";
  }).filter(Boolean);
}
