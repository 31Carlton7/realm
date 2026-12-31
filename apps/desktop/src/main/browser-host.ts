/**
 * The browser pane's main-process core (Plan 11 W1) — every DECISION lives here, with no Electron
 * import, so the guards and lifecycle are unit-testable. The Electron calls (WebContentsView,
 * webContents events) live behind `ViewFactory`, implemented in browser-pane.ts.
 */
import { domainToUnicode } from "node:url";
import { ERR_ABORTED, FAVICON_MAX_BYTES, type BrowserLoadError } from "@realm/contracts";
import type { CdpSend } from "./browser-agent";
import { THROTTLE_AFTER_MS, ThrottlingHolds, type ThrottleHold } from "./throttling-holds";

export type ViewRect = { x: number; y: number; width: number; height: number };

/** What the renderer's chrome renders from — pushed main→renderer on every navigation/title/loading
 *  change. */
export type BrowserViewState = {
  id: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean;
  /** The device preset the view is showing the page at (Plan 26 W7e), or null when it fits the pane.
   *  On the state channel because the view outlives its pane: a pane that remounts learns it here. */
  device: DevicePresetId | null;
  /** The page's own icon as a `data:` URL (`createFaviconResolver`), or null until the page has offered
   *  one that loads — and for a page that offers none. */
  favicon: string | null;
  /** The page did not load (`PageLoad`): the pane draws its error page in the view's place. */
  error: BrowserLoadError | null;
  /** The view has a document of its own to show (`PageLoad`). Until it does, the pane shows its own
   *  ground rather than the view's blank white. */
  ready: boolean;
  /** The page is making sound (`audio-state-changed`), and whether its tab is muted: the tab's
   *  speaker, and the sidebar's for the session the tab belongs to. */
  audible: boolean;
  muted: boolean;
};

/**
 * Whether a view has a page worth showing, and whether the page it is on failed to load — the two
 * facts the pane needs to keep the view's blank white off the screen.
 *
 * A failed main-frame load commits Chromium's error page in the failed URL's place (measured on
 * Electron 37: the address and the history entry are the attempted URL's, Reload retries it, and the
 * document is an empty `chrome-error://` page). Electron draws nothing on it, so the pane does, and
 * hides the view. `did-fail-provisional-load` is that commit and nothing else: `did-fail-load` also
 * fires, with ERR_ABORTED and no name, when a page that already committed is stopped mid-load — a page
 * that is on screen and fine.
 *
 * Ready is DOMContentLoaded (or the load stopping) of a document that is not an error page and not
 * the `about:blank` the pane boots on. It goes false again only with an error page: from one good page
 * to the next, Chromium keeps the old one on screen until the new one paints, so there is no blank to
 * hide; from an error page to a good one there is, because the last frame the view drew was empty.
 */
export class PageLoad {
  error: BrowserLoadError | null = null;
  ready = false;

  /** A main-frame document committed (`did-navigate`). */
  committed(url: string): void {
    if (url !== "about:blank") this.error = null;
  }

  /** Chromium committed its error page for the main frame (`did-fail-provisional-load`). */
  failed(code: number, name: string, url: string): void {
    if (code === ERR_ABORTED) return;
    this.error = { code, name, url };
    this.ready = false;
  }

  /** The main frame's document is far enough along to show (`dom-ready`, `did-stop-loading`). */
  settled(url: string): void {
    if (this.error === null && url !== "about:blank" && url !== "") this.ready = true;
  }
}

/**
 * The widths the ⋯ menu's Device size offers (Plan 26 W7e) — one phone, one tablet, one desktop, the
 * three a layout is usually checked at. A width only: the height is the pane's, because a preview that
 * scrolled inside a box shorter than the pane would be a frame around a frame.
 *
 * What emulating them does NOT do, said here so nobody expects it: the user agent stays Realm's own
 * (browserUserAgent never claims to be a browser it is not), and touch input is not emulated — a site
 * that sniffs the UA for a phone, rather than reading its width, still sees a Mac.
 */
export type DevicePresetId = "phone" | "tablet" | "desktop";
export type DevicePreset = { id: DevicePresetId; label: string; width: number; mobile: boolean };
export const DEVICE_PRESETS: readonly DevicePreset[] = [
  { id: "phone", label: "iPhone", width: 390, mobile: true },
  { id: "tablet", label: "iPad", width: 820, mobile: true },
  { id: "desktop", label: "Desktop", width: 1440, mobile: false },
];
export const devicePreset = (id: unknown): DevicePreset | null => DEVICE_PRESETS.find((d) => d.id === id) ?? null;

/** `Emulation.setDeviceMetricsOverride`'s parameters. `deviceScaleFactor: 0` keeps the display's own. */
export type DeviceMetrics = { width: number; height: number; deviceScaleFactor: 0; mobile: boolean; scale: number };

/**
 * Where a preset's view sits in the pane, and what it is told to emulate.
 *
 * The VIEW is narrowed to the device's box rather than left at the pane's width, because measured on
 * Electron 37 an emulated viewport smaller than its view is drawn into the view's top-left corner with
 * nothing defined beside it, and one larger is cropped. Narrowed, centred and — for a device wider than
 * the pane — scaled down to fit, the view shows exactly the emulated page, and the pane's own ground
 * frames it. The emulated height is the pane's, divided by that scale, so the box is always full.
 */
export function deviceFit(host: ViewRect, preset: DevicePreset): { view: ViewRect; metrics: DeviceMetrics } | null {
  if (host.width <= 0 || host.height <= 0) return null;
  const scale = Math.min(1, host.width / preset.width);
  const width = Math.min(host.width, Math.round(preset.width * scale));
  return {
    view: { x: host.x + Math.floor((host.width - width) / 2), y: host.y, width, height: host.height },
    metrics: { width: preset.width, height: Math.round(host.height / scale), deviceScaleFactor: 0, mobile: preset.mobile, scale },
  };
}

/** A search query → the search URL it runs. Google, because that is what the address bar promises
 *  when the input is plainly not a host. */
export function searchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/**
 * Is this the host part of something the user meant as an address, rather than words to search?
 * The bar is one field for two intents, so the split has to be decided from the text alone:
 * a bracketed IPv6 literal, a dotted quad, or a dotted name whose last label is letters — anything
 * else (spaces, a bare word, `3.14`, a `file:`/`javascript:` scheme) is a query.
 */
function looksLikeHost(host: string): boolean {
  if (host.startsWith("[")) return host.includes("]"); // IPv6 literal, port or not
  const parts = host.split(":");
  const name = parts[0] ?? "";
  if (parts.length > 2) return false;
  if (parts.length === 2 && !/^\d+$/.test(parts[1] ?? "")) return false;
  if (name === "" || /[\s@\\]/.test(name)) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
  const labels = name.split(".");
  if (labels.length < 2 || labels.some((l) => l === "")) return false;
  return /^\p{L}{2,}$/u.test(labels[labels.length - 1] ?? "");
}

/** Address-bar input → a loadable URL. https is the default scheme for anything host-shaped; input
 *  that is not host-shaped is a search, and goes to `searchUrl` rather than being prefixed into a
 *  URL that can only fail. The one pragmatic exception: loopback hosts get `http://` — dev servers
 *  do not speak TLS. Null = nothing to load. */
export function normalizeAddress(input: string): string | null {
  const s = input.trim();
  if (s === "") return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s === "about:blank") return s;
  const host = s.replace(/^\/*/, "").split(/[/?#]/)[0] ?? "";
  const bare = host.split(":")[0]?.toLowerCase() ?? "";
  if (bare === "localhost" || bare === "127.0.0.1" || bare === "[::1]" || host.startsWith("[::1]")) return `http://${s}`;
  if (!looksLikeHost(host)) return searchUrl(s);
  return `https://${s}`;
}

/**
 * The user agent a browser pane presents, derived from Electron's default.
 *
 * Two edits, and the restraint is the point of both.
 *
 * **`Electron/45.0.0` comes off.** It is the one token in the string that is not true of any
 * browser a site has ever tested against, and sites do read it: some serve a degraded page, some
 * refuse outright, and all of it is invisible from here because the page simply behaves differently.
 * What is left is what Realm's panes actually are — Chromium, on macOS, at the version we ship.
 *
 * **The Chrome version is REDUCED to `<major>.0.0.0`**, which is not a lie but a convention: Chrome
 * itself has frozen the minor/build/patch in its UA since the UA-reduction rollout, so a real Chrome
 * 156 sends `Chrome/156.0.0.0`. Sending `156.0.8078.48` is a mismatch that marks the client as
 * something other than a browser just as loudly as the Electron token does.
 *
 * What this deliberately does NOT do is claim a newer Chrome than we have. It would silence a
 * "your browser is out of date" interstitial today, and it would buy that by telling a site it may
 * use features this engine does not have — which is a failure that surfaces as a blank panel three
 * clicks into a flow, and cannot be diagnosed from the page. Being out of date is fixed by not
 * being out of date; see the Electron bump.
 *
 * The limit of this fix, measured rather than assumed: `navigator.userAgentData.brands` still
 * reports `Chromium`, not `Google Chrome`, and overriding the UA string does not change it (Electron
 * exposes no API for the client-hint metadata). A site that sniffs client hints rather than the UA
 * string therefore still sees Chromium. That is the honest state of it, and it is the right side to
 * err on — the string is what the overwhelming majority of sniffers read.
 *
 * Idempotent: a string that has already been through this comes out unchanged, so applying it at the
 * session AND at each view cannot compound.
 */
export function browserUserAgent(defaultUserAgent: string): string {
  const stripped = defaultUserAgent.replace(/\sElectron\/\S+/g, "");
  // Guard against a default we do not recognise: a UA with no Chrome token is not something to
  // rewrite blind, and handing back the input unchanged is the only safe answer.
  if (!/Chrome\/\d/.test(stripped)) return defaultUserAgent;
  return stripped.replace(/(Chrome\/\d+)(?:\.\d+)*/g, "$1.0.0.0");
}

/** How long a favicon fetch may take before the tab keeps its glyph. */
export const FAVICON_FETCH_MS = 8_000;
/** How many of a page's icons are tried before it is taken to have none that loads. */
export const FAVICON_TRIES = 3;
/** The longest icon address worth following — a page writes these, and a URL past this is not an icon's. */
const FAVICON_URL_MAX = 2_048;

/**
 * A page's icons, best first, for a tab that draws one at 14–16px on a 2x display.
 *
 * Electron hands them over as a sorted set — the document's own order is gone (measured: `/gh.svg`,
 * `/g.ico` and `/gh.png` arrive as g.ico, gh.png, gh.svg) — so the choice is made from the addresses:
 * an SVG is drawn at whatever size it is asked for; an icon naming a size of at least 32 is sharp at 2x
 * (the smallest such, since it is closest to what is drawn); one naming no size is usually an ICO
 * carrying several; and one naming a smaller size is a blur on a Retina tab, kept as a last resort.
 * Only addresses an icon can honestly come from survive: http(s) without credentials, or an image
 * inlined as `data:`.
 */
export function rankFavicons(candidates: readonly string[]): string[] {
  const named = (url: string) => Number(/(\d+)x\1(?!\d)/.exec(url)?.[1] ?? Number.NaN);
  const tier = (url: string) => {
    if (/^data:image\/svg\+xml[;,]/i.test(url) || /\.svg(?:[?#]|$)/i.test(url)) return 0;
    const px = named(url);
    return Number.isNaN(px) ? 2 : px >= 32 ? 1 : 3;
  };
  const usable = (url: string) => {
    if (/^data:image\//i.test(url)) return url.length <= FAVICON_MAX_BYTES * 3; // percent-encoding can triple it
    if (!/^https?:\/\//i.test(url) || url.length > FAVICON_URL_MAX) return false;
    try { const u = new URL(url); return u.username === "" && u.password === ""; } catch { return false; }
  };
  return candidates.filter(usable)
    .map((url, i) => ({ url, i, tier: tier(url), px: named(url) }))
    .sort((a, b) => a.tier - b.tier || (a.tier === 1 ? a.px - b.px : 0) || a.i - b.i)
    .map((c) => c.url);
}

/** The bytes of a `data:` URL, base64 or percent-encoded; null when it does not parse. */
export function dataUrlBytes(url: string): Uint8Array | null {
  const m = /^data:([^,]*),(.*)$/s.exec(url);
  if (!m) return null;
  try {
    return /;base64$/i.test(m[1]!) ? Buffer.from(m[2]!, "base64") : Buffer.from(decodeURIComponent(m[2]!), "utf8");
  } catch { return null; }
}

/**
 * What picture these bytes are, read from their own signature — never from what the server called
 * them: a site that answers /favicon.ico with its HTML 404 page says `200` and `text/html`, and one that
 * serves its ICO as `application/octet-stream` has still served an icon. Null for anything else.
 */
export function sniffImage(b: Uint8Array): string | null {
  const at = (sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at([0x00, 0x00, 0x01, 0x00])) return "image/x-icon";
  if (at([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  // An SVG is text: an <svg> root, after at most a BOM, an XML declaration, comments and a doctype.
  const head = new TextDecoder().decode(b.subarray(0, 1024));
  return /^﻿?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head) ? "image/svg+xml" : null;
}

/** A favicon's bytes as Realm keeps them (`isFaviconDataUrl`), or null when they are no picture or too big. */
export function faviconDataUrl(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > FAVICON_MAX_BYTES) return null;
  const type = sniffImage(bytes);
  return type ? `data:${type};base64,${Buffer.from(bytes).toString("base64")}` : null;
}

/** A response body, read only as far as `max` bytes: null past it, so a 50MB "icon" costs one chunk. */
export async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
}

/**
 * Fetch an icon's bytes. Null is an ANSWER — the address gave back something other than a picture
 * that fits — and is remembered; a throw (a timeout, the network gone) is not, and the next page tries
 * again.
 */
export type FaviconFetch = (url: string) => Promise<Uint8Array | null>;

/**
 * A page's offered icons → the first that loads, as a `data:` URL the window can draw without making a
 * request of its own: the window's CSP admits no remote image, and stays that way.
 *
 * Remembered by address, a few dozen deep: every page of a site offers the same icon, and the next page
 * should not wait on a fetch for a picture already in hand — nor the tab show the glyph while it does.
 * An inlined `data:` icon is decoded each time; there is nothing to fetch.
 */
export function createFaviconResolver(fetchBytes: FaviconFetch, remember = 64): (candidates: readonly string[]) => Promise<string | null> {
  const known = new Map<string, string | null>();
  return async (candidates) => {
    for (const url of rankFavicons(candidates).slice(0, FAVICON_TRIES)) {
      let icon: string | null;
      if (url.startsWith("data:")) {
        const bytes = dataUrlBytes(url);
        icon = bytes ? faviconDataUrl(bytes) : null;
      } else if (known.has(url)) {
        icon = known.get(url)!;
        known.delete(url); // most recently used goes to the back
        known.set(url, icon);
      } else {
        const bytes = await fetchBytes(url).catch(() => undefined);
        if (bytes === undefined) continue; // no answer: try the next, and this one again next time
        icon = bytes ? faviconDataUrl(bytes) : null;
        known.set(url, icon);
        if (known.size > remember) known.delete(known.keys().next().value!);
      }
      if (icon) return icon;
    }
    return null;
  };
}

/**
 * The per-space origin allowlist check (consulted by `will-navigate`, `will-redirect`, and every
 * host-initiated navigate). `null` = no list configured = allow everything — W1's default posture;
 * the restrictive default is a settings-product decision deferred to that plan's W2.
 *
 * This is a GUARDRAIL against agent/user mistakes, explicitly NOT a security boundary: DNS rebinding,
 * server-side redirect chains (we check will-redirect, but only per-hop origin), and subresource
 * loads (W3's Fetch-level enforcement) all get past an origin string comparison. Treat it as a fence,
 * not a wall.
 */
export function originAllowed(url: string, allowlist: readonly string[] | null): boolean {
  if (allowlist === null) return true;
  if (url === "about:blank") return true; // the empty page is nobody's origin
  let origin: string;
  try { origin = new URL(url).origin; } catch { return false; }
  if (origin === "null") return false; // opaque origins (data:, blob: without http base) never match a list
  return allowlist.some((entry) => {
    const e = entry.trim(); if (e === "") return false;
    try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(e) ? e : `https://${e}`).origin === origin; } catch { return false; }
  });
}

/** A page's request for a new window, as Electron's `setWindowOpenHandler` hands it over. */
export type WindowRequest = { url: string; disposition: string };

/**
 * How many popup windows one pane may have open at once, its popups' own popups included. Electron has
 * no popup blocker — a page may call `window.open` without a click — so this is what stops a page
 * covering the screen in windows. A sign-in needs one.
 */
export const POPUP_LIMIT = 3;

/**
 * How many tabs one press lets a page open. Chrome allows one; a click whose handler opens a page and
 * a companion to it needs two. Past this a page retrying `window.open` in a loop is refused, rather
 * than filling the strip with tabs that are each a whole page.
 */
export const TABS_PER_PRESS = 3;

/**
 * What a page's request for a new window becomes.
 *
 * A **popup** is a real window: the page keeps `window.opener` to it and it keeps one back, which is
 * the whole mechanism of a "Sign in with Google" button — the provider's page posts the result to its
 * opener and calls `window.close()`. Navigating the pane in place instead (what every request did
 * before) replaced the page that was waiting for that message, so the account pick landed on a page
 * with no opener and stopped on a blank screen. Chromium says which requests are popups: a
 * `window.open` with a size, a position or `popup` in its features, and a shift-click, both arrive as
 * `new-window`. So does an empty address, whatever its disposition — a page opens a blank window to
 * write into it or send it somewhere, and only a window it holds can be either; navigating the pane to
 * `about:blank` would wipe the page that asked.
 *
 * A request for a tab — a `target=_blank` link or form, a plain `window.open(url)`, a ⌘- or
 * middle-click — is a **tab**: a new Realm Browser tab beside this one, in front for `foreground-tab`
 * and behind it for `background-tab`, as any browser does (`hostedTab`, which also refuses one nobody
 * pressed for). Navigating the pane in place instead would throw away the page that was clicked on. Anything else (`default`, `current-tab`) goes **in-place**.
 *
 * Deliberately not sniffed from the address: the sign-in SDKs that use a popup give it a size, and a
 * link to an authorize URL is a redirect flow, which finishes in place.
 */
export function windowOpenAction(request: WindowRequest, popupsOpen: number): "popup" | "foreground-tab" | "background-tab" | "in-place" | "refuse" {
  const wantsWindow = request.disposition === "new-window" || request.url === "about:blank" || request.url === "";
  if (wantsWindow) return popupsOpen < POPUP_LIMIT ? "popup" : "refuse";
  return request.disposition === "foreground-tab" || request.disposition === "background-tab" ? request.disposition : "in-place";
}

/** How long a press lets the page open a tab: Chromium's transient user activation lifespan. */
export const ACTIVATION_MS = 5_000;
/** The input events Chromium counts as activation (`webContents` "input-event" types). */
const ACTIVATING_INPUT = new Set(["mouseDown", "rawKeyDown", "keyDown", "touchEnd"]);

/** What a window a page asked to open as a tab becomes (`UserActivation.decide`). */
export type TabAnswer = "tab" | "in-place" | "refuse";

/**
 * What a page's tab request gets, from what was pressed on it: a person's press, or an agent's through
 * CDP. A press in the last `ACTIVATION_MS` lets the page open up to `TABS_PER_PRESS` tabs, so a click
 * whose handler opens two windows opens two tabs; Chromium spends its gesture on the first, and going
 * by that alone would send the second in place and take away the page that was clicked. Past the
 * count the window is refused outright, not followed in place, for the same reason. With no press the
 * window goes in place, as every window but a popup did before tabs.
 *
 * Only the main frame's input reaches main. A press in a cross-site frame shows only as Chromium's
 * `gestured` bit, which Chromium gives one window per press, so a gestured window with no main-frame
 * press behind it is a press of its own.
 */
export class UserActivation {
  private at = Number.NEGATIVE_INFINITY;
  private opened = 0;
  private agentPressed = false;
  private agentInputs = 0;
  note(type: string, now: number): void {
    if (!ACTIVATING_INPUT.has(type)) return;
    this.at = now;
    this.opened = 0;
    this.agentPressed = this.agentInputs > 0;
  }
  decide(now: number, gestured: boolean): TabAnswer {
    const pressed = now - this.at < ACTIVATION_MS;
    if (!pressed && !gestured) return "in-place";
    if (!pressed) { this.at = now; this.opened = 0; this.agentPressed = this.agentInputs > 0; }
    if (this.opened >= TABS_PER_PRESS) return "refuse";
    this.opened++;
    return "tab";
  }
  /**
   * Send one of the agent's CDP `Input.*` commands to the page. CDP input reaches main as the same
   * `input-event` a person's does, and nothing on the event tells them apart, so a press is the agent's
   * when it arrives while one of these is in flight: Chromium sends the event to the page, and main
   * hears of it, before the command answers.
   */
  async asAgent<T>(dispatch: () => Promise<T>): Promise<T> {
    this.agentInputs++;
    try { return await dispatch(); } finally { this.agentInputs--; }
  }
  /** Whether an input event arriving now is the agent's: one of its `Input.*` commands is in flight. */
  agentActing(): boolean { return this.agentInputs > 0; }
  /** Whether a tab opening now was the person's press, and may take the keyboard: not while the agent
   *  is pressing, nor while the press that lets it open is the agent's. */
  personPressed(now: number): boolean {
    return this.agentInputs === 0 && !(this.agentPressed && now - this.at < ACTIVATION_MS);
  }
  /** A new document: a press on the last one opens nothing on this one, as in Chromium. Its count goes
   *  with it, since the next tab needs a new press, which starts a new count. */
  forget(): void { this.at = Number.NEGATIVE_INFINITY; }
}

/** The agent's CDP `send` for a page: its `Input.*` commands go `asAgent`, so the presses they make
 *  are the agent's (`personPressed`). A page with no `activation` sends as before. */
export function sendAsAgent(activation: UserActivation | undefined, send: CdpSend): CdpSend {
  return (method, params) =>
    activation && method.startsWith("Input.") ? activation.asAgent(() => send(method, params)) : send(method, params);
}

/** Who had the keyboard when a page asked for a window (`hostedTab`). `personPressed` is
 *  `UserActivation.personPressed`. */
export type WindowKeyboard = { openerFocused: boolean; personPressed: boolean };

/**
 * The window-open handler's answer for a tab: ALLOW the window, so Chromium makes it as the page asked
 * — `window.open` answers a live window, `window.opener` is there unless the page said `noopener`, and
 * a form's POST body goes with its navigation — and hand the web contents it made to `adopt` to be the
 * tab's page instead of a window. A tab outlives the page that opened it. `webPreferences` are the
 * pane's own, its profile's partition among them.
 *
 * Electron has no popup blocker, and a page's `window.open(url)` from its load or a timer arrives as
 * a foreground tab like a click's, so what was pressed (`UserActivation.decide`) settles it. When
 * nothing was, the page goes to `inPlace`, to be shown in the opener's place: kept, not closed and
 * loaded again, so `window.open` still answers a live window and a POST keeps its body. A window past
 * the tabs a press may open is closed as soon as it is made.
 *
 * A tab takes the keyboard only if the opener had it and the person pressed for it: the agent's click
 * may land in the page the person is typing in. A page shown in place takes it whenever the opener had
 * it, the agent's input or not: it covers the opener in the same pane, and the keys the person was
 * typing there belong with the page they now see, as when main navigated the opener itself.
 */
export function hostedTab<Page extends { close(): void }>(
  webPreferences: Record<string, unknown>, answer: () => TabAnswer, keyboard: WindowKeyboard,
  adopt: (page: Page, focused: boolean) => void, inPlace: (page: Page, focused: boolean) => void,
) {
  return {
    action: "allow" as const,
    outlivesOpener: true,
    overrideBrowserWindowOptions: { webPreferences },
    // Electron hands over the web contents it made as `options.webContents` (its guest-window-manager),
    // which its types leave out of the options.
    createWindow: (options: object): Page => {
      const page = (options as { webContents?: Page }).webContents;
      if (!page) throw new Error("Chromium made no page for this tab");
      const as = answer();
      if (as === "tab") adopt(page, keyboard.openerFocused && keyboard.personPressed);
      else if (as === "in-place") inPlace(page, keyboard.openerFocused);
      else page.close();
      return page;
    },
  };
}

/** A popup whose page names no size gets Electron's own default for a new window. */
const POPUP_DEFAULT_SIZE = { width: 800, height: 600 };
/** The smallest window Chromium itself will open for a page. */
const POPUP_MIN_SIZE = 100;

/**
 * Where a popup window goes, in screen points: the viewport its page asked for in `window.open`'s
 * features, at the place it asked for, or else centred over the Realm window it belongs to — and
 * either way inside the work area of the display that window is on, so it never opens off screen or
 * on another monitor from the page that is waiting for it.
 */
export function popupBounds(features: string, around: ViewRect, workArea: ViewRect): ViewRect {
  const asked = new Map<string, number>();
  for (const pair of features.split(",")) {
    const [key = "", value = ""] = pair.split("=");
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n)) asked.set(key.trim().toLowerCase(), n);
  }
  const named = (key: string, alias: string) => asked.get(key) ?? asked.get(alias);
  const fit = (n: number, min: number, max: number) => Math.round(Math.min(Math.max(n, min), Math.max(min, max)));
  const width = fit(named("width", "innerwidth") ?? POPUP_DEFAULT_SIZE.width, POPUP_MIN_SIZE, workArea.width);
  const height = fit(named("height", "innerheight") ?? POPUP_DEFAULT_SIZE.height, POPUP_MIN_SIZE, workArea.height);
  const left = named("left", "screenx") ?? around.x + (around.width - width) / 2;
  const top = named("top", "screeny") ?? around.y + (around.height - height) / 2;
  return {
    x: fit(left, workArea.x, workArea.x + workArea.width - width),
    y: fit(top, workArea.y, workArea.y + workArea.height - height),
    width, height,
  };
}

/**
 * A popup's title bar: the site it is on, then what the page calls itself. A popup has no address
 * bar, and the title bar is the one place left that says whose page is asking for a password — so the
 * host comes first, where the page's own words cannot push it out. A page with no title of its own
 * is titled by Chromium with its URL, which says the host twice; that is dropped.
 */
export function popupTitle(url: string, pageTitle: string): string {
  let host = "";
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") host = u.host;
  } catch { /* not an address — about:blank, or nothing yet */ }
  const title = pageTitle.trim();
  if (!host) return title;
  return title === "" || url.includes(title) ? host : `${host} — ${title}`;
}

/**
 * Placeholder rect (renderer CSS px) → view bounds (DIPs relative to the window's content view).
 * CSS px * zoom = DIP, and the renderer's devicePixelRatio = displayScaleFactor * zoomFactor, so
 * DIP = css * dpr / scaleFactor — which also stays correct when the user has zoomed the app.
 *
 * INSET to the pixel grid, never rounded to it. `setBounds` takes integers, and a WebContentsView
 * composites ABOVE the window's DOM unconditionally (browser-pane.ts) — so a view whose edge rounds
 * OUTWARD paints over whatever the renderer drew in the pixel next door, and cannot be drawn over in
 * return. The pixel next door is `.resize-handle`: the pane divider is the 1px immediately outside
 * this rect, and it is the whole boundary between two panes.
 *
 * Rounding each edge independently is what did it. A pane whose left edge sits at 1054.344 gave
 * `Math.round(1054.344) = 1054`, a third of a pixel to the LEFT of the pane — over the divider —
 * and rounding `width` separately let the right edge spill the same way. Even splits are where this
 * bites: two panes put every edge on .0 or .5 and .5 rounds outward-safe, but three panes put them
 * on thirds and six on sixths, so a fraction under .5 ate the line. Dragging the divider a hair
 * moved the edge to a fraction that rounded the other way and it came back, which is what made this
 * read as random.
 *
 * `ceil` the near edges and `floor` the far ones: the view is then always CONTAINED by its
 * placeholder. The cost is up to one device pixel of pane ground showing at an edge instead of page
 * content, which is invisible; the alternative is a structural divider that disappears.
 *
 * Clamped so a mid-layout negative or inverted rect can never throw.
 */
export function toViewBounds(rect: ViewRect, dpr: number, scaleFactor: number): ViewRect {
  const k = scaleFactor > 0 && dpr > 0 ? dpr / scaleFactor : 1;
  const left = Math.ceil(rect.x * k), top = Math.ceil(rect.y * k);
  const right = Math.floor((rect.x + rect.width) * k), bottom = Math.floor((rect.y + rect.height) * k);
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/**
 * The zoom a pane steps through — Chrome's own ladder, so a page lands on the levels a person already
 * knows from every other browser rather than on whatever `zoomLevel ± 0.5` happens to produce.
 */
export const ZOOM_FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const;

/**
 * The next rung from wherever the page is now. Measured from the LIVE factor, not from an index this
 * file remembers: ⌘+ with the page focused is the View menu's own zoom role, which steps by half a zoom
 * level and lands between these rungs, and the next press here should still go to the nearest one.
 */
export function nextZoomFactor(current: number, step: "in" | "out" | "reset"): number {
  if (step === "reset" || !Number.isFinite(current) || current <= 0) return 1;
  const eps = 0.001;
  if (step === "in") return ZOOM_FACTORS.find((f) => f > current + eps) ?? ZOOM_FACTORS[ZOOM_FACTORS.length - 1]!;
  return [...ZOOM_FACTORS].reverse().find((f) => f < current - eps) ?? ZOOM_FACTORS[0]!;
}

/** What the ⋯ menu prints beside Zoom: the level as a person reads it. */
export const zoomPercent = (factor: number): number => Math.round(factor * 100);

/** The view's answer to a find, forwarded to the pane's find strip. */
export type FindResult = { activeMatchOrdinal: number; matches: number; finalUpdate: boolean };

/** The slice of Electron's `before-input-event` input a shortcut is read from. */
export type KeyInput = { type: string; key: string; meta: boolean; control: boolean; alt: boolean; shift: boolean };

/**
 * What a view says it is showing, for the address bar, the tab and the title the row is saved under.
 *
 * Realm loads `about:blank` into a new view before its first page (browser-pane.ts: the passkey
 * install needs a document to attach to), and that bootstrap is nobody's page. Until the page asked
 * for commits, the view is showing what it was ASKED for, under no title at all — Chromium would name
 * it "about:blank", the URL of an untitled document, and a tab restored after a relaunch was renamed
 * that while its page was still on the way, and for good when the page never came.
 */
export function shownPage(live: { url: string; title: string }, wanted: string | null): { url: string; title: string } {
  return live.url === "about:blank" || live.url === "" ? { url: wanted ?? "", title: "" } : live;
}

/**
 * ⌘F, pressed while the PAGE has the keyboard.
 *
 * The renderer never sees that keydown — it goes to the view's own webContents, which is a different
 * renderer process — so the pane's own ⌘F binding cannot hear it. Main can, through
 * `before-input-event`, and this is the whole test of whether to take it from the page. Only on its
 * own: ⌘⇧F is pane focus, and a find shortcut that also ate that chord would break the other one.
 * Control on a Mac is the text cursor's (⌃F moves forward a character in every field), so the Mac key
 * is Command and only Command.
 */
export function isFindShortcut(input: KeyInput, platform: string): boolean {
  if (input.type !== "keyDown" || input.key.toLowerCase() !== "f" || input.alt || input.shift) return false;
  return platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
}

/**
 * ⌘W, pressed while the PAGE has the keyboard. Like ⌘F it goes to the view's own renderer, so the
 * window's ⌘W binding never hears it and the tab stayed open. Control on a Mac is a terminal's
 * delete-word, so the Mac key is Command and only Command.
 */
export function isCloseShortcut(input: KeyInput, platform: string): boolean {
  if (input.type !== "keyDown" || input.key.toLowerCase() !== "w" || input.alt || input.shift) return false;
  return platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
}

/** The thin Electron adapter each live view is driven through. */
export type ViewHandle = {
  setBounds(r: ViewRect): void;
  setVisible(visible: boolean): void;
  focus(): void;
  loadURL(url: string): void;
  goBack(): void; goForward(): void; reload(): void; stop(): void;
  canGoBack(): boolean; canGoForward(): boolean;
  /** Every entry this view can reach, oldest first, and where in that list it is standing. The pair
   *  is read together — an index means nothing without the list it indexes. */
  history(): { entries: { url: string; title: string }[]; activeIndex: number };
  goToIndex(index: number): void;
  getURL(): string; getTitle(): string; isLoading(): boolean;
  /** The current page's icon, resolved (`createFaviconResolver`) — null until it has one. */
  getFavicon(): string | null;
  /** `PageLoad`'s two answers for this view. */
  getLoadError(): BrowserLoadError | null;
  isReady(): boolean;
  /** `webContents.findInPage` — `findNext` is Electron's "this is a NEW search", not "the next match". */
  findInPage(text: string, opts: { forward: boolean; findNext: boolean }): void;
  stopFindInPage(): void;
  getZoomFactor(): number;
  setZoomFactor(factor: number): void;
  /** The system print dialog, for this page. */
  print(): void;
  /** The addresses of the popup windows this view's page has open (`windowOpenAction`), its popups'
   *  own included. Read off each window's webContents, never from what a page says. */
  popups(): string[];
  /** Whether the page was typed into since it last navigated (`TypedSince`). */
  typed(): boolean;
  /** Where the page is scrolled to, read from the page; null when it cannot be read. */
  readScroll(): Promise<{ x: number; y: number } | null>;
  /** Scroll the page to here once the load that is about to start (or is under way) has finished. */
  scrollAfterLoad(x: number, y: number): void;
  /** This view's page is its browser's again, after the page shown in its place went (`adoptInPlace`). */
  reclaim(): void;
  /** Whether the page has the keyboard; once it has gone, whether it had it last. */
  hasKeyboard(): boolean;
  isAudioMuted(): boolean;
  setAudioMuted(muted: boolean): void;
  /** Whether the page is making sound now. A muted page that plays still is. */
  isAudible(): boolean;
  /** Chromium's background throttling for this page (`ThrottlingHolds` decides). */
  setBackgroundThrottling?(throttled: boolean): void;
  /** Round the view's corners (`WebContentsView.setBorderRadius`), in points, all four alike. */
  setBorderRadius?(radius: number): void;
  /** The page's renderer process, or null once the page has gone. */
  getOSProcessId(): number | null;
  /** Closes the view's popups with it. */
  destroy(): void;
};

export type ViewHooks = {
  /** Wire to every navigation/title/loading webContents event. */
  emitState(): void;
  /** `will-navigate` / `will-redirect` consult — false means preventDefault. */
  allowNavigate(url: string): boolean;
  /** `setWindowOpenHandler` funnel for a request `windowOpenAction` sends in place: DENIED as a window
   *  and offered back as a navigation of the same view. */
  openInPlace(url: string): void;
  /** …and for one it calls a tab (`hostedTab`): `page` is the web contents Chromium made for it, to be
   *  the new tab's view. `focused` is whether the page that asked had the keyboard and the person pressed
   *  for the tab (`UserActivation.personPressed`): the agent's click may land in the page the person is
   *  typing in, and its tab must not take the keys they type. */
  openTab(url: string, background: boolean, page: OpenedPage, focused: boolean): void;
  /** …and for one nobody pressed for (`hostedTab`): `page` is shown in this view's place, and this
   *  view's page waits behind it, still running, for Back. `focused` is whether the page that asked
   *  had the keyboard, whoever's input it was. */
  adoptInPlace(url: string, page: OpenedPage, focused: boolean): void;
  /** `found-in-page`: the view's answer to the last find. */
  found(result: FindResult): void;
  /** ⌘F with the page holding the keyboard (`isFindShortcut`) — the pane opens its find strip. */
  findShortcut(): void;
  /** ⌘W with the page holding the keyboard (`isCloseShortcut`) — its tab closes. */
  closeShortcut(): void;
  /** The page closed itself (`window.close()`, which Chromium allows a page a script opened): its web
   *  contents are gone, and every getter on the handle would throw. Each page has hooks of its own
   *  (`makeView`), so these say which of a browser's pages went: the one in front or one behind it. */
  pageClosed(): void;
  /** Whether this page is the one its browser shows, rather than one waiting behind it. */
  inFront(): boolean;
};

/** A page Chromium made for a new tab, waiting for the tab's browser to host it. */
export type OpenedPage = { close(): void; isDestroyed(): boolean };
/** A page that called window.close() while it waited for its tab throws "Object has been destroyed" if
 *  closed again (measured on Electron 45). */
const closePage = (page: OpenedPage) => { if (!page.isDestroyed()) page.close(); };
/** A browser's page that went with its window or closed itself may throw if destroyed again (`destroy`).
 *  It is still asked rather than skipped, so it is torn down as every other page is. */
const destroyPage = (handle: ViewHandle) => { try { handle.destroy(); } catch { /* already gone */ } };
/** A new tab a page opened: the browser hosting it, and the address it was opened on. */
export type OpenedTab = { browserId: string; url: string };

/** `partition` is the Electron session the view's cookies, site data and cache live in — its
 *  profile's own (Plan 27 Phase 2). `opened`, when given, is the view's page, already loading `url`. */
export type ViewFactory = (id: string, hooks: ViewHooks, partition: string, opened?: { page: OpenedPage; url: string }) => ViewHandle;

/**
 * How many pages may wait behind one browser's page for Back (`adoptInPlace`). Each is a renderer
 * left running, so a chain of pages each opening the next without a press closes the oldest first.
 * This bounds what is kept alive, not where Back goes: Back past the kept ones loads a closed page's
 * address again, as Back did on main.
 */
export const PARKED_OPENERS = 3;

/** A live page's renderer, for the resource report (`BrowserPaneHost.processes`). */
export type PageProcess = { browserId: string; pid: number; title: string; hiddenSince: number | null };

/** How long a page made for a new tab waits for the renderer to name the tab's browser (`claimTab`). */
export const UNCLAIMED_TAB_MS = 30_000;

/**
 * How many RETAINED (off-screen) browser views stay alive at once, on top of whatever is on screen.
 *
 * This is a process budget, not a cache size: every `WebContentsView` is a full renderer process,
 * and retained ones run unthrottled (browser-pane.ts sets `backgroundThrottling: false`, without
 * which a hidden page's timers drop to ~1Hz). Ten spaces holding a browser each must not mean ten
 * unthrottled renderers, so past this limit the least-recently-used retained view is destroyed and
 * its page reloads on the user's next visit.
 */
export const RETAINED_VIEW_LIMIT = 3;

/**
 * The off-screen budget for unmounted panes, from Settings ▸ RAM: none at all when hidden panes are
 * never discarded, else as many as it keeps loaded — but never fewer than `RETAINED_VIEW_LIMIT`. This
 * budget takes no window: a pane over it goes the moment its space is left, so "keep 1 loaded" would
 * throw away the page the person just switched away from, which the idle sweep would have kept for
 * its whole window.
 */
export function retainedBudget(policy: { keepHidden: number; never: boolean }): number | null {
  return policy.never ? null : Math.max(policy.keepHidden, RETAINED_VIEW_LIMIT);
}

/** However long a sweep's window, an agent's view is spared this long after its last op. */
export const AGENT_GRACE_MS = 5 * 60_000;

/** A view's throttling holds: made hidden and within its grace, so it runs until a sweep says otherwise. */
function holdsFor(handle: ViewHandle): ThrottlingHolds {
  return new ThrottlingHolds((throttled) => handle.setBackgroundThrottling?.(throttled), ["recent"]);
}

/** A view just left the screen: it runs on for its grace, then the sweep decides. */
function hiddenNow(t: ThrottlingHolds): void {
  t.hold("recent", true);
  t.hold("shown", false);
}

/**
 * How long a hidden page stays loaded only for being one of the most recently hidden, or because its
 * guard said "loading" — which a frame too slow to answer also says. Past it, the page is discarded
 * like any other and reloads when shown. Media, input, DevTools and an agent's work still spare it.
 */
export const HIDDEN_KEEP_MAX_MS = 2 * 60 * 60_000;

type HiddenView = { id: string; hiddenSince: number; agentAt: number };

/**
 * The hidden browser views of every window, counted as one: Realm opens a window per space, and a
 * count per window let eleven windows keep thirty-three unthrottled renderers. Each window's
 * `BrowserPaneHost` joins the pool; the idle sweep and the off-screen budget both rank across it.
 */
export class HiddenViews {
  private hosts = new Set<BrowserPaneHost>();
  private stamp = 0;
  private budget: Promise<void> = Promise.resolve();

  constructor(private o: {
    /** How many unmounted views stay loaded, or null for no limit. Absent, `RETAINED_VIEW_LIMIT`. */
    limit?: () => number | null;
    maxAgeMs?: number;
    /** How long a hidden view, and one an agent drove, runs before it may be throttled. Absent,
     *  `THROTTLE_AFTER_MS` and `AGENT_GRACE_MS`; a live check shortens both. */
    throttleAfterMs?: number;
    now?: () => number;
  } = {}) {}

  private now(): number { return this.o.now?.() ?? Date.now(); }
  private get maxAgeMs(): number { return this.o.maxAgeMs ?? HIDDEN_KEEP_MAX_MS; }

  join(host: BrowserPaneHost): void { this.hosts.add(host); }
  leave(host: BrowserPaneHost): void { this.hosts.delete(host); }

  /** The order views are retained in, across every window: higher is more recent. */
  nextStamp(): number { return ++this.stamp; }

  /** A guard's reason still holds: "loading" only until the age limit, anything else always. */
  private spares(reason: KeepReason | null, hiddenFor: number): boolean {
    return reason !== null && !(reason === "loading" && hiddenFor >= this.maxAgeMs);
  }

  /**
   * Discard every view that has been hidden for `hiddenMs`, except the `keepHidden` most recently
   * hidden across `hosts` while they are under the age limit, and any its guard or an agent spares.
   * `hiddenMs: 0, keepHidden: 0` is the Memory page's button: everything hidden that may go, now.
   * Answers what went and what stayed, and why.
   */
  async sweep(o: { hiddenMs: number; keepHidden: number; keepRunning?: boolean }, hosts: Iterable<BrowserPaneHost> = this.hosts): Promise<{ discarded: string[]; kept: { id: string; reason: KeepReason }[] }> {
    const now = this.now();
    const hidden = [...hosts].flatMap((host) => host.hiddenViews().map((v) => ({ host, ...v })))
      .sort((a, b) => b.hiddenSince - a.hiddenSince);
    const out: { discarded: string[]; kept: { id: string; reason: KeepReason }[] } = { discarded: [], kept: [] };
    /** What each guard asked here answered, so the throttling pass below does not ask it again. */
    const asked = new Map<string, KeepReason | null>();
    for (const [i, { host, id, hiddenSince, agentAt }] of hidden.entries()) {
      const hiddenFor = now - hiddenSince;
      if (i < o.keepHidden && hiddenFor < this.maxAgeMs) { out.kept.push({ id, reason: "recent" }); continue; }
      if (hiddenFor < o.hiddenMs) continue;
      // An agent that drove it within the window may come back for it mid-task.
      if (now - agentAt < Math.max(o.hiddenMs, AGENT_GRACE_MS)) { out.kept.push({ id, reason: "agent" }); continue; }
      const reason = await host.keepReason(id);
      asked.set(id, reason);
      if (this.spares(reason, hiddenFor)) { out.kept.push({ id, reason: reason! }); continue; }
      if (await host.discard(id, Math.max(o.hiddenMs, AGENT_GRACE_MS))) out.discarded.push(id);
    }
    // What stayed loaded is throttled unless something holds it running.
    await this.holdThrottling(o.keepRunning === true, [...hosts], asked);
    return out;
  }

  /** Throttle or let run every hidden view of `hosts` (`BrowserPaneHost.holdThrottling`). */
  async holdThrottling(user: boolean, hosts: Iterable<BrowserPaneHost> = this.hosts, asked?: ReadonlyMap<string, KeepReason | null>): Promise<{ id: string; throttled: boolean; holds: ThrottleHold[] }[]> {
    const now = this.now();
    const after = this.o.throttleAfterMs;
    const o = { now, throttleAfterMs: after ?? THROTTLE_AFTER_MS, agentGraceMs: after ?? AGENT_GRACE_MS, user, asked };
    const out: { id: string; throttled: boolean; holds: ThrottleHold[] }[] = [];
    for (const host of hosts) out.push(...await host.holdThrottling(o));
    return out;
  }

  /** Hold the off-screen budget, once every enforcement asked for before this one has run. */
  enforce(): Promise<void> {
    // Never a rejected chain: one guard that failed must not stop every budget after it.
    this.budget = this.budget.then(() => this.enforceNow()).catch(() => {});
    return this.budget;
  }

  settled(): Promise<void> { return this.budget; }

  /**
   * Past the off-screen budget, the least recently retained views of every window are DISCARDED —
   * their page and scroll kept, to come back when their pane does — oldest first, sparing any its
   * guard or an agent spares. So a page with media or input the budget would have taken keeps the
   * budget over by one instead.
   */
  private async enforceNow(): Promise<void> {
    const limit = this.o.limit ? this.o.limit() : RETAINED_VIEW_LIMIT;
    if (limit === null) return;
    const count = () => [...this.hosts].reduce((n, host) => n + host.retainedViews().length, 0);
    const oldestFirst = [...this.hosts].flatMap((host) => host.retainedViews().map((v) => ({ host, ...v })))
      .sort((a, b) => a.retainedAt - b.retainedAt);
    const now = this.now();
    for (const { host, id, hiddenSince, agentAt } of oldestFirst) {
      if (count() <= limit) return;
      if (now - agentAt < AGENT_GRACE_MS) continue;
      if (this.spares(await host.keepReason(id), now - hiddenSince)) continue;
      if (host.retainedViews().some((v) => v.id === id)) await host.discard(id, AGENT_GRACE_MS);
    }
  }
}

/**
 * A view given up to free its memory, and everything needed to bring it back: its page and where it was
 * scrolled to, its jar, its fence, its device preset, its place. Its renderer process is gone.
 *
 * What does NOT come back is its back/forward history. Measured on Electron 45: the one way to rebuild
 * history, `navigationHistory.restore`, refuses a webContents that has loaded anything — and every
 * pane's view loads `about:blank` first, for the passkey install that has to precede its first page.
 * Nor does the entry's own `pageState` carry the scroll of the page on screen: it is committed when the
 * page is navigated away from. So the scroll is read off the page as it is discarded.
 */
type Discarded = {
  url: string; scroll: { x: number; y: number } | null;
  allowlist: string[] | null; partition: string; device: DevicePreset | null; host: ViewRect | null;
};

/** Why a hidden view is kept rather than discarded: its page says so, an agent drove it within the
 *  window, or it is one of the most recently hidden. */
export type KeepReason = "media" | "form" | "session" | "loading" | "popup" | "devtools" | "agent" | "recent";

/** How long an agent's first step waits for a page brought back from a discard to load. */
export const REVIVE_WAIT_MS = 15_000;

/**
 * One `WebContentsView` per open browser item, keyed by browser id. Owns lifecycle (create is
 * idempotent; destroy is final; destroyAll on window teardown — a view never outlives its window),
 * the navigation guards, and the state channel back to the renderer.
 *
 * A view's lifetime is NOT its pane's. Panes unmount for reasons that have nothing to do with the
 * user closing anything — switching space or pane group swaps the whole rendered tree — so an
 * unmounting pane `retain`s its view (hidden, still running, still drivable over CDP) and only an
 * explicit close or delete `destroy`s it. What bounds the cost is `RETAINED_VIEW_LIMIT`, below.
 */
export class BrowserPaneHost {
  private views = new Map<string, {
    handle: ViewHandle; allowlist: string[] | null;
    /** The cookie jar the view was made in, which is its profile's. A view never changes jar. */
    partition: string;
    /** Plan 26 W7e: the preset the page is shown at, and the rect the pane last gave the view. */
    device: DevicePreset | null; host: ViewRect | null;
    /** The metrics last sent, so a resize that changes nothing sends nothing. */
    emulated: string | null;
    /** Whether the view is on screen, as the pane last said — a page overlay, a drag or the mount
     *  settle hide it for a moment over a pane that is still the one showing. */
    visible: boolean;
    /** Whether the PANE is the one showing, overlays aside, and since when it has not been: the clock
     *  the idle discard runs on. A page open over the workspace hides every view, and must not make
     *  every page in the window hidden. */
    shown: boolean; hiddenSince: number | null;
    /** When an agent's op last reached it (`touch`). */
    agentAt: number;
    /** What keeps its page running while hidden (throttling-holds.ts). */
    throttle: ThrottlingHolds;
    /** Brought back from a discard and not yet painted: kept hidden until its page is ready, so the
     *  pane never shows a blank white view where the page was. */
    reviving: boolean;
    /** A tab a person's click opened in front: its page takes the keyboard the first time it is on
     *  screen. A ⌘- or middle-click's tab waits behind and never asks for it. */
    focusWhenShown: boolean;
    /** The pages that opened the one in front with no press behind it, oldest first, each kept running
     *  and hidden (`adoptInPlace`): Back from the front page's first entry shows the last again. Each is
     *  muted while it waits, `muted` being what it was before; `since` is when it was covered. */
    behind: { handle: ViewHandle; muted: boolean; since: number }[];
    /** The addresses of openers closed to keep `behind` within `PARKED_OPENERS`, oldest first. */
    closedBehind: string[];
  }>();
  /** Retained ids, each with when it was last retained or touched (`HiddenViews.nextStamp`). Views
   *  with a mounted pane are absent, never evictable. */
  private retained = new Map<string, number>();
  /** Views given up for memory (`discard`), by browser id, until a pane, an op or an agent wants them. */
  private discarded = new Map<string, Discarded>();
  private radii = new Map<string, number>();
  private rounded = new WeakMap<ViewHandle, number>();
  /** Pages made for new tabs, by the name `openTab` gave them, until a browser claims one. */
  private opened = new Map<string, { page: OpenedPage; partition: string; opener: string; url: string; focus: boolean; expires: ReturnType<typeof setTimeout> }>();
  /** …and claimed ones, by browser id, until that browser's view is made or it closes unseen. */
  private claimed = new Map<string, { page: OpenedPage; partition: string; url: string; focus: boolean }>();
  /** The tabs each browser's page opened, by its id, until an agent driving it is told (`takeOpenedTabs`). */
  private openedBy = new Map<string, OpenedTab[]>();
  /** Who is waiting on a claim (`takeOpenedTabs`). */
  private claimWaiters = new Set<() => void>();
  private openedCount = 0;
  private pool: HiddenViews;

  constructor(private opts: {
    createView: ViewFactory;
    sendState: (s: BrowserViewState) => void;
    /** The window's display scale factor at the time of a bounds sync. */
    scaleFactor: () => number;
    /** A find's result, for the pane whose view it came from. */
    sendFound?: (m: FindResult & { id: string }) => void;
    /** ⌘F was pressed in this view's page. */
    requestFind?: (id: string) => void;
    /** This view's page asked for a new tab on `url` (`windowOpenAction`); `page` names the page made
     *  for it, for `claimTab`. */
    openTab?: (m: { id: string; url: string; background: boolean; focus: boolean; page: string }) => void;
    /** This view's page closed itself, and the view is gone with it: its tab closes, as in Chrome. */
    closeTab?: (id: string) => void;
    /** Whether the window these views composite into is gone. Read when a tab's close is due: a closing
     *  window's tabs stay in the layout it saves. */
    windowGone?: () => boolean;
    /** Emulate a device on this view's page, or (null) stop. Over CDP, so best-effort: a view with
     *  DevTools already attached simply shows the page at the narrowed width instead. */
    emulate?: (id: string, metrics: DeviceMetrics | null) => void;
    /** Why this view's page must not be discarded right now — media playing, input not yet sent, a
     *  load or a popup under way, DevTools open — or null when it may be. Absent, nothing is spared. */
    guard?: (id: string) => Promise<KeepReason | null>;
    /** How many unmounted views stay loaded (Settings ▸ RAM's "kept loaded"), or null for no limit (its
     *  window set to Never). Absent, `RETAINED_VIEW_LIMIT`. */
    retainedLimit?: () => number | null;
    /** The hidden views of every window, this one's among them. Absent, a pool of this window alone. */
    pool?: HiddenViews;
    now?: () => number;
  }) {
    this.pool = opts.pool ?? new HiddenViews({
      ...(opts.retainedLimit ? { limit: opts.retainedLimit } : {}), ...(opts.now ? { now: opts.now } : {}),
    });
    this.pool.join(this);
  }

  /** Views off screen with their idle clock running, for the sweep. */
  hiddenViews(): HiddenView[] {
    const out: HiddenView[] = [];
    for (const [id, v] of this.views) if (!v.shown && !v.visible && v.hiddenSince !== null) out.push({ id, hiddenSince: v.hiddenSince, agentAt: v.agentAt });
    return out;
  }

  /** Views with no mounted pane, for the off-screen budget. */
  retainedViews(): (HiddenView & { retainedAt: number })[] {
    const out: (HiddenView & { retainedAt: number })[] = [];
    for (const [id, retainedAt] of this.retained) {
      const v = this.views.get(id);
      if (v) out.push({ id, hiddenSince: v.hiddenSince ?? this.now(), agentAt: v.agentAt, retainedAt });
    }
    return out;
  }

  /** Why this view's page must not be discarded right now, or null when it may be. */
  async keepReason(id: string): Promise<KeepReason | null> {
    return await this.opts.guard?.(id) ?? null;
  }

  private now(): number { return this.opts.now?.() ?? Date.now(); }

  /** A view for this browser exists — live, or discarded and ready to come back. */
  has(id: string): boolean { return this.views.has(id) || this.discarded.has(id); }

  /** Whether the view is given up for memory and waiting to come back. */
  isDiscarded(id: string): boolean { return this.discarded.has(id); }

  /** Visibility as the pane last reported it, for the resource report: null when there is no live view. */
  visibilityOf(id: string): { visible: boolean; hiddenSince: number | null } | null {
    const v = this.views.get(id);
    return v ? { visible: v.shown, hiddenSince: v.hiddenSince } : null;
  }

  /** Each live page's renderer, under the browser it belongs to, for the resource report: the pages
   *  waiting behind a browser's page (`adoptInPlace`) as well as the one in front. */
  processes(): PageProcess[] {
    const pages: PageProcess[] = [];
    for (const [browserId, v] of this.views) {
      for (const parked of v.behind) {
        const pid = parked.handle.getOSProcessId();
        if (pid !== null) pages.push({ browserId, pid, title: parked.handle.getTitle(), hiddenSince: parked.since });
      }
      const pid = v.handle.getOSProcessId();
      if (pid !== null) pages.push({ browserId, pid, title: v.handle.getTitle(), hiddenSince: v.hiddenSince });
    }
    return pages;
  }

  /** The URL a discarded view will come back on, for whoever asks about its page before it does. */
  discardedPage(id: string): { url: string } | null {
    const d = this.discarded.get(id);
    return d ? { url: d.url } : null;
  }

  /** The live view for this id, bringing a discarded one back first. Every op that needs a page goes
   *  through here, so a discard is never what a click or an agent's step runs into. */
  live(id: string): boolean {
    if (this.views.has(id)) return true;
    return this.revive(id);
  }

  /**
   * For an agent's step: the live view, brought back from a discard first, with the page it comes back
   * on loaded — or failed, or as far along as `REVIVE_WAIT_MS` gets it. A step taken at once would read
   * the `about:blank` a revived view boots on. `made`: the view was just made (`PaneWindows`), and its
   * first page is waited for in the same way.
   */
  async revivedPage(id: string, o: { timeoutMs?: number; pollMs?: number; made?: boolean } = {}): Promise<void> {
    if (!this.live(id)) return;
    const v = this.views.get(id)!;
    const deadline = Date.now() + (o.timeoutMs ?? REVIVE_WAIT_MS);
    while ((v.reviving || o.made) && this.views.get(id) === v && !v.handle.isReady() && v.handle.getLoadError() === null && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, o.pollMs ?? 50));
    }
  }

  /**
   * Idempotent: React StrictMode double-mounts, and a remount must not reload the page. It is also
   * how a retained view is re-adopted — a pane returning to a space calls this and gets the SAME view
   * back, mid-scroll and mid-form, rather than a reload.
   *
   * …unless it is asked for in a different `partition`. The browser's space has moved to another
   * profile since the view was made, and a view cannot change cookie jars: re-adopting it would show
   * the new profile a page signed in as the old one. That view goes, and a fresh one is made in the
   * jar asked for — the one place a retained view could carry one profile's sign-ins into another.
   */
  create(id: string, url: string, allowlist: string[] | null, partition: string): void {
    this.retained.delete(id); // a pane is showing it again: no longer evictable
    // Discarded while its pane was away: back in the jar it was made in, on the page it was on.
    const gone = this.discarded.get(id);
    if (gone && gone.partition === partition) { gone.allowlist = allowlist; this.revive(id); return; }
    if (gone) this.discarded.delete(id);
    const existing = this.views.get(id);
    if (existing && existing.partition === partition) { this.emitState(id); return; }
    if (existing) this.destroy(id);
    // The page Chromium made for this tab, if it was made in the jar asked for. A page from another
    // profile is never shown under this one: it goes, and the address loads afresh here.
    const opened = this.claimed.get(id);
    this.claimed.delete(id);
    // Gone before its pane got here (window.close() in its <head>, a renderer slow to mount the pane):
    // a WebContentsView cannot be made of it, and its tab closes as when its page closes later.
    if (opened?.page.isDestroyed()) { this.closeTabSoon(id); return; }
    if (opened && opened.partition !== partition) opened.page.close();
    const hosted = opened?.partition === partition ? opened : undefined;
    const handle = this.makeView(id, partition, hosted && { page: hosted.page, url: hosted.url });
    this.views.set(id, { handle, allowlist, partition, device: null, host: null, emulated: null, visible: false, shown: false, hiddenSince: this.now(), agentAt: 0, throttle: holdsFor(handle), reviving: false, focusWhenShown: !!hosted?.focus, behind: [], closedBehind: [] });
    const normalized = normalizeAddress(url);
    if (!hosted && normalized && originAllowed(normalized, allowlist)) handle.loadURL(normalized);
    this.emitState(id);
  }

  /** The renderer made `browserId` for the new tab `openTab` named `page`: its view hosts that page. */
  claimTab(page: string, browserId: string): void {
    const opened = this.opened.get(page);
    if (!opened) return;
    this.opened.delete(page);
    clearTimeout(opened.expires);
    this.claimed.set(browserId, { page: opened.page, partition: opened.partition, url: opened.url, focus: opened.focus });
    this.openedBy.set(opened.opener, [...(this.openedBy.get(opened.opener) ?? []), { browserId, url: opened.url }]);
    for (const wake of [...this.claimWaiters]) wake();
  }

  /** The tabs `opener`'s page opened since this was last asked, which it forgets once told. One it asked
   *  for that the renderer is still making is waited on, for up to `waitMs`. */
  async takeOpenedTabs(opener: string, waitMs: number): Promise<OpenedTab[]> {
    const deadline = Date.now() + waitMs;
    const waiting = () => [...this.opened.values()].some((o) => o.opener === opener);
    while (waiting() && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); this.claimWaiters.delete(done); resolve(); };
        const timer = setTimeout(done, deadline - Date.now());
        this.claimWaiters.add(done);
      });
    }
    const tabs = this.openedBy.get(opener) ?? [];
    this.openedBy.delete(opener);
    return tabs;
  }

  /** A view for `id`, whose page moves its browser only while it is the one in front: a page waiting
   *  behind another (`adoptInPlace`) is off screen, so nothing it asks for was pressed for. */
  private makeView(id: string, partition: string, opened?: { page: OpenedPage; url: string }): ViewHandle {
    let handle: ViewHandle | null = null; // a hook called while the factory is still making the view is no page's yet
    handle = this.opts.createView(id, this.hooks(id, () => handle), partition, opened);
    return handle;
  }

  private hooks(id: string, self: () => ViewHandle | null): ViewHooks {
    const inFront = () => this.views.get(id)?.handle === self();
    return {
      emitState: () => { if (inFront()) this.emitState(id); },
      allowNavigate: (target) => originAllowed(target, this.views.get(id)?.allowlist ?? null),
      openInPlace: (target) => { if (inFront()) this.navigate(id, target); },
      adoptInPlace: (target, page, focused) => this.adoptInPlace(id, target, page, focused, inFront()),
      openTab: (target, background, page, focused) => {
        const opener = this.views.get(id);
        const url = normalizeAddress(target);
        if (!inFront() || !opener || !url || !originAllowed(url, opener.allowlist) || !this.opts.openTab) { page.close(); return; }
        const name = `${id}:${++this.openedCount}`;
        const expires = setTimeout(() => { if (this.opened.delete(name)) closePage(page); }, UNCLAIMED_TAB_MS);
        this.opened.set(name, { page, partition: opener.partition, opener: id, url, focus: focused && !background, expires });
        this.opts.openTab({ id, url, background, focus: focused, page: name });
      },
      found: (result) => this.opts.sendFound?.({ id, ...result }),
      findShortcut: () => this.opts.requestFind?.(id),
      closeShortcut: () => this.opts.closeTab?.(id),
      pageClosed: () => this.pageClosed(id, self()),
      inFront,
    };
  }

  /** A turn later, so a window that is closing has time to be gone. */
  private closeTabSoon(id: string): void {
    setImmediate(() => { if (!this.opts.windowGone?.()) this.opts.closeTab?.(id); });
  }

  /**
   * Show the page Chromium made for a window nobody pressed for in this browser, in place of the page
   * that opened it, as main once navigated the view there. The opener is kept, hidden and running, so
   * the window `window.open` handed it is live and can be written to or post back; Back from the new
   * page's first entry shows it again (`navAction`). The new page takes the keyboard only if the
   * opener had it: a timer's window must not take the keys the person is typing into the prompter.
   */
  private adoptInPlace(id: string, target: string, page: OpenedPage, focused: boolean, inFront: boolean): void {
    const v = this.views.get(id);
    const url = normalizeAddress(target);
    if (!inFront || !v || !url || !originAllowed(url, v.allowlist)) { page.close(); return; }
    v.handle.setVisible(false);
    // Out of sight, a page playing sound has nothing on screen to stop it from.
    const muted = v.handle.isAudioMuted();
    v.behind.push({ handle: v.handle, muted, since: this.now() });
    v.handle.setAudioMuted(true);
    if (v.behind.length > PARKED_OPENERS) {
      const oldest = v.behind.shift()!.handle;
      v.closedBehind.push(oldest.getURL());
      destroyPage(oldest);
    }
    v.handle = this.makeView(id, v.partition, { page, url });
    // A muted tab stays muted whichever of its pages is in front.
    v.handle.setAudioMuted(muted);
    v.focusWhenShown = focused;
    this.show(id);
  }

  /**
   * One of a browser's pages closed itself. The page in front, with an opener behind it, is the usual
   * end of a window opened in place (post back, then `window.close()`): the opener is shown again, as
   * Back would. With nothing behind it, the browser's tab closes, as in Chrome. An opener waiting
   * behind leaves the stack and is destroyed, as every page that leaves is. Its popups close either
   * way: Electron closes a `window.open` window with its opener. A page the browser no longer has was
   * closed by Realm.
   */
  private pageClosed(id: string, page: ViewHandle | null): void {
    const v = this.views.get(id);
    // A window that is closing takes all its pages with it, in whatever order: none of them is a page
    // closing itself, and nothing may be shown or focused on it.
    if (!v || this.opts.windowGone?.()) return;
    if (v.handle === page) {
      if (v.behind.length > 0) { this.uncover(id); return; }
      this.destroy(id);
      this.closeTabSoon(id);
      return;
    }
    const parked = v.behind.findIndex((p) => p.handle === page);
    if (parked === -1) return;
    destroyPage(v.behind.splice(parked, 1)[0]!.handle);
    this.emitState(id);
  }

  /** The page in front goes, and the one that opened it is shown again, as it was left, with the
   *  keyboard if the page in front had it. */
  private uncover(id: string): void {
    const v = this.views.get(id)!;
    const front = v.handle;
    v.focusWhenShown = front.hasKeyboard();
    const parked = v.behind.pop()!;
    v.handle = parked.handle;
    v.handle.setAudioMuted(parked.muted);
    destroyPage(front);
    v.handle.reclaim();
    this.show(id);
  }

  /** A view's new page, put where the old one was. */
  private show(id: string): void {
    const v = this.views.get(id)!;
    v.emulated = null;
    this.place(id);
    const onScreen = v.visible && !v.reviving;
    v.handle.setVisible(onScreen);
    if (onScreen && v.focusWhenShown) { v.focusWhenShown = false; v.handle.focus(); }
    this.emitState(id);
  }

  /**
   * Give a hidden view's renderer up to free its memory, remembering what brings it back. Its page's
   * scroll is read first; a view that came back on screen while that was read is left alone, and so
   * is one an agent drove within `agentGraceMs` — read here, after every await the caller's guard made.
   */
  async discard(id: string, agentGraceMs = 0): Promise<boolean> {
    const v = this.views.get(id);
    if (!v || v.visible || v.shown) return false;
    const scroll = await v.handle.readScroll().catch(() => null);
    if (this.views.get(id) !== v || v.visible || v.shown) return false;
    if (this.now() - v.agentAt < agentGraceMs) return false;
    this.discarded.set(id, { url: v.handle.getURL(), scroll, allowlist: v.allowlist, partition: v.partition, device: v.device, host: v.host });
    this.views.delete(id);
    this.retained.delete(id);
    for (const parked of v.behind) destroyPage(parked.handle);
    // No state is sent: the pane keeps showing what it showed, and asking to show it again is what
    // brings it back (`setBounds`). A state saying "not ready" would stop it from ever asking.
    destroyPage(v.handle);
    return true;
  }

  /** A discarded view, made again: its page reloaded behind the passkey install, scrolled back to
   *  where it was, kept hidden until it has painted. */
  private revive(id: string): boolean {
    const d = this.discarded.get(id);
    if (!d) return false;
    this.discarded.delete(id);
    const handle = this.makeView(id, d.partition);
    const url = normalizeAddress(d.url);
    const loads = Boolean(url && originAllowed(url, d.allowlist));
    // Hidden until painted only when there is a page coming to paint.
    this.views.set(id, { handle, allowlist: d.allowlist, partition: d.partition, device: d.device, host: d.host, emulated: null, visible: false, shown: false, hiddenSince: this.now(), agentAt: 0, throttle: holdsFor(handle), reviving: loads, focusWhenShown: false, behind: [], closedBehind: [] });
    if (loads) {
      if (d.scroll && (d.scroll.x !== 0 || d.scroll.y !== 0)) handle.scrollAfterLoad(d.scroll.x, d.scroll.y);
      handle.loadURL(url!);
    }
    this.place(id);
    this.emitState(id);
    return true;
  }

  /** The idle sweep over this window's views alone (`HiddenViews.sweep`). */
  sweep(o: { hiddenMs: number; keepHidden: number }): Promise<{ discarded: string[]; kept: { id: string; reason: KeepReason }[] }> {
    return this.pool.sweep(o, [this]);
  }

  /** Every host-initiated navigation (address bar, window.open funnel) passes the same allowlist the
   *  page's own navigations do — `loadURL` does not fire `will-navigate`, so checking here is what
   *  keeps the two paths equally fenced. Returns the normalized URL, or null when refused/no-op. */
  navigate(id: string, input: string): string | null {
    if (!this.live(id)) return null;
    const v = this.views.get(id)!;
    const url = normalizeAddress(input);
    if (!url || !originAllowed(url, v.allowlist)) return null;
    v.handle.loadURL(url);
    return url;
  }

  /** The person's own navigation — Return in the address bar, Back, Forward, Reload, a row of the
   *  history menu: the keyboard goes to the page, as a browser hands it over. Pages never take it on
   *  a load of their own (`focusOnNavigation`), so an agent's navigation, which never comes here,
   *  leaves it where the person is. Now or never: a focus queued for later (`focusWhenShown`) would
   *  land whenever the view next came on screen — after a failed load, on an agent's navigation —
   *  long after the person had gone back to typing somewhere else. */
  focusPage(id: string): void {
    if (this.live(id)) this.views.get(id)!.handle.focus();
  }

  /**
   * The back/forward trail, split at where the view is standing.
   *
   * `back` is oldest-first reversed — nearest first, the order a person reads a back menu in — and
   * `forward` is the entries past the active one in the order they would be walked. Titles fall back
   * to the URL: a page that never set one would otherwise be a blank row in the menu.
   */
  historyTrail(id: string, dir: "back" | "forward"): { index: number; label: string }[] {
    if (!this.live(id)) return [];
    const v = this.views.get(id)!;
    const { entries, activeIndex } = v.handle.history();
    const range = dir === "back"
      ? entries.map((e, i) => ({ e, i })).slice(0, Math.max(0, activeIndex)).reverse()
      : entries.map((e, i) => ({ e, i })).slice(activeIndex + 1);
    return range.map(({ e, i }) => ({ index: i, label: e.title?.trim() || e.url }));
  }

  goToIndex(id: string, index: number): void {
    if (!this.live(id)) return;
    const v = this.views.get(id)!;
    v.handle.goToIndex(index);
  }

  /**
   * Search the page from the pane's find strip. `start` is a new query — the text changed — and opens a
   * fresh find session; `next` and `previous` walk the one already open. An empty query ends the find
   * rather than searching for nothing, which Electron refuses with a throw.
   *
   * Electron's option is named backwards for this, and the mutant is the swap: `findNext: true` means
   * "begin a new session", so passing it on every press restarts the search at the first match and the
   * Next button never moves.
   */
  find(id: string, query: string, step: "start" | "next" | "previous"): void {
    if (!this.live(id)) return;
    const v = this.views.get(id)!;
    if (query === "") { v.handle.stopFindInPage(); return; }
    v.handle.findInPage(query, { forward: step !== "previous", findNext: step === "start" });
  }

  /** The find strip closed: the highlight goes with it. */
  stopFind(id: string): void {
    this.views.get(id)?.handle.stopFindInPage();
  }

  /**
   * Step this view's zoom, or with `null` just read it, and answer the level it is at afterwards.
   *
   * Read back rather than assumed, because the answer is what the menu prints and Chromium can refuse
   * or round a level. One thing worth knowing before calling this per-pane: Chromium keeps zoom per
   * SITE within a session, so a second pane on the same host follows along — exactly as a second
   * Chrome tab on that host does. The level is in memory only; nothing here persists it.
   */
  zoom(id: string, step: "in" | "out" | "reset" | null): number {
    if (step !== null && !this.live(id)) return 1;
    const v = this.views.get(id); if (!v) return 1;
    if (step !== null) v.handle.setZoomFactor(nextZoomFactor(v.handle.getZoomFactor(), step));
    return v.handle.getZoomFactor();
  }

  /** Mute or unmute the tab: the page in front, and the ones waiting behind it once Back shows them. */
  setMuted(id: string, muted: boolean): void {
    const v = this.views.get(id); if (!v) return;
    v.handle.setAudioMuted(muted);
    for (const parked of v.behind) parked.muted = muted;
    this.emitState(id);
  }

  print(id: string): void {
    if (this.live(id)) this.views.get(id)!.handle.print();
  }

  /** The address the page is at now, in-page navigation included, or the one a discarded view comes
   *  back on. Read from the view rather than taken from the renderer, for Open in <browser>. */
  pageUrl(id: string): string | null {
    return this.views.get(id)?.handle.getURL() ?? this.discarded.get(id)?.url ?? null;
  }

  navAction(id: string, action: "back" | "forward" | "reload" | "stop"): void {
    if (!this.live(id)) return;
    const v = this.views.get(id)!;
    const firstEntry = action === "back" && !v.handle.canGoBack();
    if (firstEntry && v.behind.length > 0) this.uncover(id);
    else if (firstEntry && v.closedBehind.length > 0) this.navigate(id, v.closedBehind.pop()!);
    else if (action === "back") v.handle.goBack();
    else if (action === "forward") v.handle.goForward();
    else if (action === "reload") v.handle.reload();
    else v.handle.stop();
  }

  /** Per-frame renderer→main sync: placeholder rect + the renderer's devicePixelRatio, plus the
   *  renderer's visibility verdict (it hides the view during pane drags and layout settles — the
   *  research's bounds-lag mitigation lives on the renderer side, where the drag is known). */
  setBounds(id: string, rect: ViewRect, dpr: number, visible: boolean, shown = visible): void {
    if (!this.views.has(id)) {
      const gone = this.discarded.get(id);
      if (!gone) return;
      gone.host = toViewBounds(rect, dpr, this.opts.scaleFactor());
      // Asked to show it: it comes back. Asked to keep it hidden: it stays given up.
      if (!visible || !this.revive(id)) return;
    }
    const v = this.views.get(id)!;
    v.host = toViewBounds(rect, dpr, this.opts.scaleFactor());
    this.place(id);
    if (v.reviving && v.handle.isReady()) v.reviving = false;
    const onScreen = visible && !v.reviving;
    v.handle.setVisible(onScreen);
    if (onScreen && v.focusWhenShown) { v.focusWhenShown = false; v.handle.focus(); }
    v.visible = visible;
    // The idle clock follows the pane, not the view (`shown`).
    if (shown) { v.shown = true; v.hiddenSince = null; v.throttle.hold("shown", true); }
    else if (v.shown || v.hiddenSince === null) { v.shown = false; v.hiddenSince = this.now(); hiddenNow(v.throttle); }
  }

  /** The corner the pane rounds this view to, in points (`--pane-view-radius`). It outlives the view,
   *  so a page brought back keeps its pane's corners. */
  setRadius(id: string, radius: number): void {
    if (radius > 0) this.radii.set(id, radius); else this.radii.delete(id);
    this.place(id);
  }

  /** Show the page at a device preset's width, or (null) fit the pane again. In memory, per view. */
  setDevice(id: string, preset: DevicePresetId | null): void {
    if (!this.live(id)) return;
    const v = this.views.get(id)!;
    v.device = devicePreset(preset);
    this.place(id);
    this.emitState(id);
  }

  deviceOf(id: string): DevicePresetId | null {
    return this.views.get(id)?.device?.id ?? null;
  }

  /** The view's bounds from the pane's rect: the rect itself, or a preset's box inside it — and the
   *  emulation that goes with it, sent only when it changed. */
  private place(id: string): void {
    const v = this.views.get(id); if (!v || !v.host) return;
    const fit = v.device ? deviceFit(v.host, v.device) : null;
    v.handle.setBounds(fit?.view ?? v.host);
    const radius = fit ? 0 : this.radii.get(id) ?? 0;
    if (this.rounded.get(v.handle) !== radius) { this.rounded.set(v.handle, radius); v.handle.setBorderRadius?.(radius); }
    const key = fit ? JSON.stringify(fit.metrics) : null;
    if (key === v.emulated) return;
    v.emulated = key;
    this.opts.emulate?.(id, fit?.metrics ?? null);
  }

  setAllowlist(id: string, allowlist: string[] | null): void {
    const v = this.views.get(id); if (v) v.allowlist = allowlist;
    const d = this.discarded.get(id); if (d) d.allowlist = allowlist;
  }

  /**
   * The pane showing this view unmounted, but the browser item still exists — the user switched
   * space or pane group. Hide the view (main does it here because the renderer's per-frame bounds
   * sync, which is what normally carries the visibility verdict, stops with the pane) and keep the
   * process running so background work and agent driving continue.
   *
   * Hiding is safe for driving: on Electron 37 a hidden `WebContentsView` still accepts CDP
   * `Input.dispatchMouseEvent`/`dispatchKeyEvent` — measured, both with and without background
   * throttling. What hiding alone would cost is background WORK, which browser-pane.ts buys back.
   */
  retain(id: string): void {
    const v = this.views.get(id); if (!v) return;
    v.handle.setVisible(false);
    v.visible = false;
    if (v.shown || v.hiddenSince === null) { v.shown = false; v.hiddenSince = this.now(); hiddenNow(v.throttle); }
    this.retained.set(id, this.pool.nextStamp());
    void this.pool.enforce();
  }

  /** Every off-screen budget enforcement asked for so far, settled. */
  settled(): Promise<void> { return this.pool.settled(); }

  /** An agent's op reached this view: recently used, so eviction does not take one an agent is driving
   *  in the background out from under it, and the idle sweep spares it. */
  touch(id: string): void {
    const v = this.views.get(id);
    // Running again before the op does anything: a throttled page would answer at about 1 Hz.
    if (v) { v.agentAt = this.now(); v.throttle.hold("agent", true); }
    if (this.retained.has(id)) this.retained.set(id, this.pool.nextStamp());
  }

  /** When an agent's op last reached any of these views; 0 when none ever has. */
  lastAgentAt(): number {
    let at = 0;
    for (const v of this.views.values()) at = Math.max(at, v.agentAt);
    return at;
  }

  /**
   * Hold or release each hidden view's throttling by what is true of it now: still within its grace
   * since it was hidden or since an agent's op, playing sound, kept by its guard for something that
   * needs the page running, or kept running by the person's choice. The hidden-pane sweep asks.
   */
  async holdThrottling(o: { now: number; throttleAfterMs: number; agentGraceMs: number; user: boolean; asked?: ReadonlyMap<string, KeepReason | null> }): Promise<{ id: string; throttled: boolean; holds: ThrottleHold[] }[]> {
    const out: { id: string; throttled: boolean; holds: ThrottleHold[] }[] = [];
    for (const [id, v] of this.views) {
      if (v.shown || v.hiddenSince === null) continue;
      // A guard the sweep just asked is not asked again: each answer is a round trip into the page.
      const reason = o.asked?.has(id) ? o.asked.get(id) ?? null : await this.keepReason(id);
      // The views map may have lost it while the guard answered (closed, discarded).
      if (this.views.get(id) !== v) continue;
      const t = v.throttle;
      t.hold("recent", o.now - v.hiddenSince < o.throttleAfterMs);
      t.hold("agent", o.now - v.agentAt < o.agentGraceMs);
      t.hold("media", v.handle.isAudible() || reason === "media");
      for (const r of ["devtools", "popup", "session", "loading"] as const) t.hold(r, reason === r);
      t.hold("user", o.user);
      out.push({ id, throttled: t.isThrottled(), holds: t.reasons() });
    }
    return out;
  }

  /** The window's page is going away with its panes still mounted (main's `WindowIdle`): every view
   *  on screen is hidden, as a pane unmounting would hide it, until the page loads again and shows it.
   *  Not retained: one sweep can unload several windows, and their views counted against the budget
   *  for unmounted panes would discard every other window's background pages at once. The hidden-pane
   *  sweep still discards them past its window. */
  parkShown(): void {
    for (const v of this.views.values()) {
      if (!v.shown && !v.visible) continue;
      v.handle.setVisible(false);
      v.visible = false;
      v.shown = false;
      v.hiddenSince = this.now();
      hiddenNow(v.throttle);
    }
  }

  /** Final: the user closed the pane or deleted the item. Only these destroy a view — a pane merely
   *  unmounting `retain`s instead, or a space switch would throw the page away. */
  destroy(id: string): void {
    this.discarded.delete(id);
    this.radii.delete(id);
    this.openedBy.delete(id);
    const claimed = this.claimed.get(id);
    if (claimed) closePage(claimed.page);
    this.claimed.delete(id);
    const v = this.views.get(id); if (!v) return;
    this.views.delete(id);
    this.retained.delete(id);
    // Tolerate a view the window already tore down: on BrowserWindow "closed", Electron has destroyed
    // the children before this runs, and a second destroy throws "Object has been destroyed". The row
    // must be forgotten either way (user-hit crash, 2026-08-31).
    for (const parked of v.behind) destroyPage(parked.handle);
    destroyPage(v.handle);
  }

  /** Window teardown: the views must never outlive the window they composite into. */
  destroyAll(): void {
    this.pool.leave(this);
    this.discarded.clear();
    for (const { page, expires } of this.opened.values()) { clearTimeout(expires); closePage(page); }
    this.opened.clear();
    for (const { page } of this.claimed.values()) closePage(page);
    this.claimed.clear();
    for (const id of [...this.views.keys()]) this.destroy(id);
  }

  /** Which cookie jar this view lives in — its profile's — or null when there is no view. */
  partitionOf(id: string): string | null { return this.views.get(id)?.partition ?? this.discarded.get(id)?.partition ?? null; }

  /** Why the page this view is on did not load, or null when it did (or there is no view). */
  loadErrorOf(id: string): BrowserLoadError | null { return this.views.get(id)?.handle.getLoadError() ?? null; }

  /** The addresses of the popup windows this view's pages have open, the one in front's first, then
   *  those of the openers waiting behind it — none when there is no view. */
  popupsOf(id: string): string[] { return this.pagesOf(id).flatMap((page) => page.popups()); }

  /** Whether any of this view's pages was typed into, the one in front or an opener waiting behind it:
   *  a discard takes them all. False when there is no view. */
  typedOf(id: string): boolean { return this.pagesOf(id).some((page) => page.typed()); }

  /** This view's pages, the one in front first, then the openers waiting behind it. */
  private pagesOf(id: string): ViewHandle[] {
    const v = this.views.get(id);
    return v ? [v.handle, ...v.behind.map((parked) => parked.handle)] : [];
  }

  /** Every view in one jar, retained or on screen: a deleted profile's panes, which must not go on
   *  running signed in to anything. */
  destroyPartition(partition: string): void {
    for (const [id, v] of [...this.views]) if (v.partition === partition) this.destroy(id);
    for (const [id, d] of [...this.discarded]) if (d.partition === partition) this.discarded.delete(id);
  }

  private emitState(id: string): void {
    const v = this.views.get(id); if (!v) return;
    this.opts.sendState({
      id, url: v.handle.getURL(), title: v.handle.getTitle(), loading: v.handle.isLoading(),
      canGoBack: v.handle.canGoBack() || v.behind.length > 0 || v.closedBehind.length > 0, canGoForward: v.handle.canGoForward(), device: v.device?.id ?? null,
      favicon: v.handle.getFavicon(), error: v.handle.getLoadError(), ready: v.handle.isReady(),
      audible: v.handle.isAudible(), muted: v.handle.isAudioMuted(),
    });
  }
}

/** `url` if the Mac's own browser may be handed it: http and https only. Not file:, javascript:,
 *  data:, about: or Realm's own schemes, which mean nothing there or would run something. */
export function externalBrowserUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * What the link bubble says for a hovered link, as Chrome's status bubble says it: the site, then the
 * rest of the address, which is what gives way when the bubble runs out of width. http and https drop
 * their scheme; the host is shown in its own script where that cannot pass for another site, and the
 * path percent-decoded where that is only easier to read. Null for a link with nothing to say: none,
 * and a `javascript:` link, whose source is no address. Any other scheme is said whole (`mailto:`
 * names the address it writes to), and a `data:` link only up to its data.
 */
export type LinkText = { head: string; tail: string };

/** However long a link's address, no more than this crosses to the bubble: it elides at its width. */
const LINK_TEXT_MAX = 2048;

export function linkText(url: string): LinkText | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol === "javascript:") return null;
  if (u.protocol === "data:") {
    const comma = url.indexOf(",");
    return { head: (comma === -1 ? url : url.slice(0, comma)).slice(0, 64), tail: "" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { head: readable(url.slice(0, LINK_TEXT_MAX)), tail: "" };
  const host = u.hostname.split(".").map(readableLabel).join(".") + (u.port ? `:${u.port}` : "");
  const rest = `${u.pathname}${u.search}${u.hash}`;
  return { head: host, tail: rest === "/" ? "" : readable(rest.slice(0, LINK_TEXT_MAX)) };
}

/** Percent-decoded, unless that would show a character that hides or reorders what is around it. */
function readable(text: string): string {
  let decoded: string;
  try { decoded = decodeURI(text); } catch { return text; }
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(decoded) ? text : decoded;
}

/** The scripts whose letters pass for Latin ones: a label written in one is left as punycode. */
const LOOKALIKE_SCRIPTS = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u;

/** A punycode label in its own script, unless it mixes Latin letters with others or is written in
 *  a script that passes for Latin: those stay punycode, as Chrome keeps them. */
function readableLabel(label: string): string {
  if (!label.startsWith("xn--")) return label;
  const shown = domainToUnicode(label);
  if (!shown || LOOKALIKE_SCRIPTS.test(shown)) return label;
  const letters = [...shown].filter((ch) => /\p{L}/u.test(ch));
  const latin = letters.filter((ch) => /\p{Script=Latin}/u.test(ch)).length;
  return latin === 0 || latin === letters.length ? shown : label;
}

/** How long a link is pointed at before the bubble shows it, and how long it stays once the pointer
 *  leaves links, so a sweep across a row of them reads as one bubble rather than a blink per gap. */
export const LINK_SHOW_MS = 100;
export const LINK_HIDE_MS = 300;
/** The bubble is a third of the page wide at most, as Chrome's is, and never narrower than this cap
 *  unless the page itself is. */
export const LINK_BUBBLE_MIN_CAP = 240;

export type LinkSide = "left" | "right";
export type LinkSize = { width: number; height: number };

/** The widest the bubble may be on a page this wide, `inset` in from both of its sides. */
export function linkBubbleMaxWidth(pageWidth: number, inset: number): number {
  return Math.max(0, Math.min(pageWidth - 2 * inset, Math.max(Math.round(pageWidth / 3), LINK_BUBBLE_MIN_CAP)));
}

/** Where the bubble stands, in window points: in the page's bottom-left corner, or its bottom-right. */
export function linkBubbleRect(page: ViewRect, side: LinkSide, size: LinkSize, inset: number): ViewRect {
  const x = side === "left" ? page.x + inset : page.x + page.width - inset - size.width;
  return { x, y: page.y + page.height - inset - size.height, width: size.width, height: size.height };
}

/** Which corner leaves the pointer clear: the right one while the pointer is on the bubble's left
 *  spot or within `inset` of it, as Chrome moves its own. `pointer` is in the page's points. */
export function linkSide(page: ViewRect, pointer: { x: number; y: number } | null, size: LinkSize, inset: number): LinkSide {
  if (!pointer) return "left";
  const spot = linkBubbleRect({ ...page, x: 0, y: 0 }, "left", size, inset);
  const near = pointer.x <= spot.x + spot.width + inset && pointer.y >= spot.y - inset;
  return near ? "right" : "left";
}

/** What draws the bubble (browser-pane.ts): `show` again while shown is a change of words or place. */
export type LinkBubbleSurface<P> = {
  show(at: { page: P; text: LinkText; box: ViewRect; side: LinkSide }): void;
  hide(): void;
};

/**
 * The link bubble's timing and place for one window, whichever of its pages the pointer is on (`P`).
 * A link pointed at shows after `LINK_SHOW_MS`; another link while it shows swaps the words at once;
 * no link hides it after `LINK_HIDE_MS`, so the pointer crossing the gap between two links keeps it.
 * The page's view leaving the screen, or its page navigating, hides it at once (`clear`), so a pane
 * that comes back never shows an address from before it went.
 */
export class LinkStatus<P> {
  private page: P | null = null;
  private text: LinkText | null = null;
  private box: ViewRect | null = null;
  /** Where the pointer last moved, over whichever page: a link is pointed at before it is named. */
  private at: { page: P; x: number; y: number } | null = null;
  private size: LinkSize = { width: 0, height: 0 };
  private side: LinkSide = "left";
  private shown = false;
  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private surface: LinkBubbleSurface<P>, private inset: () => number) {}

  /** The page's `update-target-url`: a link under the pointer or the keyboard, or (empty) none. */
  target(page: P, url: string, box: ViewRect): void {
    const text = url ? linkText(url) : null;
    if (!text) { this.leave(page); return; }
    this.page = page; this.text = text; this.box = box;
    this.stop("hide");
    if (this.shown) this.render();
    else this.showTimer ??= setTimeout(() => { this.showTimer = null; this.shown = true; this.render(); }, LINK_SHOW_MS);
  }

  /** The pointer moved over `page`, at `x`,`y` in its points: the bubble keeps out of its way. */
  pointerAt(page: P, x: number, y: number): void {
    this.at = { page, x, y };
    if (page === this.page && this.shown) this.place();
  }

  /** The page's view moved or resized. */
  moved(page: P, box: ViewRect): void {
    if (page !== this.page) return;
    this.box = box;
    if (this.shown) this.render();
  }

  /** The bubble's laid-out size, measured by the surface once its words are set. */
  measured(page: P, size: LinkSize): void {
    if (page !== this.page || !this.shown) return;
    this.size = size;
    this.place();
  }

  /** The page's view left the screen, or its page navigated or went: no bubble, at once. */
  clear(page: P): void {
    if (page !== this.page) return;
    this.stop("show"); this.stop("hide");
    const was = this.shown;
    this.page = null; this.text = null; this.shown = false;
    if (was) this.surface.hide();
  }

  private leave(page: P): void {
    if (page !== this.page) return;
    if (!this.shown) { this.clear(page); return; }
    this.hideTimer ??= setTimeout(() => { this.hideTimer = null; this.clear(page); }, LINK_HIDE_MS);
  }

  private place(): void {
    if (!this.box) return;
    const side = linkSide(this.box, this.pointer(), this.size, this.inset());
    if (side === this.side) return;
    this.side = side;
    this.render();
  }

  private render(): void {
    if (this.page === null || !this.text || !this.box) return;
    this.side = linkSide(this.box, this.pointer(), this.size, this.inset());
    this.surface.show({ page: this.page, text: this.text, box: this.box, side: this.side });
  }

  private pointer(): { x: number; y: number } | null {
    return this.at && this.at.page === this.page ? this.at : null;
  }

  private stop(which: "show" | "hide"): void {
    const t = which === "show" ? this.showTimer : this.hideTimer;
    if (t !== null) clearTimeout(t);
    if (which === "show") this.showTimer = null; else this.hideTimer = null;
  }
}

/**
 * The bubble's look, read by the renderer off `.browser-link-bubble` in browser.css: the bubble is a
 * document of its own over the page, and carries none of Realm's CSS. `style` is CSS properties and
 * their resolved values, `inset` its distance from the page's edges, `fadeIn` and `fadeOut` its two
 * transitions and `fadeOutMs` how long the second runs.
 */
export type LinkSkin = { style: Record<string, string>; inset: number; fadeIn: string; fadeOut: string; fadeOutMs: number };

/** A skin from the renderer, or null. It names properties and plain values only: nothing in it may
 *  fetch (`url(`) or end its declaration early. */
export function linkSkinFrom(value: unknown): LinkSkin | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<Record<keyof LinkSkin, unknown>>;
  const plain = (s: unknown): s is string => typeof s === "string" && s.length < 512 && !/url\(|[;{}<>]/i.test(s);
  const ms = (n: unknown, max: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max;
  if (typeof v.style !== "object" || v.style === null || !ms(v.inset, 64) || !ms(v.fadeOutMs, 2000) || !plain(v.fadeIn) || !plain(v.fadeOut)) return null;
  const style: Record<string, string> = {};
  for (const [name, val] of Object.entries(v.style)) {
    if (!/^[a-z-]{1,40}$/.test(name) || !plain(val)) return null;
    style[name] = val;
  }
  return { style, inset: v.inset, fadeIn: v.fadeIn, fadeOut: v.fadeOut, fadeOutMs: v.fadeOutMs };
}
