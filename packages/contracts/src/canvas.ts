import { z } from "zod";
import { IdSchema } from "./ids";

/**
 * Boards (Realm 4.0): a `.board` folder in one of a space's folders, written only by the server's
 * `BoardService` (`apps/server/src/canvas/`).
 *
 *   board.json       the cards, where they are, and what the board draws on (variants, libraries, fonts)
 *   comments.json    comment threads
 *   tokens.json      colours, type, spacing, radius and shadows, by name
 *   cards/           one file per screen or note
 *   assets/          pictures and fonts
 *   libraries/<id>/  a library kept in the board, with its library.json
 *   .bin/            the files of removed cards
 *
 * Every object is read with `.passthrough()`, so fields a later version adds are kept and written back.
 */

export const BOARD_FORMAT = "realm-board/1";
export const BOARD_SUFFIX = ".board";

/** Six hex characters, unique in the board. Checked before an id ever becomes part of a file name. */
export const CardIdSchema = z.string().regex(/^[0-9a-f]{6}$/, "a card id is six hex characters");
/** Library, variant and thread ids: they name folders and are written into selectors, so kept plain. */
export const BoardSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lower-case letters, digits and dashes");

export const CARD_KINDS = ["screen", "note", "image", "live", "sim"] as const;
/** The kinds whose body is a file in the board. `live` and `sim` are drawn from a running app. */
export const FILE_CARD_KINDS: ReadonlySet<string> = new Set(["screen", "note", "image"]);

/** A component instance a screen uses, such as `ios27/Button` with `{ Style: "Filled" }`. */
export const CardUseSchema = z.object({
  component: z.string().regex(/^[a-z0-9][a-z0-9-]*\/[^/\0]+$/, "library id, slash, component name"),
  variant: z.record(z.string(), z.string()).default({}),
}).passthrough();

const geometry = {
  x: z.number().finite(), y: z.number().finite(),
  w: z.number().finite().positive(), h: z.number().finite().positive(),
  z: z.number().int().default(0),
};

/**
 * A card as it is read. `kind` is any string, so a card of a kind a later version adds is kept as it
 * is; the per-kind schemas below are what an op must meet to add one.
 */
export const BoardCardSchema = z.object({
  id: CardIdSchema,
  kind: z.string().min(1),
  /** Relative to the board folder. Untrusted: the service checks it before every read or write. */
  file: z.string().optional(),
  title: z.string().default(""),
  ...geometry,
  /** `you`, or the agent's name as its transcript shows it. */
  by: z.string().default("you"),
  /** How many times this card has changed. */
  rev: z.number().int().nonnegative().default(1),
  uses: z.array(CardUseSchema).optional(),
}).passthrough();
export type BoardCard = z.infer<typeof BoardCardSchema>;

const fileCard = <K extends string>(kind: K) => BoardCardSchema.extend({ kind: z.literal(kind), file: z.string().min(1) });
export const ScreenCardSchema = fileCard("screen");
export const NoteCardSchema = fileCard("note");
export const ImageCardSchema = fileCard("image");
/** A frame of the user's own web app, on a variant's dev server. Schema only until the live slices. */
export const LiveCardSchema = BoardCardSchema.extend({
  kind: z.literal("live"), variant: BoardSlugSchema, route: z.string().startsWith("/"),
  steps: z.array(z.unknown()).default([]), scroll: z.number().default(0),
});
/** A screen of an iOS app in the Simulator. Schema only until the native slices. */
export const SimCardSchema = BoardCardSchema.extend({
  kind: z.literal("sim"), variant: BoardSlugSchema, screen: z.string().min(1), device: z.string().min(1),
});
export const KnownCardSchema = z.discriminatedUnion("kind", [ScreenCardSchema, NoteCardSchema, ImageCardSchema, LiveCardSchema, SimCardSchema]);

/** A removed card: its entry as it was, and where its file went in `.bin/` (null when it had none). */
export const RemovedCardSchema = z.object({
  card: BoardCardSchema,
  bin: z.string().nullable(),
  at: z.number().int(),
}).passthrough();
export type RemovedCard = z.infer<typeof RemovedCardSchema>;

/**
 * A variant of the user's app: a branch, never a worktree path. Paths are machine-specific; Realm finds
 * the worktree that has the branch checked out, and another Mac shows "Not on this Mac".
 */
export const BoardVariantSchema = z.object({
  id: BoardSlugSchema, name: z.string(), branch: z.string().min(1),
  from: z.string().optional(), platform: z.enum(["web", "ios"]).default("web"), session: z.string().optional(),
}).passthrough();

/**
 * Under what terms a library or font may be used. `user-import` means the person brought it in under a
 * license that keeps it on their Mac (Apple's kit): such a library is never stored in a board folder.
 */
export const LicenseSchema = z.object({
  id: z.string().min(1),
  scope: z.string().min(1),
  url: z.string().optional(),
}).passthrough();
export const USER_IMPORT = "user-import";

export const LibrarySourceSchema = z.object({
  kind: z.string().min(1), // realm, figma, file
  version: z.string().optional(), importedAt: z.string().optional(), by: z.string().optional(),
}).passthrough();

export const BoardLibrarySchema = z.object({
  id: BoardSlugSchema, name: z.string(), source: LibrarySourceSchema, license: LicenseSchema,
}).passthrough();
export type BoardLibrary = z.infer<typeof BoardLibrarySchema>;

/** `system`: the Mac's installed font, by name, never copied in. `file`: a font file in the board. */
export const BoardFontSchema = z.object({
  family: z.string().min(1), how: z.enum(["system", "file"]),
  file: z.string().optional(), license: z.string().optional(),
}).passthrough();

export const BoardSchema = z.object({
  format: z.literal(BOARD_FORMAT),
  title: z.string().default(""),
  cards: z.array(BoardCardSchema).default([]),
  removed: z.array(RemovedCardSchema).default([]),
  variants: z.array(BoardVariantSchema).default([]),
  libraries: z.array(BoardLibrarySchema).default([]),
  fonts: z.array(BoardFontSchema).default([]),
}).passthrough();
export type Board = z.infer<typeof BoardSchema>;

/** `at` is a point on the card, or an element of a screen by its selector. */
export const CommentAnchorSchema = z.union([
  z.object({ x: z.number().finite(), y: z.number().finite() }).passthrough(),
  z.object({ selector: z.string().min(1) }).passthrough(),
]);
export const CommentMessageSchema = z.object({ by: z.string(), at: z.number().int(), text: z.string() }).passthrough();
export const CommentThreadSchema = z.object({
  id: BoardSlugSchema, card: CardIdSchema, at: CommentAnchorSchema.optional(),
  resolved: z.boolean().default(false), messages: z.array(CommentMessageSchema).default([]),
}).passthrough();
export const BoardCommentsSchema = z.object({ threads: z.array(CommentThreadSchema).default([]) }).passthrough();
export type BoardComments = z.infer<typeof BoardCommentsSchema>;

/** A token's value, or its value in each mode (`{ light: "#fff", dark: "#000" }`), or a type style. */
const TokenValueSchema = z.union([z.string(), z.number(), z.record(z.string(), z.union([z.string(), z.number()]))]);
const TokenGroupSchema = z.record(z.string(), TokenValueSchema);
export const BoardTokensSchema = z.object({
  modes: z.array(z.string()).default([]),
  color: TokenGroupSchema.optional(), type: TokenGroupSchema.optional(), spacing: TokenGroupSchema.optional(),
  radius: TokenGroupSchema.optional(), shadow: TokenGroupSchema.optional(),
}).passthrough();

/** `libraries/<id>/library.json`: one HTML body per component variant, under `c/`. */
export const LibraryComponentSchema = z.object({
  name: z.string().min(1),
  properties: z.record(z.string(), z.array(z.string())).default({}),
  variants: z.array(z.object({ props: z.record(z.string(), z.string()).default({}), file: z.string().min(1) }).passthrough()).default([]),
}).passthrough();
export const LibraryFileSchema = BoardLibrarySchema.extend({
  components: z.array(LibraryComponentSchema).default([]),
});

/** A board, named as `canvas.*` calls name it: relative to the space's own folder, or absolute. */
export const BoardRefSchema = z.object({ spaceId: IdSchema, board: z.string().min(1) });
export type BoardRef = z.infer<typeof BoardRefSchema>;

/** The fields `card.set` may change. Ids, kinds, files and revs are the service's own. */
export const CardFieldsSchema = BoardCardSchema.omit({ id: true, kind: true, file: true, rev: true }).partial().passthrough();

/** A new card, with the text of its file when it is a note or a screen. Without an id, one is made. */
export const NewCardSchema = z.object({
  card: BoardCardSchema.extend({ id: CardIdSchema.optional(), rev: z.number().int().optional() }),
  body: z.string().optional(),
});

/**
 * One change to a board. Ops name cards and fields, so a move of one card and an edit of another never
 * meet. `card.body` writes a card's file through the base-hash guard: `baseHash` is what the caller last
 * read, and when the file moved on since, nothing is written and the answer says so.
 */
export const BoardOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("card.add"), cards: z.array(NewCardSchema).min(1) }),
  z.object({ op: z.literal("card.set"), id: CardIdSchema, fields: CardFieldsSchema }),
  z.object({ op: z.literal("card.body"), id: CardIdSchema, text: z.string(), baseHash: z.string().nullable() }),
  z.object({ op: z.literal("card.remove"), ids: z.array(CardIdSchema).min(1) }),
  z.object({ op: z.literal("card.restore"), ids: z.array(CardIdSchema).min(1) }),
  z.object({ op: z.literal("board.set"), title: z.string().optional(), variants: z.array(BoardVariantSchema).optional(), libraries: z.array(BoardLibrarySchema).optional(), fonts: z.array(BoardFontSchema).optional() }),
  z.object({ op: z.literal("comment.add"), card: CardIdSchema, at: CommentAnchorSchema.optional(), text: z.string().min(1) }),
  z.object({ op: z.literal("comment.reply"), thread: BoardSlugSchema, text: z.string().min(1) }),
  z.object({ op: z.literal("comment.resolve"), thread: BoardSlugSchema, resolved: z.boolean() }),
]);
export type BoardOp = z.infer<typeof BoardOpSchema>;

/** A card's file as read: its text and the hash a `card.body` names as its base. */
export const CardBodySchema = z.object({ id: CardIdSchema, text: z.string(), hash: z.string() });

/** Why a board is shown read-only: its board.json does not parse, or is from a later format. */
export const BoardBrokenSchema = z.object({ file: z.string(), line: z.number().int().nullable(), message: z.string() });

export const BoardStateSchema = z.object({
  board: z.string(),
  /** Counts the board's changes since the server started. Only for ordering `canvas.changed`. */
  rev: z.number().int(),
  doc: BoardSchema,
  comments: BoardCommentsSchema,
  tokens: BoardTokensSchema.nullable(),
  /** Set when board.json is broken: `doc` is then the last good state, and nothing is written. */
  broken: BoardBrokenSchema.nullable(),
  /** Plain sentences about what the service will not touch, such as a user-import library's files. */
  notices: z.array(z.string()),
  selection: z.array(CardIdSchema),
  bodies: z.array(CardBodySchema),
});
export type BoardState = z.infer<typeof BoardStateSchema>;

/**
 * What an op did. `inverse` is the op that takes it back (null when there is none, as for a new
 * comment). `conflict` is set when `card.body` found the file changed since `baseHash`: nothing was
 * written, and the caller chooses Keep mine (send again with `currentHash`) or Take theirs.
 */
export const BoardApplyResultSchema = z.object({
  rev: z.number().int(),
  cards: z.array(CardIdSchema),
  inverse: BoardOpSchema.nullable(),
  conflict: z.object({ id: CardIdSchema, currentText: z.string(), currentHash: z.string() }).nullable(),
});
export type BoardApplyResult = z.infer<typeof BoardApplyResultSchema>;

export const CanvasReadParamsSchema = BoardRefSchema.extend({ bodies: z.array(CardIdSchema).default([]) });
export const CanvasApplyParamsSchema = BoardRefSchema.extend({ op: BoardOpSchema, by: z.string().min(1).default("you") });
export const CanvasSelectParamsSchema = BoardRefSchema.extend({ cards: z.array(CardIdSchema) });
/** Restore last good: keeps the broken file as `board.json.broken` first, then writes the last good. */
export const CanvasRestoreParamsSchema = BoardRefSchema;

export const CanvasChangedSchema = z.object({
  spaceId: IdSchema, board: z.string(), rev: z.number().int(),
  /** The cards whose entry or file changed. Empty when only the board's own fields or comments did. */
  cards: z.array(CardIdSchema),
  broken: BoardBrokenSchema.nullable(),
});
