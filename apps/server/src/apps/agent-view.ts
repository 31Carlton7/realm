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

/**
 * Realm's controls and type, drawn from the theme it is sent (`AGENT_VIEW_VARIABLES`), so a view looks
 * like the card it stands in and follows every theme. The values are the app's tokens (`theme/tokens/`,
 * held to them by agent-view.test.ts): the type ladder, the four heights, the corners on their rungs,
 * the one hover timing. Every rule is inside `:where()`, so anything the fragment says wins over it,
 * property by property, and a view that brings its own CSS keeps it.
 *
 * The page paints no ground of its own: the frame is see-through and the card under it is the ground,
 * head and body one colour. The classes at the end are for a view that would rather not write CSS.
 */
export const BASE_CSS = `
:where(:root) { color-scheme: light dark; --realm-hover: 160ms cubic-bezier(0.23, 1, 0.32, 1); }
:where(html, body) { margin: 0; background: transparent; }
:where(body) { padding: 4px 6px 6px; color: var(--text); font: 400 14px/20px var(--font, system-ui), system-ui, sans-serif;
  font-feature-settings: "cv11", "ss01"; font-synthesis: style; -webkit-font-smoothing: antialiased; overflow-wrap: anywhere; }
:root[data-fonts="waiting"] body { visibility: hidden; }
:where(h1, h2, h3, h4) { margin: 0 0 8px; color: var(--text); font-weight: 600; text-wrap: balance; }
:where(h1) { font-size: 18px; line-height: 24px; letter-spacing: -0.01em; }
:where(h2) { font-size: 14px; line-height: 20px; }
:where(h3, h4) { font-size: 13px; line-height: 18px; color: var(--text-2); }
:where(p) { margin: 0 0 8px; text-wrap: pretty; }
:where(small) { font-size: 12px; line-height: 16px; color: var(--text-2); }
:where(a) { color: var(--accent-text, var(--accent)); text-decoration: none; }
:where(a:hover) { text-decoration: underline; }
:where(strong, b) { font-weight: 600; }
:where(output, td, th, input[type=number], progress, meter) { font-variant-numeric: tabular-nums; }
:where(ul, ol) { margin: 0 0 8px; padding: 0 0 0 20px; }
:where(li) { margin: 2px 0; padding-left: 2px; }
:where(li)::marker { color: var(--text-3); font-variant-numeric: tabular-nums; }
:where(ol > li) { margin-left: calc((clamp(0, sibling-count() - 9, 1) + clamp(0, sibling-count() - 99, 1)) * 1ch); }
:where(code, kbd, samp) { padding: 1px 5px; border-radius: 6px; background: var(--surface); font: 400 12px/16px var(--mono, ui-monospace), ui-monospace, monospace; }
:where(pre) { margin: 0 0 8px; padding: 10px 12px; overflow: auto; border-radius: 14px; corner-shape: superellipse(0.95);
  background: var(--surface); font: 400 13px/18px var(--mono, ui-monospace), ui-monospace, monospace; }
:where(pre code) { padding: 0; border-radius: 0; background: none; }
:where(hr) { height: 0.5px; margin: 12px 0; border: 0; background: var(--line); }
:where(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
:where(*)::selection { background: var(--realm-accent-tint, var(--surface-2)); }

:where(button, input, select, textarea) { margin: 0; font: inherit; color: var(--text); }
:where(button, input[type=button], input[type=submit], input[type=reset]) {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border: 0;
  border-radius: 16px; corner-shape: superellipse(1.78); background: var(--surface); color: var(--text);
  font-weight: 500; white-space: nowrap; cursor: pointer; transition: background-color var(--realm-hover), color var(--realm-hover); }
:where(button, input[type=button], input[type=submit], input[type=reset]):where(:hover) { background: var(--surface-2); }
:where(button, input[type=button], input[type=submit], input[type=reset]):where(:active) { background: var(--realm-line-strong, var(--surface-2)); transition-duration: 0s; }
:where(button.primary, input.primary) { background: var(--realm-accent-fill, var(--accent)); color: var(--on-accent); }
:where(button.primary, input.primary):where(:hover) { background: var(--realm-accent-fill-hover, var(--accent)); }
:where(button.primary, input.primary):where(:active) { background: var(--realm-accent-fill-press, var(--accent)); }
:where(button, input, select, textarea):where(:disabled) { background: transparent; box-shadow: inset 0 0 0 0.5px var(--line); color: var(--text-3); cursor: default; }
:where(input:not([type=range], [type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=color], [type=file]), select) {
  box-sizing: border-box; height: 32px; padding: 0 10px; border: 0; border-radius: 10px; corner-shape: superellipse(0.94);
  background: var(--surface); outline: none; }
:where(textarea) { box-sizing: border-box; min-height: 64px; padding: 6px 10px; border: 0; border-radius: 10px; corner-shape: superellipse(0.94);
  background: var(--surface); outline: none; resize: vertical; }
:where(input:not([type=range], [type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=color], [type=file]), select, textarea):where(:focus) {
  outline: none; box-shadow: inset 0 0 0 2px var(--accent); }
:where(input, textarea)::placeholder { color: var(--text-3); opacity: 1; }
:where(select) { appearance: none; padding-right: 28px; cursor: pointer;
  background-image: linear-gradient(45deg, transparent 36%, var(--text-2) 40% 60%, transparent 64%), linear-gradient(135deg, transparent 36%, var(--text-2) 40% 60%, transparent 64%);
  background-position: calc(100% - 15px) 14px, calc(100% - 11px) 14px; background-size: 4px 4px; background-repeat: no-repeat; }
:where(input[type=checkbox]:not([role=switch])) { appearance: none; position: relative; flex: none; width: 16px; height: 16px; margin: 0 9px 0 1px; vertical-align: -3px;
  border: 1.5px solid var(--realm-line-strong, var(--line)); border-radius: 10px; corner-shape: superellipse(0.94); background: var(--surface); cursor: pointer; }
:where(input[type=checkbox]:not([role=switch]))::after { content: ""; position: absolute; left: 4px; top: 1px; width: 4px; height: 8px;
  border: solid var(--on-accent); border-width: 0 1.5px 1.5px 0; rotate: 45deg; opacity: 0; }
:where(input[type=checkbox]:not([role=switch])):where(:checked, :indeterminate) { border-color: var(--realm-accent-fill, var(--accent)); background: var(--realm-accent-fill, var(--accent)); }
:where(input[type=checkbox]:not([role=switch])):where(:checked)::after { opacity: 1; }
:where(input[type=checkbox]:not([role=switch])):where(:indeterminate)::after { left: 2.5px; top: 5.5px; width: 8px; height: 0; rotate: none; border-width: 0 0 1.5px 0; opacity: 1; }
:where(input[type=radio]) { appearance: none; position: relative; flex: none; width: 18px; height: 18px; margin: 0 8px 0 0; vertical-align: -4px;
  border-radius: 999px; box-shadow: inset 0 0 0 1.5px var(--realm-line-strong, var(--line)); cursor: pointer; }
:where(input[type=radio])::after { content: ""; position: absolute; left: 5px; top: 5px; width: 8px; height: 8px; border-radius: 999px; background: #fff; opacity: 0; }
:where(input[type=radio]):where(:checked) { background: var(--accent); box-shadow: none; }
:where(input[type=radio]):where(:checked)::after { opacity: 1; }
:where(input[type=checkbox][role=switch]) { appearance: none; position: relative; flex: none; width: 32px; height: 20px; margin: 0 8px 0 0; vertical-align: -5px;
  border-radius: 999px; background: var(--surface-2); cursor: pointer; transition: background-color var(--realm-hover); }
:where(input[type=checkbox][role=switch]):where(:hover) { background: var(--realm-line-strong, var(--surface-2)); }
:where(input[type=checkbox][role=switch])::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 999px; background: #fff; box-shadow: 0 1px 2px #0000003d; transition: translate 200ms cubic-bezier(0.23, 1, 0.32, 1); }
:where(input[type=checkbox][role=switch]):where(:checked) { background: var(--accent); }
:where(input[type=checkbox][role=switch]):where(:checked)::after { translate: 12px 0; }
:where(input[type=checkbox], input[type=radio]):where(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; box-shadow: none; }
:where(input[type=checkbox], input[type=radio]):where(:disabled) { opacity: 0.45; cursor: default; }
:where(input[type=range]) { appearance: none; height: 20px; margin: 0; background: none; cursor: pointer; vertical-align: middle; }
:where(input[type=range])::-webkit-slider-runnable-track { height: 6px; border-radius: 999px;
  background: linear-gradient(to right, var(--accent) 0 var(--realm-range, 0%), var(--line) var(--realm-range, 0%) 100%);
  box-shadow: inset 0 0 0 0.5px var(--realm-line-strong, var(--line)); }
:where(input[type=range])::-webkit-slider-thumb { appearance: none; width: 16px; height: 16px; margin-top: -5px; border-radius: 999px;
  background: #fff; box-shadow: 0 1px 2px #0000003d; }
:where(input[type=range]):where(:active)::-webkit-slider-thumb { background: oklch(0.9 0 0); }
:where(input[type=range]):where(:focus-visible) { outline: none; }
:where(input[type=range]):where(:focus-visible)::-webkit-slider-thumb { outline: 2px solid var(--accent); outline-offset: 2px; }
:where(input[type=range]):where(:disabled) { opacity: 0.45; cursor: default; }
:where(progress, meter) { appearance: none; height: 6px; border: 0; border-radius: 999px; overflow: hidden;
  background: var(--line); box-shadow: inset 0 0 0 0.5px var(--realm-line-strong, var(--line)); vertical-align: middle; }
:where(progress)::-webkit-progress-bar { background: none; }
:where(progress)::-webkit-progress-value { border-radius: 999px; background: var(--accent); }
:where(meter)::-webkit-meter-bar { height: 6px; border: 0; border-radius: 999px; background: none; }
:where(meter)::-webkit-meter-optimum-value { background: var(--green, var(--accent)); }
:where(meter)::-webkit-meter-suboptimum-value { background: var(--orange, var(--accent)); }
:where(meter)::-webkit-meter-even-less-good-value { background: var(--red, var(--accent)); }
:where(fieldset) { margin: 0 0 8px; padding: 0; border: 0; }
:where(legend) { padding: 0; margin-bottom: 6px; font-size: 13px; line-height: 18px; font-weight: 500; color: var(--text-2); }
:where(details) { margin: 0 0 8px; }
:where(summary) { display: flex; align-items: center; gap: 8px; width: fit-content; min-height: 28px; padding-right: 8px; border-radius: 10px; corner-shape: superellipse(0.94);
  font-weight: 500; cursor: pointer; list-style: none; }
:where(summary)::-webkit-details-marker { display: none; }
:where(summary)::before { content: ""; flex: none; width: 5px; height: 5px; margin: 0 2px 0 3px; border: solid var(--text-3); border-width: 0 1.5px 1.5px 0;
  rotate: -45deg; transition: rotate 200ms cubic-bezier(0.23, 1, 0.32, 1); }
:where(details[open] > summary)::before { rotate: 45deg; }
:where(table) { width: 100%; margin: 0 0 8px; border-collapse: separate; border-spacing: 0; border-radius: 14px; corner-shape: superellipse(0.95); overflow: hidden; }
:where(th, td) { padding: 6px 10px; text-align: left; vertical-align: top; }
:where(th) { background: var(--surface); color: var(--text-2); font-size: 13px; line-height: 18px; font-weight: 500; }
:where(tbody tr:nth-child(even) > td, table > tr:nth-child(even) > td) { background: color-mix(in srgb, var(--surface) 55%, transparent); }
:where(:root) { scrollbar-color: var(--realm-line-strong, var(--surface-2)) transparent; }
:where(:root:not(:hover, :focus-within)) { scrollbar-color: transparent transparent; }

:where(.stack) { display: flex; flex-direction: column; gap: 8px; }
:where(.row) { display: flex; align-items: center; gap: 12px; min-height: 32px; }
:where(.row) > :where(:first-child:not(:only-child)) { flex: 0 0 auto; min-width: 88px; color: var(--text-2); }
:where(.row) > :where(input:not([type=checkbox], [type=radio]), select, progress, meter) { flex: 1 1 auto; min-width: 0; }
:where(.row) > :where(output, .value) { margin-left: auto; min-width: 48px; text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
:where(.actions) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
:where(.stat) { display: flex; flex-direction: column; gap: 2px; }
:where(.stat) > :where(:first-child) { color: var(--text); font-size: 22px; line-height: 28px; font-weight: 600; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
:where(.stat) > :where(:not(:first-child)) { color: var(--text-2); font-size: 13px; line-height: 18px; font-weight: 400; }
:where(.quiet) { color: var(--text-2); font-size: 13px; line-height: 18px; }
:where(:not(.stack, .row) > .card:not(:last-child)) { margin-bottom: 8px; }
:where(.card) { padding: 12px; border-radius: 14px; corner-shape: superellipse(0.95); background: var(--surface); }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;

/** How long a view waits for the fonts its window hands it before it shows in whatever face it has. */
export const FONT_WAIT_MS = 400;

/** Realm's own script, run before the fragment: theme changes in, height out (marked `loaded` once
 *  the page's own load has fired, see AgentView), and a click on a link
 *  that would leave the page does nothing, so the view stays (a link to a place in the page still
 *  works). The link part is for comfort, not a boundary: a script can still set location, and main's
 *  request guard refuses that. It runs first so a fragment that never closes its own <script> or
 *  comment cannot swallow it. */
const prelude = (saved: string, waitsForFonts: boolean) => `(() => {
  const root = document.documentElement;
  const saved = ${saved};
  // A view set in a family Realm hands over as bytes (Inter, or one the person downloaded) is held
  // back until they arrive, so it never draws a frame in the machine's fallback face. Not for long:
  // a host that sends none (an older window) shows it as it is.
  const shown = () => root.removeAttribute("data-fonts");
  if (${waitsForFonts}) { root.setAttribute("data-fonts", "waiting"); setTimeout(shown, ${FONT_WAIT_MS}); }
  const faces = new Set();
  const addFonts = (fonts) => {
    const loads = [];
    for (const f of fonts) {
      if (!f || typeof f.family !== "string" || !(f.data instanceof ArrayBuffer)) continue;
      const key = [f.family, f.weight, f.style, f.data.byteLength].join("|");
      if (faces.has(key)) continue;
      faces.add(key);
      try {
        const face = new FontFace(f.family, f.data, { weight: String(f.weight ?? "400"), style: f.style === "italic" ? "italic" : "normal" });
        document.fonts.add(face);
        loads.push(face.load().catch(() => {}));
      } catch {}
    }
    Promise.all(loads).then(shown);
  };
  // A slider's track is the accent up to its thumb (BASE_CSS), drawn from --realm-range, which follows
  // the value however it is set: by a drag, by the view's own script, or put back by Realm.
  const rangeFill = (el) => {
    const min = el.min === "" ? 0 : +el.min, max = el.max === "" ? 100 : +el.max;
    const at = max > min ? Math.min(100, Math.max(0, ((+el.value - min) / (max - min)) * 100)) : 0;
    el.style.setProperty("--realm-range", at + "%");
  };
  const fillRanges = () => { for (const el of document.querySelectorAll("input[type=range]")) rangeFill(el); };
  for (const name of ["value", "valueAsNumber"]) {
    const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, name);
    if (own && own.set) Object.defineProperty(HTMLInputElement.prototype, name, { ...own, set(v) { own.set.call(this, v); if (this.type === "range") rangeFill(this); } });
  }
  new MutationObserver(fillRanges).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["value", "min", "max", "type"] });
  addEventListener("input", (e) => { if (e.target instanceof HTMLInputElement && e.target.type === "range") rangeFill(e.target); }, true);
  addEventListener("DOMContentLoaded", fillRanges);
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
    if (Array.isArray(m.fonts)) addFonts(m.fonts);
  });
  let last = -1;
  const tell = (loaded) => {
    const h = Math.ceil(root.getBoundingClientRect().height);
    if (h === last && !loaded) return;
    last = h;
    parent.postMessage(loaded ? { type: "realm-view:height", height: h, loaded: true } : { type: "realm-view:height", height: h }, "*");
  };
  // A page taller than its frame scrolls in it, and Realm dissolves the ends that have more past them.
  let more = "";
  const edge = () => {
    const s = document.scrollingElement;
    if (!s) return;
    const now = [s.scrollTop > 1 && "start", s.scrollTop + s.clientHeight < s.scrollHeight - 1 && "end"].filter(Boolean).join(" ");
    if (now === more) return;
    more = now;
    parent.postMessage({ type: "realm-view:edge", more }, "*");
  };
  new ResizeObserver(() => { tell(false); edge(); }).observe(root);
  addEventListener("scroll", edge, { passive: true });
  addEventListener("resize", edge);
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
  // A family named first in quotes is one the window hands over as bytes, or one already on the Mac.
  const waits = /^\s*"/.test(theme.variables["--font"] ?? "");
  return `<!doctype html><html data-mode="${mode}" style="color-scheme: ${mode}"><head><meta charset="utf-8">` +
    `<style>:root { ${vars} }${BASE_CSS}</style><script${nonce ? ` nonce="${nonce}"` : ""}>${prelude(scriptLiteral(state), waits)}</script></head>` +
    `<body>${nonce ? withNonce(stripReachingTags(fragment), nonce) : stripReachingTags(fragment)}</body></html>`;
}
