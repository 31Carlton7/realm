import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { SimulatorAxElement, SimulatorAxTree, SimulatorCameraSource, SimulatorEvent, SimulatorScreen, SimulatorUiState } from "@realm/contracts";

/**
 * The `serve-sim` daemon: what Realm asks it for, and what it answers with.
 *
 * Realm never parses the human-readable banner — the CLI prints JSON for exactly this, and the
 * banner is the thing that changes between releases. Everything below reads `--list`/`--detach`
 * output, or an HTTP route on the daemon itself.
 *
 * The daemon outlives the command that starts it (`--detach`), which is why nothing here holds a
 * child process handle. That is also the honest shape of the thing: a stream belongs to the DEVICE,
 * two panes on one simulator share it, and closing a pane must not take the other one's pixels away.
 */

/** The serve-sim release Realm runs. Pinned because 0.1.49 added a WebSocket Origin check that broke
 *  the simulator pane's input (#776) with no change on Realm's side — so a bump is deliberate, and
 *  needs the simulator pane proven again against the new release. */
const SERVE_SIM_VERSION = "0.1.49";
const SERVE_SIM_PACKAGE = `serve-sim@${SERVE_SIM_VERSION}`;

/** How Realm runs the CLI. An installed `serve-sim` is preferred over `npx`, which needs the network
 *  the first time and takes seconds every time; the env var is the escape hatch and the test seam. */
export function serveSimCommand(env: NodeJS.ProcessEnv = process.env): { bin: string; prefix: string[] } {
  const override = env.REALM_SERVE_SIM_BIN?.trim();
  if (override) return { bin: override, prefix: [] };
  return { bin: "npx", prefix: ["--yes", SERVE_SIM_PACKAGE] };
}

/** How long a tree read waits for the daemon. */
export const AX_READ_TIMEOUT_MS = 8_000;

/** A tree read the daemon did not answer in time. Unlike a 503 this is not "not yet": asking again
 *  waits the whole timeout again. */
export class AxReadTimedOut extends Error {
  constructor() { super(`serve-sim did not answer the accessibility tree read within ${AX_READ_TIMEOUT_MS / 1000} s`); }
}

/** How long the binary npx resolved is used before npx is asked again. */
const RESOLVED_FOR_MS = 24 * 60 * 60 * 1000;
/** After npx could not name a binary, how long every call goes through npx before asking again. */
const UNRESOLVED_FOR_MS = 60 * 1000;

/**
 * The path of the `serve-sim` binary in npx's cache, installing the pinned release first if it has
 * to — or null when npx could not say. Every `npx` call starts npm first (about 0.5 s with the
 * release already cached, near 3 s when it has to fetch it); the binary itself answers `--list` in
 * under 0.1 s.
 */
async function resolveServeSimBin(exec: ServeSimExec): Promise<string | null> {
  const r = await exec("npx", ["--yes", "--package", SERVE_SIM_PACKAGE, "--call", "command -v serve-sim"], 180_000);
  const path = r.stdout.trim().split("\n").pop()?.trim() ?? "";
  return r.code === 0 && isAbsolute(path) ? path : null;
}

/** One running stream, as `--list` describes it. The URLs are loopback and already inside the
 *  renderer's `img-src`/`connect-src`, which is why they can be handed to the pane verbatim. */
export type ServeSimStream = { running: boolean; device: string | null; url: string | null; streamUrl: string | null; wsUrl: string | null; port: number | null; pid: number | null };

const NOTHING: ServeSimStream = { running: false, device: null, url: null, streamUrl: null, wsUrl: null, port: null, pid: null };

/**
 * The JSON line in whatever the CLI printed.
 *
 * `--list` with nothing running prints `{"running":false}`, and `--detach` prints the stream it just
 * started with no `running` field at all — so a payload carrying a `streamUrl` IS a running stream,
 * and that is what this asserts rather than the flag.
 */
export function parseStream(stdout: string): ServeSimStream {
  for (const line of stdout.split("\n").map((l) => l.trim()).reverse()) {
    if (!line.startsWith("{")) continue;
    let v: Record<string, unknown>;
    try { v = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    const str = (k: string): string | null => (typeof v[k] === "string" && v[k] !== "" ? (v[k] as string) : null);
    const streamUrl = str("streamUrl");
    if (!streamUrl) return { ...NOTHING, running: v.running === true };
    return {
      running: true, device: str("device"), url: str("url"), streamUrl, wsUrl: str("wsUrl"),
      port: typeof v.port === "number" ? v.port : null,
      pid: typeof v.pid === "number" ? v.pid : null,
    };
  }
  return NOTHING;
}

/**
 * `serve-sim ui status --json` → what each option is set to.
 *
 * Every value is taken as a STRING whatever it is: the device is the authority on its own settings,
 * and an option Realm has never heard of arriving from a newer serve-sim must reach the menu rather
 * than be dropped on the way. Anything that is not a flat object of strings is no answer at all.
 */
export function parseUiState(stdout: string): SimulatorUiState | null {
  for (const line of stdout.split("\n").map((l) => l.trim()).reverse()) {
    if (!line.startsWith("{")) continue;
    try {
      const v = JSON.parse(line) as Record<string, unknown>;
      const out: SimulatorUiState = {};
      for (const [k, value] of Object.entries(v)) if (typeof value === "string") out[k] = value;
      return Object.keys(out).length > 0 ? out : null;
    } catch { continue; }
  }
  return null;
}

/**
 * `/helper/<udid>/ax` → the tree, flattened.
 *
 * What arrives is an ARRAY of root nodes, each `{ AXLabel, AXValue, AXUniqueId, enabled, frame,
 * type, role_description?, children }`, and the frames are in POINTS — the root Application node on
 * a 1320×2868 iPhone reports 440×956. That shape was read off the running daemon rather than out of
 * the skill's write-up, which describes an older `{screen, elements}` body that this build does not
 * send; a parser written from the documentation would find nothing at all.
 *
 * Flattened because a tree is what the device has and a LIST is what a pane can draw and a person
 * can scan. The index path is kept as the handle, so an element can still be spoken about after the
 * list has been sorted or filtered.
 */
export function parseAxTree(body: string): SimulatorAxTree | null {
  let roots: unknown;
  try { roots = JSON.parse(body); } catch { return null; }
  const list = Array.isArray(roots) ? roots : [roots];
  const root = list[0] as Record<string, unknown> | undefined;
  if (!root || typeof root !== "object") return null;
  const rootFrame = frameOf(root);
  if (!rootFrame) return null;
  const elements: SimulatorAxElement[] = [];
  const walk = (node: Record<string, unknown>, path: string, depth: number): void => {
    const frame = frameOf(node);
    // The Application node is the SCREEN, not an element on it: an overlay that drew it would put a
    // box around everything and call it a control.
    if (frame && depth > 0) {
      elements.push({
        path,
        label: str(node.AXLabel),
        value: str(node.AXValue),
        role: str(node.type) || str(node.role_description) || "Element",
        id: typeof node.AXUniqueId === "string" && node.AXUniqueId ? node.AXUniqueId : null,
        enabled: node.enabled !== false,
        frame,
        depth,
      });
    }
    const kids = Array.isArray(node.children) ? (node.children as Record<string, unknown>[]) : [];
    kids.forEach((k, i) => walk(k, path === "" ? String(i) : `${path}.${i}`, depth + 1));
  };
  list.forEach((n, i) => walk(n as Record<string, unknown>, String(i), 0));
  // Points: the tree itself reports them, and a 1320x2868 iPhone says 440x956 here.
  return { screen: { width: rootFrame.width, height: rootFrame.height }, units: "points", app: str(root.AXLabel), elements };
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const frameOf = (node: Record<string, unknown>): { x: number; y: number; width: number; height: number } | null => {
  const f = node.frame as Record<string, unknown> | undefined;
  if (!f || typeof f !== "object") return null;
  const n = (k: string) => (typeof f[k] === "number" ? (f[k] as number) : null);
  const [x, y, width, height] = [n("x"), n("y"), n("width"), n("height")];
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
};

/** `event-log --json` → the lines worth showing. The payload carries a `details` object per event
 *  that is the whole frame that was sent; the summary is what a person reads. */
export function parseEvents(stdout: string): SimulatorEvent[] {
  for (const line of stdout.split("\n").map((l) => l.trim()).reverse()) {
    if (!line.startsWith("{")) continue;
    try {
      const v = JSON.parse(line) as { events?: unknown };
      if (!Array.isArray(v.events)) continue;
      return (v.events as Record<string, unknown>[]).map((e) => ({
        source: str(e.source), kind: str(e.kind) || str(e.action),
        summary: str(e.summary), at: typeof e.at === "string" ? e.at : typeof e.time === "string" ? e.time : null,
      }));
    } catch { continue; }
  }
  // The CLI pretty-prints its JSON, so the last LINE is rarely the whole payload — fall back to
  // parsing the lot, which is what a multi-line body needs.
  try {
    const v = JSON.parse(stdout) as { events?: unknown };
    if (Array.isArray(v.events)) {
      return (v.events as Record<string, unknown>[]).map((e) => ({
        source: str(e.source), kind: str(e.kind) || str(e.action),
        summary: str(e.summary), at: typeof e.at === "string" ? e.at : null,
      }));
    }
  } catch { /* not JSON at all */ }
  return [];
}

/**
 * Where serve-sim keeps a record of each stream it is running: `server-<udid>.json` in
 * `<tmpdir>/serve-sim`, read out of its own `state.ts`. `--list` is nothing more than those files
 * with the dead pids dropped, which is why a child `--list` spawned from this process sees exactly
 * this directory — it inherits the same TMPDIR. The env var is the test seam.
 */
export function serveSimStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.REALM_SERVE_SIM_STATE_DIR?.trim() || join(tmpdir(), "serve-sim");
}

/** One state file → the device it streams and the loopback port it holds, or null for anything that
 *  is not one. A record with no port is no claim on any URL, and is dropped rather than guessed at. */
export function parseClaim(body: string): { device: string; port: number } | null {
  try {
    const v = JSON.parse(body) as { device?: unknown; port?: unknown };
    if (typeof v.device !== "string" || v.device === "" || typeof v.port !== "number" || !Number.isInteger(v.port) || v.port <= 0) return null;
    return { device: v.device, port: v.port };
  } catch { return null; }
}

/** serve-sim reports `{"width":0,"height":0}` until the capture engine has a frame — a number nobody
 *  can scale a pane to. Treated as "not yet", not as a screen. */
export function parseScreen(body: string): SimulatorScreen | null {
  try {
    const v = JSON.parse(body) as { width?: unknown; height?: unknown; orientation?: unknown };
    if (typeof v.width !== "number" || typeof v.height !== "number" || v.width <= 0 || v.height <= 0) return null;
    return { width: Math.round(v.width), height: Math.round(v.height), orientation: typeof v.orientation === "string" ? v.orientation : "portrait" };
  } catch { return null; }
}

/** One run of a command. `missing` is a binary that is not there at all, which for a cached
 *  serve-sim means npx's cache was cleared under it. */
export type ServeSimExec = (bin: string, args: string[], timeout: number) => Promise<{ code: number; stdout: string; stderr: string; missing?: boolean }>;

const run: ServeSimExec = (bin, args, timeout) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : err ? 1 : 0;
      const missing = (err as { code?: unknown } | null)?.code === "ENOENT";
      resolve({ code, stdout: stdout ?? "", stderr: (stderr ?? "") || (err ? String(err.message) : ""), missing });
    });
  });

export type ServeSim = {
  /** The stream for one device, or `NOTHING`. Adopting one that is already up is the whole reason
   *  this is asked before anything is started — a simulator someone served from a terminal, or from
   *  the ios-simulator skill, is a simulator this pane can just show. */
  find(udid: string): Promise<ServeSimStream>;
  /**
   * Every port serve-sim has RECORDED a stream on, read straight off its state files — no process
   * spawned, and no pid checked. A record can outlive its daemon, so this answers "which device might
   * be on that port", never "is a stream running": `find` is the one that knows, and a caller that
   * acts on a claim confirms it there first. What this buys is the negative, for free: a port no
   * record names is a port serve-sim is not streaming on.
   */
  claims(): Promise<{ device: string; port: number }[]>;
  start(udid: string): Promise<{ stream: ServeSimStream; detail: string }>;
  kill(udid: string): Promise<void>;
  /** The device's framebuffer size, once there is one. */
  screen(stream: ServeSimStream, udid: string): Promise<SimulatorScreen | null>;
  /** Every simulator-wide UI option and its current value, or null when the CLI could not answer. */
  ui(udid: string): Promise<SimulatorUiState | null>;
  /**
   * Set one option. Answers with what the device reports AFTERWARDS rather than with the value that
   * was asked for: `serve-sim ui <option> <value>` prints nothing on success, and an option that
   * silently refused would otherwise leave the menu showing a state the phone is not in.
   */
  setUi(udid: string, option: string, value: string): Promise<{ ok: boolean; state: SimulatorUiState | null; detail: string }>;
  /** One `didReceiveMemoryWarning` to the foreground app. */
  memoryWarning(udid: string): Promise<{ ok: boolean; detail: string }>;
  /** A CoreAnimation debug overlay on or off. */
  caDebug(udid: string, option: string, on: boolean): Promise<{ ok: boolean; detail: string }>;
  /** The foreground app's accessibility tree — what is actually on screen, by name rather than by
   *  pixel. Null when the daemon has no answer yet (the AX framework warms up after a boot); an
   *  `AxReadTimedOut` when it gave no answer at all in time. */
  ax(stream: ServeSimStream, udid: string): Promise<SimulatorAxTree | null>;
  /** Grant, revoke or reset one permission for one app. */
  permission(udid: string, action: string, permission: string, bundleId: string): Promise<{ ok: boolean; detail: string }>;
  /** Launch an app with a synthetic camera feed injected into it. */
  camera(udid: string, bundleId: string, source: SimulatorCameraSource): Promise<{ ok: boolean; detail: string }>;
  /** Hot-swap the feed of a camera helper that is already attached. */
  cameraSwitch(udid: string, source: SimulatorCameraSource): Promise<{ ok: boolean; detail: string }>;
  cameraStop(udid: string): Promise<{ ok: boolean; detail: string }>;
  /** This Mac's own cameras, for the `webcam` source. */
  webcams(): Promise<string[]>;
  eventLog(udid: string, limit: number): Promise<SimulatorEvent[]>;
};

/** The CLI flags one camera source is. Kept beside the type it switches on so a new source cannot be
 *  added to the contract without the command that serves it. */
const cameraArgs = (source: SimulatorCameraSource): string[] => {
  if (source.kind === "file") return ["--file", source.path];
  if (source.kind === "webcam") return source.name ? ["--webcam", source.name] : ["--webcam"];
  return [];
};

export function serveSim(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch, exec: ServeSimExec = run): ServeSim {
  const named = serveSimCommand(env);
  /* Without a binary named, npx is asked once where its copy is, and that copy is run from then on.
     Shared, so the calls that arrive while npx is still installing wait for the one answer. */
  let command: { at: number; for: number; answer: Promise<{ bin: string; prefix: string[] }> } | null = null;
  const current = () => {
    if (named.bin !== "npx") return Promise.resolve(named);
    if (!command || Date.now() - command.at > command.for) {
      const asked = { at: Date.now(), for: RESOLVED_FOR_MS, answer: Promise.resolve(named) };
      asked.answer = resolveServeSimBin(exec).then((bin) => {
        if (bin) return { bin, prefix: [] };
        asked.for = UNRESOLVED_FOR_MS;
        return named;
      });
      command = asked;
    }
    return command.answer;
  };
  const cli = async (args: string[], timeout: number) => {
    const { bin, prefix } = await current();
    const r = await exec(bin, [...prefix, ...args], timeout);
    if (!r.missing || bin === named.bin) return r;
    // npx's cache was cleared since the binary was found: npx again, which installs it again.
    command = null;
    const again = await current();
    return exec(again.bin, [...again.prefix, ...args], timeout);
  };
  return {
    async find(udid) {
      const r = await cli(["--list", udid], 60_000);
      return r.code === 0 ? parseStream(r.stdout) : NOTHING;
    },
    async claims() {
      const dir = serveSimStateDir(env);
      let names: string[];
      try { names = await readdir(dir); } catch { return []; } // no directory: serve-sim has never run as this user
      const files = names.filter((n) => n.startsWith("server-") && n.endsWith(".json"));
      const read = await Promise.all(files.map((n) => readFile(join(dir, n), "utf8").then(parseClaim, () => null)));
      return read.filter((c): c is { device: string; port: number } => c !== null);
    },
    async start(udid) {
      // `-q` is JSON-only: the banner is what a human reads and what a parser trips over.
      const r = await cli(["--detach", "-q", udid], 180_000);
      const stream = parseStream(r.stdout);
      return { stream, detail: stream.streamUrl ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async kill(udid) {
      await cli(["--kill", udid], 60_000);
    },
    async screen(stream, udid) {
      if (!stream.url) return null;
      try {
        const res = await fetchImpl(`${stream.url}/helper/${encodeURIComponent(udid)}/config`, { signal: AbortSignal.timeout(4_000) });
        return res.ok ? parseScreen(await res.text()) : null;
      } catch { return null; }
    },
    async ui(udid) {
      const r = await cli(["ui", "status", "--json", "-d", udid], 60_000);
      return r.code === 0 ? parseUiState(r.stdout) : null;
    },
    async setUi(udid, option, value) {
      const r = await cli(["ui", option, value, "-d", udid], 60_000);
      // The CLI prints its own accepted set on a bad value; that sentence is better than any
      // paraphrase, so it travels to the pane whole.
      const detail = r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim().split("\n")[0] ?? `serve-sim exited ${r.code}`;
      return { ok: r.code === 0, state: await this.ui(udid), detail };
    },
    async memoryWarning(udid) {
      const r = await cli(["memory-warning", "-d", udid], 60_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async caDebug(udid, option, on) {
      const r = await cli(["ca-debug", option, on ? "on" : "off", "-d", udid], 60_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async ax(stream, udid) {
      if (!stream.url) return null;
      try {
        // Scoped to the device, like `/config`: the unscoped `/ax` answers with an SSE keepalive and
        // no tree, which reads as "no elements" rather than as "wrong route".
        const res = await fetchImpl(`${stream.url}/helper/${encodeURIComponent(udid)}/ax`, { signal: AbortSignal.timeout(AX_READ_TIMEOUT_MS) });
        return res.ok ? parseAxTree(await res.text()) : null;
      } catch (e) {
        if (e instanceof Error && e.name === "TimeoutError") throw new AxReadTimedOut();
        return null;
      }
    },
    async permission(udid, action, permission, bundleId) {
      const r = await cli(["permissions", action, permission, bundleId, "-d", udid], 60_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async camera(udid, bundleId, source) {
      // Minutes, not seconds: the first run builds the injector dylib, and a timeout here would
      // leave the build running with nobody waiting for it.
      const r = await cli(["camera", bundleId, ...cameraArgs(source), "-d", udid], 300_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async cameraSwitch(udid, source) {
      const arg = source.kind === "file" ? source.path : source.kind === "webcam" ? (source.name ?? "webcam") : "placeholder";
      const r = await cli(["camera", "switch", arg, "-d", udid], 60_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async cameraStop(udid) {
      const r = await cli(["camera", "--stop-webcam", "-d", udid], 60_000);
      return { ok: r.code === 0, detail: r.code === 0 ? "" : `${r.stdout}${r.stderr}`.trim() || `serve-sim exited ${r.code}` };
    },
    async webcams() {
      const r = await cli(["camera", "--list-webcams"], 60_000);
      if (r.code !== 0) return [];
      // One name per line, minus the CLI's own furniture: a bullet, a heading, npx's noise.
      return r.stdout.split("\n").map((l) => l.replace(/^[\s•*-]+/, "").trim())
        .filter((l) => l && !/^(usage|host camera|npm|serve-sim)/i.test(l));
    },
    async eventLog(udid, limit) {
      const r = await cli(["event-log", "--json", "-n", String(limit), "-d", udid], 60_000);
      return r.code === 0 ? parseEvents(r.stdout) : [];
    },
  };
}
