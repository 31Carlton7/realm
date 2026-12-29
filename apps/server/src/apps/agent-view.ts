import { randomBytes } from "node:crypto";
import { AGENT_VIEW_FILL_MESSAGE, AGENT_VIEW_LIVE_MESSAGE, AGENT_VIEW_SEND_MESSAGE, AGENT_VIEW_VALUE_MESSAGE, AGENT_VIEW_STATE_MESSAGE, AGENT_VIEW_THEME_MESSAGE, agentViewCsp, type AgentViewState, type AgentViewTheme } from "@realm/contracts";

/**
 * The page an agent's ```realm-view fragment is served as: Realm's theme and quiet base styles first,
 * so it starts in the right colours, then the fragment. The same first script tells Realm the page's height.
 *
 * The fragment is untrusted and is not cleaned here beyond one thing: the <link>, <meta> and <base>
 * tags written in its markup are taken out (`stripReachingTags`). Everything else is the CSP's, the
 * sandbox's and main's (agent-view-requests.ts).
 */

const BASE_CSS = `
:root { color-scheme: light dark; }
html, body { margin: 0; background: var(--bg); color: var(--text); font: 13px/1.45 var(--font, system-ui), system-ui, sans-serif; }
body { padding: 12px; overflow-wrap: anywhere; }
a { color: var(--accent-text, var(--accent)); }
h1, h2, h3 { font-size: 15px; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 8px; }
button, input, select, textarea { font: inherit; color: var(--text); }
button { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 5px 12px; cursor: pointer; }
button:hover { background: var(--surface-2); }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent, var(--bg)); }
input:not([type=range]):not([type=checkbox]):not([type=radio]), select, textarea {
  background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; }
input[type=range], input[type=checkbox], input[type=radio] { accent-color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
th { color: var(--text-2); font-weight: 500; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;

/** Realm's own script, run before the fragment: theme changes in, height out (marked `loaded` once
 *  the page's own load has fired, see AgentView), and a click on a link
 *  that would leave the page does nothing, so the view stays (a link to a place in the page still
 *  works). The link part is for comfort, not a boundary: a script can still set location, and main's
 *  request guard refuses that. It runs first so a fragment that never closes its own <script> or
 *  comment cannot swallow it. */
const prelude = (saved: string) => `(() => {
  const root = document.documentElement;
  const saved = ${saved};
  const keep = (state) => parent.postMessage({ type: ${JSON.stringify(AGENT_VIEW_STATE_MESSAGE)}, state }, "*");
  // A view that saves its own state restores it too; Realm keeps its controls only while it has not.
  let own = !!saved && "own" in saved;
  // What the view follows of its own session, by name: each callback hears the value as it stands, then
  // each new one. One that throws harms only itself.
  const following = new Map();
  const live = (name, callback) => {
    if (typeof callback !== "function") throw new TypeError("realm.live needs a callback");
    let set = following.get(name);
    if (!set) { set = new Set(); following.set(name, set); }
    const entry = { callback };
    set.add(entry);
    if (set.size === 1) parent.postMessage({ type: ${JSON.stringify(AGENT_VIEW_LIVE_MESSAGE)}, name: String(name), on: true }, "*");
    else if (set.last !== undefined) queueMicrotask(() => { if (set.has(entry)) try { callback(set.last); } catch {} });
    return () => {
      if (!set.delete(entry) || set.size > 0) return;
      following.delete(name);
      parent.postMessage({ type: ${JSON.stringify(AGENT_VIEW_LIVE_MESSAGE)}, name: String(name), on: false }, "*");
    };
  };
  Object.defineProperty(globalThis, "realm", { value: Object.freeze({
    state: own ? saved.own : null,
    save(value) { own = true; keep({ own: value }); },
    // Asks only: Realm's window acts on one only after a real click or key press in this page.
    fill(text) { parent.postMessage({ type: ${JSON.stringify(AGENT_VIEW_FILL_MESSAGE)}, text: String(text) }, "*"); },
    send(text) { parent.postMessage({ type: ${JSON.stringify(AGENT_VIEW_SEND_MESSAGE)}, text: String(text) }, "*"); },
    live,
  }) });
  const keepable = (el) => !!el.id && (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && !["password", "file", "hidden"].includes(el.type)));
  const valueOf = (el) => el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el.checked : el.value;
  const controls = () => Object.fromEntries([...document.querySelectorAll("input[id], select[id], textarea[id]")].filter(keepable).map((el) => [el.id, valueOf(el)]));
  const changed = (e) => { if (!own && e.isTrusted && e.target instanceof Element && keepable(e.target)) keep({ controls: controls() }); };
  addEventListener("input", changed, true);
  addEventListener("change", changed, true);
  // After the fragment's own script has run: its controls are put back, and told, so it recomputes.
  addEventListener("DOMContentLoaded", () => {
    if (own || !saved || !saved.controls) return;
    for (const [id, value] of Object.entries(saved.controls)) {
      const el = document.getElementById(id);
      if (!el || !keepable(el)) continue;
      if (typeof value === "boolean") { if (el instanceof HTMLInputElement) el.checked = value; } else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (m && m.type === ${JSON.stringify(AGENT_VIEW_VALUE_MESSAGE)}) {
      const set = following.get(m.name);
      if (!set) return;
      set.last = m.value;
      for (const entry of [...set]) try { entry.callback(m.value); } catch {}
      return;
    }
    if (!m || m.type !== ${JSON.stringify(AGENT_VIEW_THEME_MESSAGE)} || typeof m.variables !== "object") return;
    root.setAttribute("data-mode", m.mode === "light" ? "light" : "dark");
    root.style.colorScheme = m.mode === "light" ? "light" : "dark";
    for (const [k, v] of Object.entries(m.variables)) if (/^--[a-z][a-z0-9-]*$/.test(k) && typeof v === "string") root.style.setProperty(k, v);
  });
  let last = -1;
  const tell = (loaded) => {
    const h = Math.ceil(root.getBoundingClientRect().height);
    if (h === last && !loaded) return;
    last = h;
    parent.postMessage(loaded ? { type: "realm-view:height", height: h, loaded: true } : { type: "realm-view:height", height: h }, "*");
  };
  new ResizeObserver(() => tell(false)).observe(root);
  addEventListener("load", () => tell(true));
  addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a, area") : null;
    const href = a && (a.getAttribute("href") ?? a.getAttribute("xlink:href"));
    if (href === null || href === undefined) return;
    const to = new URL(href, location.href);
    if (to.hash && to.href.split("#")[0] === location.href.split("#")[0]) return;
    e.preventDefault();
  }, true);
  // The view's own globals only. A srcdoc or javascript: child has fresh ones, with RTCPeerConnection
  // in them (agent-views-rtc-live.mjs): this is comfort, not a boundary.
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport", "WebSocket", "EventSource"]) {
    try { delete window[name]; } catch {}
  }
})();`;

/** Tags that reach out before a script could stop them: preconnect, prefetch, refresh, base. HTML
 *  has no tag with a space after `<`, so `x < base` in text is left alone. */
const REACHING_TAG = /^<\/?(?:link|meta|base)\b[^>]*>/i;
/** Script and style text is raw: it reaches the page byte for byte, whatever it holds. */
const RAW_TEXT = /^<(script|style)\b[^>]*>/i;

/**
 * Takes out the tags that ask the browser to reach a host while the page is parsed. It is not a
 * boundary: a script can still insert a <link>, and that is the CSP's, main's request guard's and
 * the sandbox's to stop. It only keeps the plain case out of the parser.
 */
export function stripReachingTags(fragment: string): string {
  let out = "";
  let i = 0;
  while (i < fragment.length) {
    const lt = fragment.indexOf("<", i);
    if (lt < 0) { out += fragment.slice(i); break; }
    out += fragment.slice(i, lt);
    const rest = fragment.slice(lt);
    const raw = RAW_TEXT.exec(rest);
    if (raw) {
      const close = rest.toLowerCase().indexOf(`</${raw[1]!.toLowerCase()}`, raw[0].length);
      const end = close < 0 ? rest.length : close;
      out += rest.slice(0, end);
      i = lt + end;
      continue;
    }
    const tag = REACHING_TAG.exec(rest);
    if (tag) { i = lt + tag[0].length; continue; }
    out += "<";
    i = lt + 1;
  }
  return out === fragment ? out : stripReachingTags(out);
}

/** A value as a script literal that cannot end the script element it is written into, open a comment
 *  in it, or break the line it is on: every `<`, `>`, `&`, U+2028 and U+2029 is written as an escape. */
export function scriptLiteral(value: unknown): string {
  return (JSON.stringify(value) ?? "null").replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * Each <script> element of the fragment's markup, with Realm's nonce first in its open tag, so a nonce
 * the fragment wrote there is the one ignored. Script and style text is passed over, as in
 * `stripReachingTags`; a "<script" inside it is text, not an element.
 */
export function withNonce(fragment: string, nonce: string): string {
  let out = "";
  let i = 0;
  while (i < fragment.length) {
    const lt = fragment.indexOf("<", i);
    if (lt < 0) { out += fragment.slice(i); break; }
    out += fragment.slice(i, lt);
    const rest = fragment.slice(lt);
    const raw = RAW_TEXT.exec(rest);
    if (!raw) { out += "<"; i = lt + 1; continue; }
    const close = rest.toLowerCase().indexOf(`</${raw[1]!.toLowerCase()}`, raw[0].length);
    const end = close < 0 ? rest.length : close;
    out += raw[1]!.toLowerCase() === "script" ? `<script nonce="${nonce}"${rest.slice(7, end)}` : rest.slice(0, end);
    i = lt + end;
  }
  return out;
}

/** The page and the policy it is served under, with a nonce of their own. */
export function agentViewPage(fragment: string, theme: AgentViewTheme, state: AgentViewState | null = null): { html: string; csp: string } {
  const nonce = randomBytes(18).toString("base64url");
  return { html: agentViewDocument(fragment, theme, nonce, state), csp: agentViewCsp(nonce) };
}

/** The page, in the theme, with the state the view saved before (or none) as data in Realm's own script. */
export function agentViewDocument(fragment: string, theme: AgentViewTheme, nonce = "", state: AgentViewState | null = null): string {
  const vars = Object.entries(theme.variables).map(([k, v]) => `${k}: ${v};`).join(" ");
  const mode = theme.mode === "light" ? "light" : "dark";
  return `<!doctype html><html data-mode="${mode}" style="color-scheme: ${mode}"><head><meta charset="utf-8">` +
    `<style>:root { ${vars} }${BASE_CSS}</style><script${nonce ? ` nonce="${nonce}"` : ""}>${prelude(scriptLiteral(state))}</script></head>` +
    `<body>${nonce ? withNonce(stripReachingTags(fragment), nonce) : stripReachingTags(fragment)}</body></html>`;
}
