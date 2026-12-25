import type { Db } from "../db/database";
import { parsePayload, type StoredPayload } from "./event-payload";

/** The longest a reply's line is kept: a row has one line to give it, and past this it is ellipsized
 *  on screen anyway. */
export const REPLY_LINE_MAX = 140;

/**
 * A reply's first line of prose, as a row can show it: the first line with words on it, its markdown
 * marks taken off (a heading's #, a list's bullet, emphasis, code ticks), its spacing collapsed, and
 * cut at `REPLY_LINE_MAX` with an ellipsis. A reply that opens with a code fence starts at the line
 * after it. Null when there are no words at all.
 */
export function replyLine(text: string): string | null {
  let fenced = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) { fenced = !fenced; continue; }
    if (fenced) continue;
    const words = line.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
    if (!words) continue;
    return words.length > REPLY_LINE_MAX ? `${words.slice(0, REPLY_LINE_MAX - 1).trimEnd()}…` : words;
  }
  return null;
}

/** The line of a reply as it is stored (`session_events.payload_json` of an `assistant_text`), null
 *  for none, or for one that does not decode or has no text. */
export function storedReplyLine(stored: StoredPayload | null | undefined): string | null {
  const text = (parsePayload(stored) as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? replyLine(text) : null;
}

/** `storedReplyLine` for SQL, registered on every connection `openDatabase` makes: the migration that
 *  fills `sessions.last_reply` for the sessions already there derives each line exactly as `append`
 *  writes it. */
export const REPLY_LINE_SQL_FUNCTION = "realm_reply_line";

export function registerReplyLineFunction(db: Db): void {
  db.function(REPLY_LINE_SQL_FUNCTION, { deterministic: true }, (v) =>
    typeof v === "string" || v instanceof Uint8Array ? storedReplyLine(v) : null);
}
