import { deflateRawSync, inflateRawSync } from "node:zlib";
import { artifactsFromEvent, type ArtifactKind, type SessionEvent } from "@realm/contracts";
import type { Db } from "../db/database";

/**
 * How `session_events.payload_json` is stored (migration v56).
 *
 * A payload is either the JSON text, as every build before v56 wrote it, or a BLOB: one codec byte
 * followed by the compressed UTF-8 of that same text. The column's storage class is the marker —
 * `typeof(payload_json)` is 'text' or 'blob' — so no column was added and a plain row never changes.
 * SQLite keeps a BLOB a BLOB under the column's TEXT affinity.
 *
 * Only a payload of at least `COMPRESS_MIN_BYTES` is compressed: the short rows (status, usage, most
 * messages) stay text, which keeps the `json_extract` reads over them as cheap as they were. Above
 * it, UTF-8 JSON always deflates smaller. Measured on a copy of a real home (2026-10-12): raw deflate
 * at level 6 takes the event log from 496 MB to 218 MB at this threshold, and inflates at ~240 MB/s.
 * Brotli 6 was 5 % smaller and slower to write; zstd is still experimental in Node 22.
 *
 * Raised from 512 to 2 KB (2026-12-17): inflating a small payload is mostly the fixed cost of a zlib
 * handle (9.7 µs for 1.4 KB, against 1.5 µs to parse it), and on a real home 65 % of the compressed
 * rows were under 2 KB. Keeping those as text roughly halves the decode time of a transcript page,
 * for about 10 % more file. Rows already compressed under the old threshold stay BLOBs and decode
 * as they always did.
 */
export const COMPRESS_MIN_BYTES = 2048;

/** The codec byte. Only one exists; the byte is there so another can be added without guessing. */
const CODEC_DEFLATE_RAW = 1;

export type StoredPayload = string | Uint8Array;

export type PreparedArtifact = { kind: ArtifactKind; path: string; name: string; ext: string; ts: number };

/** One event encoded and indexed off the main thread so the SQLite write only inserts rows. */
export type PreparedEvent = {
  ts: number;
  type: SessionEvent["type"];
  payload: StoredPayload;
  toolName?: string;
  isPlan?: boolean;
  searchText?: string;
  artifacts?: PreparedArtifact[];
};

/** A session's newest plan: a `plan` event, or a `TodoWrite` call the session made itself (one a
 *  sub-agent made inside it is that sub-agent's). What `planProgressOf` reads. */
export function isPlanEvent(event: SessionEvent): boolean {
  return event.type === "plan" || (event.type === "tool_call" && event.payload.name === "TodoWrite" && !event.payload.parentToolUseId);
}

export function prepareEvent(event: SessionEvent): PreparedEvent {
  const payload = encodePayload(JSON.stringify(event.payload));
  const out: PreparedEvent = { ts: event.ts, type: event.type, payload };
  if (event.type === "tool_call" && typeof payload !== "string") out.toolName = event.payload.name;
  if (isPlanEvent(event)) out.isPlan = true;
  if ((event.type === "user_message" || event.type === "assistant_text") && event.payload.text.trim() !== "") {
    out.searchText = event.payload.text;
  }
  const rows = artifactsFromEvent({ sessionId: "", spaceId: "", seq: 0, ts: event.ts, type: event.type, payload: event.payload });
  if (rows.length > 0) out.artifacts = rows.map(({ kind, path, name, ext, ts }) => ({ kind, path, name, ext, ts }));
  return out;
}

/** The value to write to `payload_json` for this JSON text. `minBytes` is lower for a row that is
 *  cold and rarely read again (`EventRetention`'s trimmed payloads), where size matters more than
 *  decode time. */
export function encodePayload(json: string, minBytes = COMPRESS_MIN_BYTES): StoredPayload {
  const raw = Buffer.from(json, "utf8");
  if (raw.length < minBytes) return json;
  const packed = deflateRawSync(raw);
  const out = Buffer.allocUnsafe(packed.length + 1);
  out[0] = CODEC_DEFLATE_RAW;
  packed.copy(out, 1);
  return out;
}

/** The JSON text a stored `payload_json` holds, whichever form it was written in. */
export function decodePayload(stored: StoredPayload): string {
  if (typeof stored === "string") return stored;
  const bytes = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
  if (bytes[0] !== CODEC_DEFLATE_RAW) throw new Error(`unknown event payload codec ${bytes[0]}`);
  return inflateRawSync(bytes.subarray(1)).toString("utf8");
}

/** A stored payload parsed, or `undefined` when it does not decode or parse — the same "skip this
 *  row" every reader already did for a payload that was not JSON. */
export function parsePayload(stored: StoredPayload | null | undefined): unknown {
  if (stored === null || stored === undefined) return undefined;
  try { return JSON.parse(decodePayload(stored)); } catch { return undefined; }
}

/** The SQL function `payloadSql` calls, registered on every connection `openDatabase` makes. */
export const PAYLOAD_SQL_FUNCTION = "realm_event_payload";

/**
 * `payload_json` as JSON text, for SQL that reads into it (`json_extract`). Text rows never leave
 * SQLite; only a compressed row crosses into JS to be inflated. `col` is the column as written in
 * the query (`payload_json`, `ev.payload_json`).
 */
export const payloadSql = (col: string): string =>
  `(CASE WHEN typeof(${col}) = 'blob' THEN ${PAYLOAD_SQL_FUNCTION}(${col}) ELSE ${col} END)`;

export function registerPayloadFunction(db: Db): void {
  db.function(PAYLOAD_SQL_FUNCTION, { deterministic: true }, (v) => {
    if (typeof v === "string" || v === null) return v;
    if (v instanceof Uint8Array) {
      try { return decodePayload(v); } catch { return null; }
    }
    return null;
  });
}
