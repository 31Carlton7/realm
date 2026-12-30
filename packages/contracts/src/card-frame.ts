import { z } from "zod";
import { PICK_SELECTOR_MAX, PICK_TEXT_MAX } from "./browser-agent";
import { BrowserInspectionSchema, type DesignEdit } from "./browser-design";

/**
 * What a board's screen card and the board say to each other over `postMessage`, and nothing else.
 *
 * A screen is served like an agent view (`server/canvas/card-page.ts`): its own host, sandbox
 * `allow-scripts`, no network. Realm's first script in it speaks these messages and the page's own
 * scripts can forge any of them, so the board takes a message only from that card's frame and only
 * when it parses here. A selector that comes back addresses an edit in the card's source; it is never run.
 */

/** From the board to the screen. */
export const CARD_FRAME_MODE = "realm-card:mode";
export const CARD_FRAME_STYLE = "realm-card:style";
export const CARD_FRAME_RETYPE = "realm-card:retype";
/** The picked element, asked for by its selector: a page that loaded again has forgotten the click. */
export const CARD_FRAME_FIND = "realm-card:find";
/** A component carried over the page: where would it land at this point, in the page's pixels. */
export const CARD_FRAME_DROP = "realm-card:drop";
/** The elements comments are pinned to, by selector: where is each one now. */
export const CARD_FRAME_WHERE = "realm-card:where";

/** From the screen to the board. */
export const CARD_FRAME_HOVER = "realm-card:hover";
export const CARD_FRAME_PICK = "realm-card:pick";
export const CARD_FRAME_TEXT = "realm-card:text";
export const CARD_FRAME_HEIGHT = "realm-card:height";
/** Escape typed in the page, which steps out as Escape on the board does. */
export const CARD_FRAME_ESCAPE = "realm-card:escape";
/** The picked element's rect again, after the page scrolled or the element was changed. */
export const CARD_FRAME_RECT = "realm-card:rect";
/** The answer to `CARD_FRAME_FIND`: the element as the page has it now, or null when it has gone. */
export const CARD_FRAME_FOUND = "realm-card:found";
/**
 * The answer to `CARD_FRAME_DROP`: the element a component dropped there goes into (`into`, null for the
 * page itself), its place among that element's children in the card's file (`at`, null for the end),
 * and the line that shows where, in the page's pixels. Null where nothing of the card's file is there.
 */
export const CARD_FRAME_SPOT = "realm-card:spot";
/** The answer to `CARD_FRAME_WHERE`: each selector asked about, with its rect in the page's pixels, or null when it has gone. */
export const CARD_FRAME_PLACES = "realm-card:places";
/** How many selectors one `CARD_FRAME_WHERE` asks about, and the page answers about. */
export const CARD_FRAME_WHERE_MAX = 64;

const RectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const SelectorSchema = z.string().min(1).max(PICK_SELECTOR_MAX);

/** An element the pointer is over or clicked: its selector, tag, rect, text and the design inspection. */
const CardElementSchema = z.object({
  selector: SelectorSchema,
  tag: z.string().max(40).optional(),
  rect: RectSchema,
  text: z.string().max(PICK_TEXT_MAX),
  inspection: BrowserInspectionSchema.optional(),
});

export const CardFrameMessageSchema = z.discriminatedUnion("type", [
  CardElementSchema.extend({ type: z.literal(CARD_FRAME_HOVER) }),
  /** `clicks`: the click's count, 2 on the second click of a double-click. */
  CardElementSchema.extend({ type: z.literal(CARD_FRAME_PICK), clicks: z.number().int().nonnegative() }),
  /** An in-place text edit, ended: the element's text as it was and as it is now. Not `kept` (Escape), the page shows `was` again. */
  z.object({ type: z.literal(CARD_FRAME_TEXT), selector: SelectorSchema, was: z.string(), text: z.string(), kept: z.boolean() }),
  z.object({ type: z.literal(CARD_FRAME_HEIGHT), height: z.number().nonnegative() }),
  z.object({ type: z.literal(CARD_FRAME_ESCAPE) }),
  z.object({ type: z.literal(CARD_FRAME_RECT), rect: RectSchema }),
  z.object({ type: z.literal(CARD_FRAME_FOUND), element: CardElementSchema.nullable() }),
  z.object({
    type: z.literal(CARD_FRAME_PLACES),
    places: z.array(z.object({ selector: SelectorSchema, rect: RectSchema.nullable() })).max(CARD_FRAME_WHERE_MAX),
  }),
  z.object({
    type: z.literal(CARD_FRAME_SPOT),
    spot: z.object({ into: SelectorSchema.nullable(), at: z.number().int().nonnegative().nullable(), line: RectSchema }).nullable(),
  }),
]);
export type CardFrameMessage = z.infer<typeof CardFrameMessageSchema>;

/** `pointer`: clicks select and are kept from the page. Off, or ⌥ held, the page has its events. */
export type CardFrameCommand =
  | { type: typeof CARD_FRAME_MODE; pointer: boolean }
  | { type: typeof CARD_FRAME_STYLE; selector: string; edits: DesignEdit[] }
  | { type: typeof CARD_FRAME_RETYPE; selector: string }
  | { type: typeof CARD_FRAME_FIND; selector: string }
  | { type: typeof CARD_FRAME_DROP; x: number; y: number }
  | { type: typeof CARD_FRAME_WHERE; selectors: string[] };
