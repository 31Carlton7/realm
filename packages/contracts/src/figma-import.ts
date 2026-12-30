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
  /** `new`, `updated` in place, `kept` because it was edited here since the last import, or `gone` from Figma and kept. */
  outcome: z.enum(["new", "updated", "kept", "gone", "added"]),
  islands: z.array(z.object({ node: z.string(), name: z.string(), reason: z.string() })),
  fontsUsed: z.array(z.string()),
  fontsMissing: z.array(z.string()),
  drawnOut: z.array(z.string()),
  unlinked: z.array(z.object({ node: z.string(), name: z.string(), reason: z.string() })),
  leftOut: z.array(z.string()),
  /** Set by the fidelity score when it runs: whether the component is drawn as Realm's own HTML or as Figma's picture. */
  score: z.object({ kind: z.enum(["editable", "picture"]), why: z.string() }).passthrough().optional(),
});
export type FigmaReport = z.infer<typeof FigmaReportSchema>;

export const FigmaImportResultSchema = z.object({
  library: z.object({ id: BoardSlugSchema, name: z.string(), keep: z.enum(["board", "mine"]) }),
  /** The screen cards added, and the op that takes them all back as one step of ⌘Z. */
  cards: z.array(CardIdSchema),
  undo: BoardOpSchema.nullable(),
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
