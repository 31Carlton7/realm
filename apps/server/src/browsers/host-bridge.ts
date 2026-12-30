import { randomBytes } from "node:crypto";
import { SECURITY_CODE_WAIT_MS, type PaneHealth } from "@realm/contracts";
import type { WebSocket } from "ws";
import type { RpcServer } from "../rpc/server";

/** Ops the bridge is willing to relay — one place that names the protocol, shared (by convention, the
 *  two processes compile separately) with Electron main's dispatcher. Anything else is refused here,
 *  so a typo'd op fails loudly at the caller instead of timing out against a confused host. */
export const BROWSER_HOST_OPS = [
  "describe", "snapshot", "read", "act", "navigate", "screenshot",
  /** Enrolled sign-ins, metadata only (`BrowserCredential` has no value field). */
  "credentials",
  /** Type one enrolled sign-in into a ref. The VALUE never crosses this bridge in either direction:
   *  the request carries a `credentialId`, the answer carries `{ ok, detail }`. Everything secret
   *  happens on the far side, inside Electron main. */
  "fillCredential",
  /** The person answered "Always allow" on a fill's card: main keeps it, sealed, for that one password
   *  on that one exact origin. It removes the card for later fills there and nothing else — the
   *  profile's unlock policy still applies — and it carries no value either way. */
  "credentialAllow",
  /** Security codes (`security-codes.ts` in main): whether the person's switch is on, and the fill of
   *  the code that just arrived into a ref. Like `fillCredential`, the CODE never crosses this bridge:
   *  the request carries a ref and the card's origin, the answer `{ ok, detail }`. */
  "codesEnabled",
  "fillCode",
  /** Stop a `fillCode` still waiting for its code, because the agent's call was cancelled. */
  "fillCodeCancel",
  /** Whether the person let agents finish sign-ins (main's `agent-signins.ts`): no card for a code
   *  fill or an own-site password fill. Main's file; no op writes it. */
  "signinsEnabled",
  /**
   * Hand realm-server the `oauth` domain key from main's safeStorage-anchored keyring, so
   * `readOauthState` can stay synchronous while tokens stop being plaintext in `realm.db`.
   *
   * There is deliberately no op that exports the `credential` key, and no op that opens a blob on
   * main's behalf. Both would be short additions, and either would undo the reason this list is
   * enumerated in one place.
   */
  "oauthKey",
  /** The `machine` domain key (Plan 25 W3), for the RFB handshakes realm-server performs itself. */
  "machineKey",
  /** The `eggs` domain key: what lets realm-server remember the word a friend group typed, rather
   *  than asking for it at every launch. Its own domain, so a blob sealed here cannot be opened as
   *  a machine password — `secret-box` mixes the domain in as AAD. */
  "eggsKey",
  /** The `remote` domain key (Plan 28), which seals this Mac's Realm Mobile identity: realm-server
   *  dials the relay and runs every phone's handshake, so it is what has to open the private keys. */
  "remoteKey",
  /** Arm a one-shot download grant, click the ref, and await the file. The DIRECTORY is decided
   *  server-side (`spaceDownloadDir`) and travels with the op — main never picks a path, and
   *  the page never influences one. */
  "download",
  /** Put files INTO a page (Plan 26). The PATHS are decided server-side — resolved, symlink-checked,
   *  confined to the approved roots, refused if they name a secret, and approved by the user — and
   *  travel with the op as absolutes. Main never reads a path off the page and never widens the
   *  list it was given; its whole job is getting those files onto the right node without macOS's
   *  modal open panel ever appearing. */
  "upload",
  /** Cancel a file chooser Realm intercepted, so a click that opened a picker by mistake is
   *  recoverable from the agent's side rather than needing the user. */
  "dismissDialog",
  /** Whether a pane's page still answers, asked after an op on it ran out its minute: main reloads a
   *  renderer that crashed and says so, says a live one that did not answer is unresponsive (and
   *  leaves it be), or says the view is gone. */
  "paneHealth",
  /** The browser panes with a page loaded now, which a phone may watch (mobile.v1). */
  "phoneViews",
  /** A pane's page for a phone, its password fields covered in main before the picture leaves it.
   *  Never loads a page that is not loaded. */
  "phoneFrame",
] as const;

/**
 * The computer-use ops, relayed over the SAME socket. There is one main↔server connection and one
 * registered executor, so a second bridge would be a parallel copy of this file's reconnect,
 * timeout and supersede handling for no gain — but the two op families are named separately because
 * they answer to different hosts in main and have nothing else in common.
 */
export const COMPUTER_HOST_OPS = [
  /** Running apps, plus both TCC grants — the grant state rides along so an empty or failing list is
   *  never ambiguous between "nothing is running" and "nothing is permitted". */
  "computerListApps",
  /** One JPEG of an app's windows (Plan 25 W7), for a `mac` machine's pane and driver. Deliberately
   *  a one-shot rather than a stream: 30fps of base64 through the JSON-RPC socket would put megabytes
   *  a second alongside session events, and a poll at 1–2fps is honest for "watch an agent work". */
  "machineCaptureOnce",
  "computerSnapshot",
  "computerAct",
] as const;

/**
 * Realm driving its OWN window, over the same socket again. A third family rather than a member of
 * either: these do not address a browser id and they do not address a Mac application — their target
 * is the one window this bridge is already talking through, which is a different kind of thing from
 * both and is worth being unable to confuse with either.
 */
export const APP_HOST_OPS = [
  /** A fused DOM+accessibility snapshot of Realm's own interface, with the same `[ref=N]` a page gets. */
  "appSnapshot",
  /** One act dispatched into Realm's window. Refuses, in main against the live DOM, anything inside
   *  a surface the renderer marked `NO_AGENT_ATTR` — see `app-drive.ts`. */
  "appAct",
] as const;

/**
 * What the resource report asks the app (`resources/`). Main answers with no window: it names its own
 * processes — which renderer is a window, which a browser pane's view — and sizes none of them.
 */
export const RESOURCE_HOST_OPS = [
  /** Every Electron process, labelled (main's `app-metrics.ts`). */
  "appMetrics",
  /** Discard browser panes hidden past a window, in every window (main's `HiddenViews.sweep`), sparing
   *  what the page or an agent is still using. Answers what went and what stayed. */
  "browserSweep",
  /** Unload Realm windows nobody has focused past a window (main's `WindowIdle.sweep`), sparing the one
   *  in front and any an agent, a session's work or live audio still needs. Answers what went and what stayed. */
  "windowSweep",
] as const;

/** Boards: a picture of a screen card, drawn in main's hidden window (`main/canvas-snap.ts`). */
export const CANVAS_HOST_OPS = ["cardPicture"] as const;

export const HOST_OPS = [...BROWSER_HOST_OPS, ...COMPUTER_HOST_OPS, ...APP_HOST_OPS, ...RESOURCE_HOST_OPS, ...CANVAS_HOST_OPS] as const;
/** Every op the bridge will relay, of either family. */
export type HostOp = (typeof HOST_OPS)[number];

/** How long one op may run before the bridge gives up on it. Snapshot fuses four CDP calls plus a
 *  listener sweep; a heavy page can take seconds — but a minute means the view is gone or the page is
 *  hung, and the agent deserves an answer either way. */
const OP_TIMEOUT_MS = 60_000;

/** Ops that run longer than that by design: a code fill waits for its code to arrive. */
const LONG_OP_TIMEOUT_MS: Partial<Record<HostOp, number>> = { fillCode: SECURITY_CODE_WAIT_MS + 30_000 };

/** How long main gets to answer `paneHealth`. It answers from main itself, past a page that may be
 *  hung, so a few seconds of silence means main is the one not answering. */
const HEALTH_TIMEOUT_MS = 5_000;

/** Ops that can wait on the person — the fill unlocks the sign-in the way the profile says, Touch ID
 *  by default — so a minute without an answer says nothing about the pane. */
const PERSON_OPS: ReadonlySet<string> = new Set(["fillCredential", "fillCode", "credentialAllow"]);

export const PANE_RESTARTED_ERROR =
  "The page in the browser pane crashed and was reloaded, so the refs you had are gone. Open the page again: browser_snapshot to read it as it is now, or browser_navigate to load a page.";
export const PANE_NOT_RESPONDING_ERROR =
  "The page is not responding: it did not answer a quick check. Realm left it as it is, so nothing on it is lost, and each call checks it again and goes through once it answers. browser_navigate starts it over in a fresh page, dropping anything on it that was not saved.";
export const PANE_GONE_ERROR = "The browser pane's host is gone; reopen the page with browser_open.";
export const HOST_HUNG_ERROR =
  `Realm's browser host is not answering — a check on the pane got no reply in ${HEALTH_TIMEOUT_MS / 1000}s — so no browser tool can reach a pane. Ask the user to quit and reopen Realm, then try again.`;

/** Why calls on a pane fail at once: its renderer crashed and it was reloaded (until it is read or
 *  navigated again), its page is not responding, it is gone, or main stopped answering. All but the
 *  first are checked again before each call. */
export type Verdict = Exclude<PaneHealth, "ok"> | "hung";

const VERDICT_ERRORS: Record<Verdict, string> = { restarted: PANE_RESTARTED_ERROR, unresponsive: PANE_NOT_RESPONDING_ERROR, gone: PANE_GONE_ERROR, hung: HOST_HUNG_ERROR };

/** The ops that open a restarted pane's page again, and so lift its verdict. */
const REOPENING_OPS: ReadonlySet<string> = new Set(["snapshot", "navigate"]);

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * How much of Realm is actually here.
 *
 * Once the server outlives the app there are three states, not two, and every degradation decision
 * hangs off which one we are in:
 *
 *   - `window` — Electron is running with a window open. Everything works.
 *   - `no-window` — Electron is running as a menu-bar resident. Computer use, the Keychain keys and
 *     OS notifications still work; anything needing a browser pane does not.
 *   - `headless` — no Electron at all. Agents, runs, schedules, terminals and the relay work; nothing
 *     that needs a screen does.
 *
 * The distinction is what lets a refusal say something true. "Realm's window is closed — open it from
 * the menu bar" and "Realm is not running" are different problems with different fixes, and a single
 * "not connected" message would be wrong for one of them every time.
 */
export type HostLevel = "window" | "no-window" | "headless";

/**
 * The server half of the main↔server browser bridge (Plan 11 W3).
 *
 * The `WebContentsView`s and their `webContents.debugger` live in Electron main; the agent tools live
 * here in realm-server (on the MCP gateway). This class is the seam between them: Electron main
 * connects to the RPC socket like any client, calls `browserHost.register`, and from then on every
 * tool's CDP work travels out as a targeted `browserHost.op` event and comes back as a
 * `browserHost.result` call. One host at a time — a second register supersedes the first (an Electron
 * main that restarted), failing whatever the old one still owed.
 *
 * It carries the computer-use ops too (`COMPUTER_HOST_OPS`), which have nothing to do with browser
 * panes but travel the same one main↔server socket to the same one registered executor. The name is
 * the browser's because that is what first needed a bridge; the machinery was never browser-specific.
 */
export class BrowserHostBridge {
  private host: WebSocket | null = null;
  private readonly hostListeners = new Set<() => void>();
  private hasWindow = false;
  private detached: number | null = null;
  private readonly pending = new Map<string, Pending>();
  /** Panes whose last op ran out its minute and whose check did not come back `ok`. */
  private readonly verdicts = new Map<string, Verdict>();
  /** One check per pane at a time: the ops that timed out together share its answer. */
  private readonly checks = new Map<string, Promise<PaneHealth | "hung">>();

  constructor(private readonly d: { rpc: RpcServer; now?: () => number }) {}

  /** Whether an executor is currently connected — the tools' "is the app even running?" check. */
  get connected(): boolean {
    return this.host !== null;
  }

  get level(): HostLevel {
    if (!this.host) return "headless";
    return this.hasWindow ? "window" : "no-window";
  }

  /**
   * When the last window went away, or null while one is open.
   *
   * Read by `system.info`, and through it by the notifications page's "While you were away" line.
   * It is a window fact, not a connection fact: a daemon nobody has ever attached to reports the
   * moment the server booted, because everything since then happened with nobody watching.
   */
  get detachedSince(): number | null {
    return this.detached;
  }

  /** `browserHost.register`: adopt this socket as THE executor. A previous host's unanswered ops are
   *  failed now — their answers would come from a process that no longer owns any views. `hasWindow`
   *  is re-sent by main whenever the window opens or closes, which is an ordinary re-register. */
  register(client: WebSocket, opts: { hasWindow?: boolean } = {}): void {
    if (this.host && this.host !== client) {
      this.failAll("browser host replaced by a new registration");
      // A new main has new views; what the old one's panes did says nothing about them.
      this.verdicts.clear();
    }
    const attaching = this.host === null;
    this.host = client;
    this.setWindow(opts.hasWindow ?? false);
    if (attaching) this.hostChanged();
    client.once("close", () => {
      if (this.host !== client) return; // already superseded; the new host's ops are not ours to fail
      this.host = null;
      this.setWindow(false);
      this.failAll("browser host disconnected");
      this.hostChanged();
    });
  }

  /** Called when the app attaches or detaches (`connected` changes), for what the server does
   *  differently with nobody attached. */
  onHostChange(listener: () => void): () => void {
    this.hostListeners.add(listener);
    return () => { this.hostListeners.delete(listener); };
  }

  private hostChanged(): void {
    for (const l of this.hostListeners) l();
  }

  private setWindow(hasWindow: boolean): void {
    if (hasWindow === this.hasWindow) return;
    this.hasWindow = hasWindow;
    this.detached = hasWindow ? null : (this.d.now ?? Date.now)();
  }

  /** `browserHost.result`: settle one op. Unknown callIds are ignored — a late answer to an op that
   *  already timed out, or a stale host still flushing after being superseded. */
  handleResult(p: { callId: string; ok: boolean; result?: unknown; error?: string }): void {
    const entry = this.pending.get(p.callId);
    if (!entry) return;
    this.pending.delete(p.callId);
    clearTimeout(entry.timer);
    if (p.ok) entry.resolve(p.result);
    else entry.reject(new Error(p.error || "browser host reported an unnamed failure"));
  }

  /** Run one op on the registered host. Rejects (never hangs) when no host is connected, when the
   *  socket drops mid-op, and after `OP_TIMEOUT_MS`.
   *
   *  An op on a pane that runs out its minute has the pane checked (`paneHealth`) before it rejects.
   *  What main finds becomes the pane's verdict, and the calls after it on that pane fail at once with
   *  words the agent can act on, rather than each waiting out a minute of its own. A page that is
   *  alive but not answering is never reloaded by the check: only a `navigate` the agent asked for
   *  replaces it. */
  call(op: HostOp, params: Record<string, unknown>): Promise<unknown> {
    if (!(HOST_OPS as readonly string[]).includes(op)) return Promise.reject(new Error(`unknown host op "${op}"`));
    const browserId = typeof params.browserId === "string" && params.browserId ? params.browserId : null;
    if (!browserId) return this.send(op, params, OP_TIMEOUT_MS);
    const verdict = this.verdicts.get(browserId);
    if (!verdict) return this.watched(op, params, browserId);
    return this.admit(browserId, verdict, op, params).then((admitted) => this.watched(op, admitted, browserId));
  }

  /** An op on a pane, whose timeout has the pane checked before it rejects. */
  private watched(op: HostOp, params: Record<string, unknown>, browserId: string): Promise<unknown> {
    return this.send(op, params, LONG_OP_TIMEOUT_MS[op] ?? OP_TIMEOUT_MS).catch(async (e: unknown) => {
      if (!(e instanceof OpTimeout) || PERSON_OPS.has(op)) throw e;
      const health = await this.check(browserId);
      if (health === "ok") throw e;
      this.verdicts.set(browserId, health);
      throw new PaneVerdictError(health);
    });
  }

  /** The params to send an op on a pane with a verdict, or its verdict thrown. A reloaded pane is
   *  refused until a snapshot or a navigation opens its page again. Any other is checked again first,
   *  which takes a moment rather than a minute, so a page that answers again just works. A navigation
   *  on a page that still does not answer asks main to end its renderer first: a load sent to it would
   *  queue behind whatever it is stuck on. */
  private async admit(browserId: string, verdict: Verdict, op: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (verdict === "restarted") {
      if (REOPENING_OPS.has(op)) { this.verdicts.delete(browserId); return params; }
      throw new PaneVerdictError("restarted");
    }
    const health = await this.check(browserId);
    if (health === "ok" || (health === "restarted" && REOPENING_OPS.has(op))) { this.verdicts.delete(browserId); return params; }
    if (health === "unresponsive" && op === "navigate") { this.verdicts.delete(browserId); return { ...params, restart: true }; }
    this.verdicts.set(browserId, health);
    throw new PaneVerdictError(health);
  }

  /** Ask main about a pane. `hung` is main itself not answering in `HEALTH_TIMEOUT_MS`; a main that
   *  answers with an error (one older than the op) is taken as `ok`, which is how it behaved before. */
  private check(browserId: string): Promise<PaneHealth | "hung"> {
    const running = this.checks.get(browserId);
    if (running) return running;
    const asked = this.send("paneHealth", { browserId }, HEALTH_TIMEOUT_MS).then(
      (r) => (r as { state?: PaneHealth } | null)?.state ?? "ok",
      (e: unknown) => (e instanceof OpTimeout ? "hung" as const : "ok" as const),
    ).finally(() => this.checks.delete(browserId));
    this.checks.set(browserId, asked);
    return asked;
  }

  private send(op: HostOp, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    const host = this.host;
    // Level C: realm-server is running headless and there is no Electron at all. A different problem
    // from a closed window, with a different fix, so it gets different words — main answers that case
    // itself and never reaches this line.
    if (!host) return Promise.reject(new Error("Realm is not running — open Realm on this Mac, then try again"));
    const callId = randomBytes(9).toString("base64url");
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(callId)) reject(new OpTimeout(`browser host op "${op}" timed out after ${timeoutMs / 1000}s`));
      }, timeoutMs);
      this.pending.set(callId, { resolve, reject, timer });
      const deadline = (this.d.now ?? Date.now)() + timeoutMs;
      if (!this.d.rpc.sendTo(host, "browserHost.op", { callId, op, params, deadline })) {
        this.pending.delete(callId);
        clearTimeout(timer);
        reject(new Error("Realm stopped running — open Realm on this Mac, then try again"));
      }
    });
  }

  private failAll(reason: string): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }
}

/** The bridge giving up on an op, as distinct from main answering with a failure. */
class OpTimeout extends Error {}

/** A call refused for its pane's verdict, worded for the agent. */
export class PaneVerdictError extends Error {
  constructor(readonly verdict: Verdict) { super(VERDICT_ERRORS[verdict]); }
}
