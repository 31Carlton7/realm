import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { classifyAddress } from "../../access/listen";
import { PICTURE_TYPES } from "./convert";
import type { FigmaNodes } from "./types";

/** The one place Realm sends a Figma token. Only a test hands the client another. */
export const FIGMA_API = "https://api.figma.com";

const CALL_TIMEOUT_MS = 60_000;
const PICTURE_TIMEOUT_MS = 30_000;
/** Past this much waiting on Figma's rate limit in one job, it stops and says when to try again. */
const MOST_WAIT_MS = 120_000;
/** Ids are sent in batches whose `ids=` stays under this, so no address grows too long for a server. */
const IDS_PER_ADDRESS = 3_000;
/** Calls to Figma in flight at once for one job; the rest wait their turn. */
const CALLS_AT_ONCE = 4;
const PICTURE_MOST_BYTES = 32 * 1024 * 1024;
const MOST_REDIRECTS = 3;

export type FigmaErrorCode =
  | "REFUSED" | "SCOPE" | "NOT_FOUND" | "RATE_LIMITED" | "BAD_ANSWER" | "NETWORK" | "TIMEOUT" | "CANCELLED" | "PICTURE";

/** A Figma call that failed, as a sentence a person can act on. It never holds the token. */
export class FigmaError extends Error {
  constructor(readonly code: FigmaErrorCode, message: string, readonly retryAt: number | null = null) {
    super(message);
    this.name = "FigmaError";
  }
}

export type FigmaClientOptions = {
  token: string;
  signal?: AbortSignal;
  /** Called when Figma asks Realm to wait, with when it may call again. */
  onWait?: (until: number) => void;
  /** Tests only: a fake Figma on localhost. */
  base?: string;
  timeoutMs?: number;
  mostWaitMs?: number;
  now?: () => number;
};

type Query = Record<string, string | number | boolean | undefined>;

export type FigmaFile = {
  name?: string; version?: string; lastModified?: string;
  document?: { children?: { id: string; name?: string; type: string; children?: { id: string; name?: string; type: string; absoluteBoundingBox?: { width: number; height: number } | null }[] }[] };
  components?: Record<string, { key?: string; name?: string; componentSetId?: string }>;
  componentSets?: Record<string, { key?: string; name?: string }>;
};

/** The scope each kind of call needs, named in what a refusal says. */
const SCOPE_OF = { file: "file_content:read", library: "library_content:read", user: "current_user:read" } as const;
type Scope = keyof typeof SCOPE_OF;

/**
 * Figma's REST API, for one token and one job: every call can be cancelled through `signal` and times
 * out, at most `CALLS_AT_ONCE` are in flight, a 429 waits what `Retry-After` says (up to two minutes in
 * all), and nothing it throws or reports holds the token. While one 429's wait runs, every call waits
 * on it, so several refused at once wait once and send nothing until it ends. `calls` counts the
 * requests sent, waits included.
 */
export class FigmaClient {
  calls = 0;
  private waited = 0;
  private readonly base: string;
  private running = 0;
  private readonly queued: (() => void)[] = [];
  /** The wait Figma asked for, while it runs: every call holds until it ends. */
  private pause: Promise<void> | null = null;

  constructor(private readonly o: FigmaClientOptions) {
    this.base = o.base ?? FIGMA_API;
  }

  /** The account the token belongs to; null when the token cannot read it (no `current_user:read`). */
  async me(): Promise<{ handle: string } | null> {
    try {
      const me = await this.get<{ handle?: string; email?: string }>("/v1/me", {}, "user");
      return { handle: typeof me.handle === "string" && me.handle ? me.handle : "" };
    } catch (e) {
      if (e instanceof FigmaError && e.code === "SCOPE") return null;
      throw e;
    }
  }

  /**
   * Whether the token can use each scope an import needs, by asking for a file that does not exist: a
   * 404 (or 400) is a token Figma took, a 403 one it refused, with the scope it lacks when it says so.
   */
  async probe(scope: "file" | "library"): Promise<void> {
    const path = scope === "file" ? `/v1/files/${PROBE_KEY}/images` : `/v1/files/${PROBE_KEY}/components`;
    try {
      await this.get(path, {}, scope);
    } catch (e) {
      if (e instanceof FigmaError && e.code === "NOT_FOUND") return;
      throw e;
    }
  }

  file(key: string, depth: number): Promise<FigmaFile> {
    return this.get(`/v1/files/${key}`, { depth }, "file");
  }

  /** The nodes' trees, as few calls as the address length allows: one for any ordinary pick. */
  async nodes(key: string, ids: readonly string[]): Promise<FigmaNodes> {
    const out: FigmaNodes = {};
    await Promise.all(batches(ids).map(async (batch) => {
      const answer = await this.get<{ nodes?: FigmaNodes; err?: string | null }>(`/v1/files/${key}/nodes`, { ids: batch.join(",") }, "file");
      if (answer.err) throw new FigmaError("BAD_ANSWER", `Figma could not read those layers: ${this.hide(String(answer.err))}`);
      Object.assign(out, answer.nodes ?? {});
    }));
    return out;
  }

  /** Where Figma put a picture of each node, as SVG or as PNG at `scale`. A node Figma could not draw is null. */
  async images(key: string, ids: readonly string[], format: "svg" | "png", scale = 1): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    await Promise.all(batches(ids).map(async (batch) => {
      const query: Query = format === "svg"
        ? { ids: batch.join(","), format, svg_include_id: false, svg_simplify_stroke: true }
        : { ids: batch.join(","), format, scale };
      const answer = await this.get<{ images?: Record<string, string | null>; err?: string | null }>(`/v1/images/${key}`, query, "file");
      if (answer.err) throw new FigmaError("BAD_ANSWER", `Figma could not draw those layers: ${this.hide(String(answer.err))}`);
      Object.assign(out, answer.images ?? {});
    }));
    return out;
  }

  /** Where each image fill of the file is, by its `imageRef`. Figma gives every fill in the file. */
  async imageFills(key: string): Promise<Record<string, string | null>> {
    const answer = await this.get<{ images?: Record<string, string | null>; meta?: { images?: Record<string, string | null> } }>(`/v1/files/${key}/images`, {}, "file");
    return answer.meta?.images ?? answer.images ?? {};
  }

  /** A place among the calls in flight, taken in the order asked for. */
  private async slot(): Promise<void> {
    if (this.running < CALLS_AT_ONCE) { this.running++; return; }
    await new Promise<void>((r) => this.queued.push(r));
  }

  private release(): void {
    const next = this.queued.shift();
    if (next) next(); else this.running--;
  }

  private async get<T>(path: string, query: Query, scope: Scope): Promise<T> {
    await this.slot();
    try {
      return await this.send<T>(path, query, scope);
    } finally {
      this.release();
    }
  }

  private async send<T>(path: string, query: Query, scope: Scope): Promise<T> {
    const url = new URL(path, this.base);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    const now = this.o.now ?? Date.now;
    for (;;) {
      while (this.pause) await this.pause;
      this.checkCancelled();
      this.calls++;
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { "X-Figma-Token": this.o.token },
          // The token goes to Figma's host only, never on to wherever a redirect points.
          redirect: "error",
          signal: timed(this.o.signal, this.o.timeoutMs ?? CALL_TIMEOUT_MS),
        });
      } catch (e) {
        throw this.failed(e);
      }
      if (res.status === 429) {
        const seconds = retryAfter(res.headers.get("retry-after"));
        await res.body?.cancel();
        // Refused while another call's wait runs: it waits on that one rather than starting its own.
        if (this.pause) continue;
        const until = now() + seconds * 1000;
        if (this.waited + seconds * 1000 > (this.o.mostWaitMs ?? MOST_WAIT_MS)) {
          throw new FigmaError("RATE_LIMITED", `Figma is limiting this account's calls. Try again after ${clock(until)}.`, until);
        }
        this.o.onWait?.(until);
        this.waited += seconds * 1000;
        this.pause = sleep(seconds * 1000, undefined, { signal: this.o.signal }).catch(() => {}).finally(() => { this.pause = null; });
        continue;
      }
      const text = await res.text().catch((e: unknown) => { throw this.failed(e); });
      if (res.ok) {
        try { return JSON.parse(text) as T; } catch { throw new FigmaError("BAD_ANSWER", "Figma's answer could not be read."); }
      }
      throw this.refusal(res.status, text, scope);
    }
  }

  private refusal(status: number, text: string, scope: Scope): FigmaError {
    let said = "";
    try {
      const body = JSON.parse(text) as { err?: unknown; message?: unknown };
      said = String(body.err ?? body.message ?? "");
    } catch { /* not JSON */ }
    said = this.hide(said).slice(0, 200);
    if (status === 403 && /scope/i.test(said)) {
      return new FigmaError("SCOPE", `This token does not have the ${SCOPE_OF[scope]} scope. Make a token in Figma that has it.`);
    }
    if (status === 403) return new FigmaError("REFUSED", "Figma refused the token. It may have expired or been revoked, or its account cannot open this file.");
    if (status === 404 || status === 400) return new FigmaError("NOT_FOUND", "Figma has no file at that link that this token can open.");
    return new FigmaError("BAD_ANSWER", `Figma answered ${status}${said ? `: ${said}` : ""}.`);
  }

  private failed(e: unknown): FigmaError {
    if (this.o.signal?.aborted) return new FigmaError("CANCELLED", "The import was cancelled.");
    if ((e as Error)?.name === "TimeoutError") return new FigmaError("TIMEOUT", "Figma did not answer in time. Try again.");
    return new FigmaError("NETWORK", "Realm could not reach Figma. Check the connection and try again.");
  }

  private checkCancelled(): void {
    if (this.o.signal?.aborted) throw new FigmaError("CANCELLED", "The import was cancelled.");
  }

  /** Figma's own words, without the token should they ever echo it. */
  private hide(text: string): string {
    return this.o.token ? text.split(this.o.token).join("…") : text;
  }
}

/** A key no file has, for `probe`. */
const PROBE_KEY = "0000000000000000000000";

function batches(ids: readonly string[]): string[][] {
  const out: string[][] = [];
  let batch: string[] = [];
  let length = 0;
  for (const id of ids) {
    if (batch.length && length + id.length + 1 > IDS_PER_ADDRESS) { out.push(batch); batch = []; length = 0; }
    batch.push(id);
    length += id.length + 1;
  }
  if (batch.length) out.push(batch);
  return out;
}

/** `Retry-After` in seconds, as Figma sends it; a minute when it is missing or not a number. */
function retryAfter(value: string | null): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : 60;
}

const clock = (at: number): string => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function timed(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/* ── Pictures ──────────────────────────────────────────────────────────────────────────────────── */

export type PictureKind = "svg" | "png" | "image";

export type PictureOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  mostBytes?: number;
  /** Tests only: `http:` for a fake picture host on localhost. */
  protocols?: readonly string[];
  /** Whether a picture may be fetched from this address of this host. Public addresses only, unless a test says otherwise. */
  allowAddress?: (address: string, host: string) => boolean;
};

/** Ranges `classifyAddress` counts as public that no picture host is on: this network, multicast, reserved, benchmarking, NAT64. */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["224.0.0.0", 4], ["240.0.0.0", 4], ["198.18.0.0", 15]] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["fec0::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv6");

/** An IPv4 address written as IPv6 (`::ffff:7f00:1`, `::ffff:127.0.0.1`) as that IPv4 address. */
function unmapped(address: string): string {
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (hex) {
    const [a, b] = [Number.parseInt(hex[1]!, 16), Number.parseInt(hex[2]!, 16)];
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;
}

export function publicAddress(address: string): boolean {
  const a = unmapped(address);
  const family = isIP(a);
  if (!family) return false;
  return classifyAddress(a) === "public" && !NOT_PUBLIC.check(a, family === 4 ? "ipv4" : "ipv6");
}

/**
 * A picture from an address Figma handed back, fetched without the token: https only, each redirect
 * checked again, never to a private or loopback address (checked on the address the name resolves to,
 * as the connection is made), at most `mostBytes`, and the bytes checked to be what they claim.
 */
export async function fetchPicture(url: string, kind: PictureKind, o: PictureOptions = {}): Promise<Uint8Array> {
  const protocols = o.protocols ?? ["https:"];
  const allow = o.allowAddress ?? publicAddress;
  const most = o.mostBytes ?? PICTURE_MOST_BYTES;
  const signal = timed(o.signal, o.timeoutMs ?? PICTURE_TIMEOUT_MS);
  let at: URL;
  try { at = new URL(url); } catch { throw new FigmaError("PICTURE", "Figma gave a picture address Realm could not read."); }
  for (let hop = 0; ; hop++) {
    if (!protocols.includes(at.protocol)) throw new FigmaError("PICTURE", `A picture's address is ${at.protocol.replace(":", "")}, not https, so Realm did not fetch it.`);
    const host = at.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !allow(host, host)) throw refusedAddress();
    const res = await get(at, signal, guardedLookup(allow), o.signal);
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      if (hop >= MOST_REDIRECTS) throw new FigmaError("PICTURE", "A picture's address redirected too many times.");
      try { at = new URL(res.headers.location, at); } catch { throw new FigmaError("PICTURE", "A picture's address redirected somewhere Realm could not read."); }
      continue;
    }
    if (res.statusCode !== 200) { res.resume(); throw new FigmaError("PICTURE", `A picture could not be fetched (${res.statusCode}).`); }
    const bytes = await readCapped(res, most, signal);
    if (!isKind(bytes, kind)) throw new FigmaError("PICTURE", `A picture Figma gave is not the ${kind === "image" ? "PNG, JPEG, GIF or WebP" : kind.toUpperCase()} it was asked for.`);
    return bytes;
  }
}

const refusedAddress = () => new FigmaError("PICTURE", "A picture's address leads to a private or local address, so Realm did not fetch it.");

/** A lookup that answers only addresses `allow` takes, so the connection is made to the address that was checked. */
function guardedLookup(allow: (address: string, host: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, "", 4);
      const list = addresses as LookupAddress[];
      if (!list.length || list.some((a) => !allow(a.address, hostname))) return callback(refusedAddress() as NodeJS.ErrnoException, "", 4);
      if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      callback(null, list[0]!.address, list[0]!.family);
    });
  };
}

function get(url: URL, signal: AbortSignal, lookup: LookupFunction, cancel: AbortSignal | undefined): Promise<IncomingMessage> {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, { method: "GET", lookup, signal, headers: { accept: "image/*" } }, resolve);
    req.on("error", (e) => reject(pictureFailure(e, signal, cancel)));
    req.end();
  });
}

function pictureFailure(e: unknown, signal: AbortSignal, cancel: AbortSignal | undefined): FigmaError {
  if (e instanceof FigmaError) return e;
  if (cancel?.aborted) return new FigmaError("CANCELLED", "The import was cancelled.");
  if (signal.aborted) return new FigmaError("TIMEOUT", "A picture took too long to fetch.");
  return new FigmaError("PICTURE", "A picture could not be fetched.");
}

function readCapped(res: IncomingMessage, most: number, signal: AbortSignal): Promise<Uint8Array> {
  const declared = Number(res.headers["content-length"]);
  if (Number.isFinite(declared) && declared > most) {
    res.destroy();
    return Promise.reject(new FigmaError("PICTURE", "A picture is larger than Realm takes."));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on("data", (c: Buffer) => {
      size += c.length;
      if (size > most) { res.destroy(); reject(new FigmaError("PICTURE", "A picture is larger than Realm takes.")); return; }
      chunks.push(c);
    });
    res.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    res.on("error", () => reject(new FigmaError(signal.aborted ? "TIMEOUT" : "PICTURE", "A picture could not be fetched.")));
  });
}

const SVG_START = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i;

function isKind(bytes: Uint8Array, kind: PictureKind): boolean {
  if (kind === "svg") return SVG_START.test(Buffer.from(bytes.subarray(0, 4096)).toString("utf8"));
  if (kind === "png") return PICTURE_TYPES[0]![1](bytes);
  return PICTURE_TYPES.some(([, is]) => is(bytes));
}
