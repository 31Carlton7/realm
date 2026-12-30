import { z } from "zod";
import { IdSchema } from "./ids";
import { DESIGN_EDIT_PROPS } from "./browser-design";

/**
 * Boards (Realm 4.0): a `.board` folder in one of a space's folders, written only by the server's
 * `BoardService` (`apps/server/src/canvas/`).
 *
 *   board.json       the cards, where they are, the sections and arrows laid over them, and what the
 *                    board draws on (variants, libraries, fonts)
 *   comments.json    comment threads
 *   tokens.json      colours, type, spacing, radius and shadows, by name
 *   cards/           one file per screen or note
 *   assets/          pictures and fonts
 *   libraries/<id>/  a library kept in the board, with its library.json (see LibraryFileSchema)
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
  /** The component instances its HTML holds, kept by the service from the file whoever wrote it. */
  uses: z.array(CardUseSchema).optional(),
  /** A variant of a screen: the id of the card it is a copy of. Any string, so a hand-written one never breaks the board. */
  of: z.string().optional(),
  /**
   * A screen a Figma import placed: the file and frame it came from, the file's version it is up to
   * date with, the frame's name then, and `hash`, the hash of the body the import wrote. A later import of
   * the same frame updates the card in place while its body still has that hash, and keeps it when it does
   * not.
   */
  figma: z.object({ file: z.string(), node: z.string(), version: z.string().nullable(), hash: z.string(), name: z.string().optional() }).passthrough().optional(),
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

/**
 * A section: a named area laid under cards. It holds no list of cards: the cards in it are the ones
 * more than half inside it (`cardsInSection`), decided when it is moved, so a card dragged out is out.
 */
export const BoardSectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(""),
  x: geometry.x, y: geometry.y, w: geometry.w, h: geometry.h,
}).passthrough();
export type BoardSection = z.infer<typeof BoardSectionSchema>;
/**
 * A section as board.json is read: one without a whole place (`x`, `y`, `w` and `h`) is kept in the file
 * and not drawn, as an arrow to a card that is not there is, so it costs only itself. `shownSections`
 * gives the ones that are drawn.
 */
export const KeptSectionSchema = z.object({ id: z.string().min(1), name: z.string().default("") }).passthrough();
export type KeptSection = z.infer<typeof KeptSectionSchema>;

/**
 * An arrow from one card to another, with a short label. `from` and `to` are any string: an arrow
 * naming a card that is not on the board is kept in the file and not drawn.
 */
export const BoardArrowSchema = z.object({
  id: z.string().min(1),
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
}).passthrough();
export type BoardArrow = z.infer<typeof BoardArrowSchema>;

/**
 * A removed card: its entry as it was, where its file went in `.bin/` (null when it had none), and
 * the arrows that went with it, which come back when it does.
 */
export const RemovedCardSchema = z.object({
  card: BoardCardSchema,
  bin: z.string().nullable(),
  at: z.number().int(),
  arrows: z.array(BoardArrowSchema).optional(),
  /** The comment threads that went to the bin with it, which come back when it does. */
  threads: z.array(z.string()).optional(),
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
  sections: z.array(KeptSectionSchema).default([]),
  arrows: z.array(BoardArrowSchema).default([]),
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
/**
 * One message of a thread. `by` is `you`, or the agent's name, set by the server from who sent it and
 * never from what the sender says. `id` names it for `comment.retract`; a message written without one
 * (by hand, or by an earlier Realm) cannot be taken back. A retracted message is kept and not shown.
 */
export const CommentMessageSchema = z.object({
  by: z.string(), at: z.number().int(), text: z.string(), id: z.string().optional(), retracted: z.boolean().optional(),
}).passthrough();
/** `at` for an element also carries the point where its corner was, which the pin falls back to while the page is not drawn. */
export const CommentThreadSchema = z.object({
  id: BoardSlugSchema, card: CardIdSchema, at: CommentAnchorSchema.optional(),
  resolved: z.boolean().default(false), messages: z.array(CommentMessageSchema).default([]),
}).passthrough();
export type CommentThread = z.infer<typeof CommentThreadSchema>;
/** `removed`: threads deleted by whoever started them, or taken to the bin with their card. Nothing is deleted. */
export const BoardCommentsSchema = z.object({
  threads: z.array(CommentThreadSchema).default([]),
  removed: z.array(CommentThreadSchema).default([]),
}).passthrough();
export type BoardComments = z.infer<typeof BoardCommentsSchema>;
/** Who started a thread: the author of its first message. Only they delete it. */
export const threadAuthor = (t: Pick<CommentThread, "messages">): string | undefined => t.messages[0]?.by;

/**
 * `tokens.json`, the board's colours, type, spacing, radius and shadows. A served screen gets each token
 * as a CSS custom property, so a screen and a component both say `var(--color-ink)`:
 *
 *   --<group>-<name>          `color.ink` is `--color-ink`, `spacing.md` is `--spacing-md`
 *   --<group>-<name>-<key>    a style with several values: `type.body.size` is `--type-body-size`
 *
 * Names are lower-cased, and anything but a letter, digit or dash becomes a dash (`lineHeight` is
 * `line-height`). A number is pixels in `spacing`, `radius`, and a type style's `size`, `line-height`
 * and `letter-spacing`; anywhere else it is written as it is. A value given per mode
 * (`{ "light": "#fff", "dark": "#000" }`, its keys all in `modes`) takes the first mode on `:root`, and
 * each mode under `[data-mode="<mode>"]`, so any element can switch the part of the page inside it.
 * Any other group is written the same way. A library may carry a `tokens.json` too: it goes in before
 * the board's, so the board's own values win.
 */
/** A token's value, or its value in each mode (`{ light: "#fff", dark: "#000" }`), or a type style. */
const TokenValueSchema = z.union([z.string(), z.number(), z.record(z.string(), z.union([z.string(), z.number()]))]);
const TokenGroupSchema = z.record(z.string(), TokenValueSchema);
export const BoardTokensSchema = z.object({
  modes: z.array(z.string()).default([]),
  color: TokenGroupSchema.optional(), type: TokenGroupSchema.optional(), spacing: TokenGroupSchema.optional(),
  radius: TokenGroupSchema.optional(), shadow: TokenGroupSchema.optional(),
}).passthrough();

/**
 * `library.json` in a library's folder, `<id>/library.json`:
 *
 *   <id>/library.json    this file: the library's id (the folder's name), name, source, license, platform, components
 *   <id>/styles.css      optional, named by `styles`: put in once on a page that uses the library
 *   <id>/tokens.json     optional: the library's own token values, the board's win
 *   <id>/c/<file>.html   one body of HTML and CSS per variant, named by the variant's `file`
 *   <id>/assets/         pictures and fonts the bodies and stylesheet name by path
 *
 * Every path is relative to the library's folder and is read from inside it only. A body is markup and
 * style: its scripts and event handlers are dropped. `<slot name="label">Save</slot>` is where an
 * instance's `data-prop-label` goes, as text, and an element the instance holds with `slot="label"`,
 * which wins over the text; `<slot>` without a name is where the rest of what it holds goes. A slot
 * nobody fills keeps its own content. What an instance holds is the card's markup, not the component's.
 * A body may hold other instances (`<div data-rc="<lib>/<Component>">`), of its own library or another.
 *
 * An instance, in a screen's HTML:
 *   <div data-rc="ios27/Button" data-variant="Style=Filled,Size=Large" data-prop-label="Save"></div>
 * Realm fills the element with the variant's body when it serves the card. An axis left out takes the
 * component's first value.
 */
export const LibraryComponentSchema = z.object({
  name: z.string().min(1),
  properties: z.record(z.string(), z.array(z.string())).default({}),
  /** What a named slot is for, by slot name, as an agent reads it: `{ "bottom": "floating controls ..." }`. */
  slots: z.record(z.string(), z.string()).optional(),
  variants: z.array(z.object({ props: z.record(z.string(), z.string()).default({}), file: z.string().min(1) }).passthrough()).default([]),
}).passthrough();
export const LibraryFileSchema = BoardLibrarySchema.extend({
  styles: z.string().min(1).optional(),
  /** `apple`: the library draws screens of Apple's platforms, so a page that uses it draws `data-symbol` from the Mac's own symbols. */
  platform: z.string().optional(),
  components: z.array(LibraryComponentSchema).default([]),
});
export type LibraryFile = z.infer<typeof LibraryFileSchema>;

/**
 * Where a library was found: in the board's own `libraries/`, among the person's imports in Realm's
 * home on this Mac, or among the kits Realm ships.
 */
export const LIBRARY_PLACES = ["board", "imported", "realm"] as const;
export const LibraryListingSchema = z.object({
  id: BoardSlugSchema, name: z.string(), place: z.enum(LIBRARY_PLACES),
  source: LibrarySourceSchema, license: LicenseSchema,
  /** `texts`: the slots a component's bodies hold words in, which an instance fills with `data-prop-<name>`; `when` names the variants that have one, where not all do. */
  components: z.array(z.object({
    name: z.string(), properties: z.record(z.string(), z.array(z.string())),
    /** For a component from Figma, the name Figma gives it, emoji, path and all; `name` is what ids are made from. */
    figmaName: z.string().optional(),
    texts: z.array(z.object({ name: z.string(), words: z.string(), when: z.array(z.record(z.string(), z.string())).optional() })).default([]),
    slots: z.record(z.string(), z.string()).optional(),
  })),
});
export type LibraryListing = z.infer<typeof LibraryListingSchema>;
export const CanvasLibrariesResultSchema = z.object({ libraries: z.array(LibraryListingSchema), notices: z.array(z.string()) });
/** A library's components drawn on one sheet, a cell each in `names` order, `columns` to a row. */
export const LIBRARY_SHEET_CELL = { w: 200, h: 150 } as const;
export const LIBRARY_SHEET_COLUMNS = 4;
export const CanvasLibraryPictureResultSchema = z.object({ png: z.string(), names: z.array(z.string()), columns: z.number().int().positive(), cell: z.object({ w: z.number(), h: z.number() }) });

/** A board, named as `canvas.*` calls name it: relative to the space's own folder, or absolute. */
export const BoardRefSchema = z.object({ spaceId: IdSchema, board: z.string().min(1) });
export type BoardRef = z.infer<typeof BoardRefSchema>;

/** The fields `card.set` may change. Ids, kinds, files and revs are the service's own. */
export const CardFieldsSchema = BoardCardSchema.omit({ id: true, kind: true, file: true, rev: true }).partial().passthrough();

/** The fields `section.set` may change. */
export const SectionFieldsSchema = BoardSectionSchema.omit({ id: true }).partial().passthrough();
const FlowIdsSchema = z.array(z.string().min(1)).min(1);

/** A new card, with the text of its file when it is a note or a screen. Without an id, one is made. */
export const NewCardSchema = z.object({
  card: BoardCardSchema.extend({ id: CardIdSchema.optional(), rev: z.number().int().optional() }),
  body: z.string().optional(),
});

/**
 * One change to a board. Ops name cards and fields, so a move of one card and an edit of another never
 * meet. `card.body` writes a card's file through the base-hash guard: `baseHash` is what the caller last
 * read, and when the file moved on since, nothing is written and the answer says so.
 *
 * `card.edit` is one change made in a screen's inspector, to the element `selector` names: style edits,
 * or a text with what the page showed before it. The service reads the file again and changes only that
 * element's bytes. `undo` is what its inverse carries: the element's start tag (`tag`) or content
 * (`inner`) as the edit left it, and as it was before; it is put back only while the element still
 * reads as the edit left it.
 *
 * A text typed in place names `base`, the file's hash when the typing began. When the file moved on
 * since and the agent changed that element too, nothing is written and the answer is a `conflict`.
 * `check` asks only whether the element can be retyped: the answer is a refusal or nothing, and the
 * file is not written.
 *
 * Sections and arrows are added, changed and removed many at a time, each op one write. Without an id
 * a new one is made. An arrow joins two cards on the board, never a card to itself, and never twice
 * the same way between the same two.
 * `card.component` puts a library's component into a screen's file, or changes an instance in it:
 * `insert` adds `<div data-rc="<component>"></div>` as the `at`th element child of the element `into`
 * names (at its end when `at` is null; at the end of the page when `into` is null); `instance` changes
 * the axes and texts it names on an instance, and leaves the rest as the file has them (an empty text takes
 * the prop out); `detach` writes the component's own markup in the instance's place. Its inverse carries `undo`: the whole file as the
 * change left it (`was`) and as it was (`put`), put back only while the file still reads as `was`.
 *
 * Comments are written as whoever sent the op. `comment.remove` and `comment.restore` take a thread
 * to `removed` and back, and only its author's; `comment.retract` hides or shows one message, and only
 * its own author's. A card removed takes its threads with it, and `card.restore` brings them back.
 */
export const BoardOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("card.add"), cards: z.array(NewCardSchema).min(1) }),
  z.object({ op: z.literal("card.set"), id: CardIdSchema, fields: CardFieldsSchema }),
  z.object({ op: z.literal("card.body"), id: CardIdSchema, text: z.string(), baseHash: z.string().nullable() }),
  z.object({
    op: z.literal("card.edit"), id: CardIdSchema, selector: z.string().min(1),
    styles: z.array(z.object({ prop: z.enum(DESIGN_EDIT_PROPS), value: z.string() })).min(1).optional(),
    text: z.object({ was: z.string(), to: z.string(), base: z.string().optional(), check: z.boolean().optional() }).optional(),
    undo: z.object({ part: z.enum(["tag", "inner"]), was: z.string(), put: z.string() }).optional(),
  }),
  z.object({
    op: z.literal("card.component"), id: CardIdSchema,
    insert: z.object({ component: CardUseSchema.shape.component, into: z.string().min(1).nullable(), at: z.number().int().nonnegative().nullable() }).optional(),
    instance: z.object({ selector: z.string().min(1), variant: z.record(z.string(), z.string()), props: z.record(z.string(), z.string()) }).optional(),
    detach: z.object({ selector: z.string().min(1) }).optional(),
    undo: z.object({ was: z.string(), put: z.string() }).optional(),
  }),
  z.object({ op: z.literal("card.remove"), ids: z.array(CardIdSchema).min(1) }),
  z.object({ op: z.literal("card.restore"), ids: z.array(CardIdSchema).min(1) }),
  z.object({ op: z.literal("board.set"), title: z.string().optional(), variants: z.array(BoardVariantSchema).optional(), libraries: z.array(BoardLibrarySchema).optional(), fonts: z.array(BoardFontSchema).optional() }),
  z.object({ op: z.literal("section.add"), sections: z.array(BoardSectionSchema.extend({ id: z.string().min(1).optional() })).min(1) }),
  z.object({ op: z.literal("section.set"), id: z.string().min(1), fields: SectionFieldsSchema }),
  z.object({ op: z.literal("section.remove"), ids: FlowIdsSchema }),
  z.object({ op: z.literal("arrow.add"), arrows: z.array(BoardArrowSchema.extend({ id: z.string().min(1).optional() })).min(1) }),
  z.object({ op: z.literal("arrow.set"), id: z.string().min(1), label: z.string() }),
  z.object({ op: z.literal("arrow.remove"), ids: FlowIdsSchema }),
  z.object({ op: z.literal("comment.add"), card: CardIdSchema, at: CommentAnchorSchema.optional(), text: z.string().min(1) }),
  z.object({ op: z.literal("comment.reply"), thread: BoardSlugSchema, text: z.string().min(1) }),
  z.object({ op: z.literal("comment.resolve"), thread: BoardSlugSchema, resolved: z.boolean() }),
  z.object({ op: z.literal("comment.remove"), thread: BoardSlugSchema }),
  z.object({ op: z.literal("comment.restore"), thread: BoardSlugSchema }),
  z.object({ op: z.literal("comment.retract"), thread: BoardSlugSchema, message: z.string().min(1), retracted: z.boolean() }),
]);
export type BoardOp = z.infer<typeof BoardOpSchema>;

/**
 * A card's file as read: its text and the hash a `card.body` names as its base. `look`, for a screen,
 * is a hash of the other files its page is drawn from (the components it uses and the tokens), so the
 * page loads again when one of them changes even though the card's own file did not.
 */
export const CardBodySchema = z.object({ id: CardIdSchema, text: z.string(), hash: z.string(), look: z.string().optional() });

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
 * written, and the caller chooses Keep mine (send again with `currentHash`) or Take theirs. A text typed
 * in a screen (`card.edit` with a `base`) answers one too when the agent changed that element meanwhile.
 * `refused`, for `card.edit`, is the sentence saying why nothing was written; `hash` is the card file's
 * hash after a `card.body` or `card.edit` that was.
 */
export const BoardApplyResultSchema = z.object({
  rev: z.number().int(),
  cards: z.array(CardIdSchema),
  inverse: BoardOpSchema.nullable(),
  conflict: z.object({
    id: CardIdSchema, currentText: z.string(), currentHash: z.string(),
    /** For a text typed in a screen: the element's text as the file has it now, which Keep mine names as `was`. */
    theirs: z.string().optional(),
  }).nullable(),
  refused: z.string().optional(),
  hash: z.string().optional(),
});
export type BoardApplyResult = z.infer<typeof BoardApplyResultSchema>;

export const CanvasReadParamsSchema = BoardRefSchema.extend({ bodies: z.array(CardIdSchema).default([]) });
/** What the window sends is the person's: the server signs it `you`, so no author is taken from here. */
export const CanvasApplyParamsSchema = BoardRefSchema.extend({ op: BoardOpSchema });
export const CanvasSelectParamsSchema = BoardRefSchema.extend({ cards: z.array(CardIdSchema) });
/** Restore last good: keeps the broken file as `board.json.broken` first, then writes the last good. */
export const CanvasRestoreParamsSchema = BoardRefSchema;

export const CanvasChangedSchema = z.object({
  spaceId: IdSchema, board: z.string(), rev: z.number().int(),
  /** The cards whose entry or file changed. Empty when only the board's own fields or comments did. */
  cards: z.array(CardIdSchema),
  broken: BoardBrokenSchema.nullable(),
});
