import { z } from "zod";

/**
 * Views the agent makes: a ```realm-view fence in a reply, whose body is a small HTML fragment with
 * inline <style> and <script>, drawn by Realm where the agent put it.
 *
 * The body is untrusted. The agent may have read a hostile page before it wrote it. So it is served
 * by this Mac's server from the views listener, on a host of its own, under a policy fixed here and
 * nowhere else: an opaque origin (sandbox `allow-scripts` and nothing more), no network, and a bridge
 * that hears one thing from it, its height.
 */

export const AGENT_VIEW_FENCE = "realm-view";

/** Every agent view is served on `<key>.agent-view.localhost`, a host of its own, apart from the
 *  MCP views' `.mcp-view.localhost` so main can hold these frames to the stricter rule. */
export const AGENT_VIEW_HOST_SUFFIX = ".agent-view.localhost";

export function isAgentViewHost(hostname: string): boolean {
  return hostname.endsWith(AGENT_VIEW_HOST_SUFFIX) && hostname.length > AGENT_VIEW_HOST_SUFFIX.length;
}

export function isAgentViewUrl(url: string): boolean {
  try { return isAgentViewHost(new URL(url).hostname); } catch { return false; }
}

/** The frame's sandbox: scripts, and nothing else. No same-origin, so the origin is opaque and the
 *  view has no storage, no cookies and no way to reach Realm's page; no forms, popups, modals, top
 *  navigation or downloads. */
export const AGENT_VIEW_SANDBOX = "allow-scripts";
/** The frame's permissions: none, and no moving focus into itself without a press in it, so a view
 *  on a timer cannot take the keys the person types elsewhere. Chromium keeps that check behind
 *  `AGENT_VIEW_BLINK_FEATURES`, which every window that draws views turns on. */
export const AGENT_VIEW_ALLOW = "focus-without-user-activation 'none'";
export const AGENT_VIEW_BLINK_FEATURES = "BlockingFocusWithoutUserActivation";

/**
 * The response header every agent view is served under, with `NONCE` replaced by a fresh nonce for
 * each response (`agentViewCsp`). Fixed: nothing in the fragment can add to it, and there is no
 * 'self', so the listener itself is out of reach too.
 *
 * Scripts: a script element runs only with the nonce, which Realm puts on its own script and on each
 * <script> written in the fragment. That refuses javascript: URLs, which CSP judges by
 * script-src-elem, while inline event handlers (onclick="…") still run under script-src-attr. The
 * view can read the nonce, so this is no boundary for a srcdoc child it writes; the frame preload,
 * which takes WebRTC out of every sub-frame, is (preload/index.ts). A script element the view makes
 * itself needs the nonce too. No 'strict-dynamic': it is not needed for that.
 */
export const AGENT_VIEW_CSP = [
  "default-src 'none'",
  "script-src 'nonce-NONCE'",
  "script-src-elem 'nonce-NONCE'",
  "script-src-attr 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "prefetch-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "webrtc 'block'",
  "sandbox allow-scripts",
].join("; ");

export function agentViewCsp(nonce: string): string {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(nonce)) throw new Error("not a nonce");
  return AGENT_VIEW_CSP.replaceAll("NONCE", nonce);
}

/** What Realm takes out of the main world of every frame inside its windows (the frame preload),
 *  before any page script: WebRTC, which no request guard or policy of this Chromium stops. */
export const SUB_FRAME_REMOVED_GLOBALS = ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"] as const;

/** Past this a body is not drawn. A view that needs more is not a small view. */
export const AGENT_VIEW_SOURCE_MAX = 60_000;
export const AGENT_VIEW_TITLE_MAX = 80;

/** The title in a fence's info string: ```realm-view title="Trip budget". Plain text, cut to length. */
export function agentViewTitle(info: string | null | undefined): string {
  const m = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(info ?? "");
  const raw = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").replace(/\s+/g, " ").trim();
  return raw.slice(0, AGENT_VIEW_TITLE_MAX) || "Untitled view";
}

export function isAgentViewFence(info: string | null | undefined): boolean {
  return ((info ?? "").trim().split(/\s+/)[0] ?? "").toLowerCase() === AGENT_VIEW_FENCE;
}

export type AgentViewParse = { ok: true; html: string } | { ok: false; reason: string };

export function parseAgentView(source: string): AgentViewParse {
  if (source.trim() === "") return { ok: false, reason: "the view is empty" };
  if (source.length > AGENT_VIEW_SOURCE_MAX) return { ok: false, reason: `longer than the ${AGENT_VIEW_SOURCE_MAX.toLocaleString("en-US")} characters Realm draws` };
  return { ok: true, html: source };
}

/**
 * The theme a view starts in: the face, and Realm's tokens by their names. Names are `--` and lower
 * case; values may not hold anything that ends a declaration or the style element they are written
 * into. A value that does is dropped, not escaped.
 */
const VAR_NAME = /^--[a-z][a-z0-9-]{0,40}$/;
const VAR_VALUE = /^[^<>{};\\]{0,200}$/;
export const AgentViewThemeSchema = z.object({
  mode: z.enum(["light", "dark"]),
  variables: z.record(z.string()).transform((vars) =>
    Object.fromEntries(Object.entries(vars).filter(([k, v]) => VAR_NAME.test(k) && VAR_VALUE.test(v)).slice(0, 64))),
});
export type AgentViewTheme = z.output<typeof AgentViewThemeSchema>;

/** The one message a view sends Realm in this slice. Anything else, or anything more, is dropped. */
export const AGENT_VIEW_HEIGHT_MAX = 100_000;
export const AgentViewHeightSchema = z.object({
  type: z.literal("realm-view:height"),
  height: z.number().finite().min(0).max(AGENT_VIEW_HEIGHT_MAX),
  /** Sent from the page's load listener, which Realm's script adds before the fragment runs. */
  loaded: z.literal(true).optional(),
}).strict();

/** Which ends of a page taller than its frame have more past them, in `data-dissolve`'s own words. */
export const AgentViewEdgeSchema = z.object({
  type: z.literal("realm-view:edge"),
  more: z.enum(["", "start", "end", "start end"]),
}).strict();
export type AgentViewEdge = z.infer<typeof AgentViewEdgeSchema>["more"];

/** The names a view paints with, and the Realm token each is read from. Few, and the same in every
 *  theme, so an agent learns them once (the preamble lists them).
 *
 *  The view's page is see-through and stands on its card, so `--bg` is the card's own ground laid solid
 *  on the canvas: a box a view paints with it disappears into the card rather than drawing a slab. The
 *  two surfaces keep their meaning, one and two steps up from that ground. The `--realm-` names are the
 *  base stylesheet's (`agent-view.ts`), for the controls Realm draws; a view need not know them. */
export const AGENT_VIEW_VARIABLES = {
  "--bg": "--fill-1-solid",
  "--surface": "--fill-2",
  "--surface-2": "--fill-3",
  "--text": "--ink",
  "--text-2": "--ink-2",
  "--text-3": "--ink-3",
  "--line": "--line",
  "--accent": "--accent",
  "--accent-text": "--accent-ink",
  "--on-accent": "--on-accent",
  "--red": "--red",
  "--green": "--green",
  "--orange": "--orange",
  "--font": "--font-ui",
  "--mono": "--font-mono",
  "--realm-line-strong": "--line-strong",
  "--realm-accent-fill": "--accent-fill",
  "--realm-accent-fill-hover": "--accent-fill-hover",
  "--realm-accent-fill-press": "--accent-fill-press",
  "--realm-accent-tint": "--accent-tint",
} as const;

/** A font a view is handed with its theme: Realm's own faces, and a family the person downloaded and
 *  chose, as bytes. The frame adds them as `FontFace`s, which fetch nothing, so its policy stays shut. */
export type AgentViewFont = { family: string; weight: string; style: "normal" | "italic"; data: ArrayBuffer };

/** The messages Realm sends a view, and the one a view sends Realm. */
export const AGENT_VIEW_THEME_MESSAGE = "realm-view:theme";

/** Whether views the agent writes are drawn. On unless switched off; off shows the fence as code. */
export const AGENT_VIEWS_KEY = "ui.agentViews";

/**
 * What a view keeps between draws (slice 2). An opaque origin has no storage of its own, so it hands
 * its state to Realm through the bridge and Realm serves it back, as data, in the next page it draws.
 *
 * `own` is what the view gave `realm.save`; `controls` is what Realm's own script kept of its inputs,
 * selects and textareas that have an id, for a view that never calls save. Either way it is held to
 * `AGENT_VIEW_STATE_MAX` characters of JSON, and a save over it is refused whole.
 */
export const AGENT_VIEW_STATE_MAX = 16_384;
/** The most views one session keeps state or a tab for. Past it the least recently touched goes. */
export const AGENT_VIEWS_PER_SESSION = 200;
export const AGENT_VIEW_STATE_MESSAGE = "realm-view:state";

/** Whether the characters of `value`'s strings and object keys alone pass `max`. Each is in its JSON, so
 *  this never says yes for a value whose JSON is within it; it stops as soon as it passes, so a state of
 *  many megabytes is turned away without writing it out. An array's indexes are not in its JSON, so they
 *  are not counted. */
function surelyOver(value: unknown, max: number): boolean {
  let n = 0;
  const seen = new Set<object>();
  const walk = (v: unknown): boolean => {
    if (typeof v === "string") return (n += v.length) > max;
    if (!v || typeof v !== "object" || seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some(walk);
    for (const [k, c] of Object.entries(v)) if ((n += k.length) > max || walk(c)) return true;
    return false;
  };
  return walk(value);
}

/** The JSON a state is stored as, or null when it is not JSON or is over the limit. */
export function agentViewStateJson(state: unknown): string | null {
  if (surelyOver(state, AGENT_VIEW_STATE_MAX)) return null;
  let json: string | undefined;
  try { json = JSON.stringify(state); } catch { return null; }
  return json !== undefined && json.length <= AGENT_VIEW_STATE_MAX ? json : null;
}

export const AgentViewStateSchema = z.object({
  own: z.unknown().optional(),
  controls: z.record(z.union([z.string().max(AGENT_VIEW_STATE_MAX), z.boolean()])).optional(),
}).strict().refine((s) => agentViewStateJson(s) !== null, { message: `a view keeps at most ${AGENT_VIEW_STATE_MAX} characters of state` });
export type AgentViewState = z.infer<typeof AgentViewStateSchema>;

export const AgentViewStateMessageSchema = z.object({
  type: z.literal(AGENT_VIEW_STATE_MESSAGE),
  state: AgentViewStateSchema,
}).strict();

/**
 * Which view in a session this is: the reply's message id, the fence's place among the views in that
 * message, and a hash of its body. The message id is the agent's own and is the same while it streams,
 * once it is final, after a reload and in a fork, so the id is too. Two identical views in one message
 * differ by place; a view edited in place differs by hash.
 */
export function agentViewId(messageId: string, index: number, source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 0x01000193);
  return `${messageId}:${index}:${(h >>> 0).toString(16).padStart(8, "0")}`;
}

export const AgentViewIdSchema = z.string().min(1).max(300);
export const AgentViewPlaceSchema = z.object({ sessionId: z.string().min(1), viewId: AgentViewIdSchema }).strict();
export type AgentViewPlace = z.infer<typeof AgentViewPlaceSchema>;

/**
 * A view open as a tab is an item of the existing kind "app-view" whose refId is the kept row's own
 * `ref`, a ULID like every refId. A new kind, or a refId that is not a ULID, would break an older window
 * or phone, which parse items with a closed enum and an id schema; an older one reads this refId as an
 * MCP view it does not have and says so. (Its schema is in rpc.ts: this file is in the preload's
 * bundle, which may require nothing but electron, and an id schema brings ulid and crypto.)
 */
export type AgentViewKept = { ref: string; sessionId: string; viewId: string; title: string; source: string; kept: boolean; saved?: false }
  | { ref: string; sessionId: null; viewId: null; title: string; source: string; kept: boolean; saved: true };

/**
 * A view saved to the Library (slice 5): a copy Realm keeps for the profile, with the state it had when
 * saved, which is its own from then on. Its tab's refId is the saved row's id, as a kept view's is its
 * ref. It has no session: what it saves goes to its own row, and fill, send and live values are not
 * offered to it. Saving is Realm's button alone; no bridge message asks for it.
 */
export const LIBRARY_VIEW_UNTIED = "Saved in the Library, away from its session: its buttons can't fill or send a message, and it hears nothing live.";

/** Whether a view's source reaches for anything a saved view is not given: fill, send or a live value. */
export const usesSessionControls = (source: string): boolean => /\brealm\s*\.\s*(fill|send|live)\b/.test(source);

/**
 * Controls (slice 3). A view can put text in its session's prompter (`realm.fill`), or send it as the
 * person's message (`realm.send`), and only on a real click or key press in its own frame: the frame
 * preload hears the gesture in its isolated world and tells main, and main spends it on one action
 * within `AGENT_VIEW_GESTURE_MS`. The page's word that it was clicked proves nothing.
 *
 * The text is plain text, refused whole when it breaks a rule (`agentViewTextRefusal`), never cut.
 */
export const AGENT_VIEW_FILL_MESSAGE = "realm-view:fill";
export const AGENT_VIEW_SEND_MESSAGE = "realm-view:send";
export const AGENT_VIEW_TEXT_MAX = 4_000;
export const AGENT_VIEW_GESTURE_MS = 1_000;
/** Whether a send from a view goes as a message. On unless switched off; off, it fills the prompter. */
export const AGENT_VIEWS_SEND_KEY = "ui.agentViewsSend";

export const AgentViewActionSchema = z.object({
  type: z.enum([AGENT_VIEW_FILL_MESSAGE, AGENT_VIEW_SEND_MESSAGE]),
  text: z.string(),
}).strict();
export type AgentViewAction = z.infer<typeof AgentViewActionSchema>;

/** A message a view sent on the person's click names the view: shown on it in the transcript ("Sent
 *  from Trip budget") and told to the agent with it. */
export const AgentViewSenderSchema = z.object({ title: z.string().min(1).max(AGENT_VIEW_TITLE_MAX) }).strict();
export type AgentViewSender = z.infer<typeof AgentViewSenderSchema>;

/** Characters a person cannot see: controls other than tab and new line, the line and paragraph
 *  separators, bidi marks, embeddings, overrides and isolates, zero-width and joiner characters, soft
 *  hyphen, fillers, variation selectors, interlinear annotation marks, and Unicode tags. Each can make
 *  the text a person reads differ from the text that is sent. */
const HIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E007F}]|\p{Variation_Selector}|\u034F|\u17B4|\u17B5/u;
/** The two of them an emoji needs, one at a time: a joiner between two emoji, and the selector that
 *  asks for an emoji's colour picture right after it. Anywhere else they hide data. */
const EMOJI_JOINER = /(?<=\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})?)\u200D(?=\p{Extended_Pictographic})/gu;
const EMOJI_SELECTOR = /(?<=\p{Emoji})\u{FE0F}/gu;
const CHIP_TOKEN = /@\[[^\][\n]+\]/;

/** Whether `text` holds a character the person would not see, emoji sequences aside. */
export function hasHiddenChars(text: string): boolean {
  return HIDDEN_CHARS.test(text.replace(EMOJI_JOINER, "").replace(EMOJI_SELECTOR, ""));
}

/**
 * Why a view's text is refused, or null when it may be filled or sent. Nothing is stripped or cut. A
 * text that starts with "/" or "!" is refused too: the prompter and the agents' own CLIs read those as
 * a command or a shell line, and a view's text is never either. So is an `@[name]` token, which the
 * prompter would turn back into a file, app or picked element the person once named.
 */
export function agentViewTextRefusal(text: string): string | null {
  if (text.trim() === "") return "the text is empty";
  if (text.length > AGENT_VIEW_TEXT_MAX) return `the text is longer than ${AGENT_VIEW_TEXT_MAX.toLocaleString("en-US")} characters`;
  if (hasHiddenChars(text)) return "the text has characters that would not show";
  if (/^\s*[/!]/.test(text)) return "the text starts with / or !, which Realm would read as a command";
  if (CHIP_TOKEN.test(text)) return "the text names a file or item with @[...], which Realm would attach";
  return null;
}

/** Why a view's title may not name a message it sent, or null. The agent writes it too: one line, every
 *  character visible. */
export function agentViewTitleRefusal(title: string): string | null {
  if (title.trim() === "" || title.length > AGENT_VIEW_TITLE_MAX) return "the view's title is empty or too long";
  if (/[\n\r]/.test(title) || hasHiddenChars(title)) return "the view's title has characters that would not show";
  return null;
}

/**
 * Live values. A view can follow three things about the session it sits in, and only these:
 * its latest test run, its sub-agents and its spend. Rule 6 said no Realm data goes into a view but
 * theme values; this is the one loosening of it, and these three shapes are all of it.
 *
 * The view asks by name over the bridge (`realm.live(name, callback)`), Realm answers that frame's own
 * window with `AGENT_VIEW_VALUE_MESSAGE`, at most once a second and only when the value changed. A view
 * names no session: the values are always its own session's. Nothing in them names a session, item or
 * agent by id, a token, an account or a plan: titles and states, counts, the test runner's name, money,
 * and failing tests' names as the runner prints them, which often begin with the test file's path inside
 * the project (an absolute path is cut to the file's name). They cannot leave the view by any way the
 * policy and main's request guard leave open, and the one way out a view has, `realm.send` and
 * `realm.fill` on a real press, shows its text to the person.
 */
export const AGENT_VIEW_LIVE_MESSAGE = "realm-view:live";
export const AGENT_VIEW_VALUE_MESSAGE = "realm-view:value";
export const AGENT_VIEW_LIVE_NAMES = ["tests", "agents", "spend"] as const;
export type AgentViewLiveName = (typeof AGENT_VIEW_LIVE_NAMES)[number];
/** How often one view is told a value, at most. */
export const AGENT_VIEW_LIVE_MS = 1_000;
export const AGENT_VIEW_LIVE_LIST_MAX = 50;
export const AGENT_VIEW_LIVE_TEXT_MAX = 200;

/** A view asks for a value (`on: true`) or stops asking (`on: false`). Nothing else is heard. */
export const AgentViewLiveAskSchema = z.object({
  type: z.literal(AGENT_VIEW_LIVE_MESSAGE),
  name: z.enum(AGENT_VIEW_LIVE_NAMES),
  on: z.boolean(),
}).strict();

export type AgentViewLiveAgentState = "waiting" | "running" | "needs you" | "done" | "failed" | "stopped";
export type AgentViewLiveAgents = { title: string; state: AgentViewLiveAgentState; startedAt: number; endedAt: number | null }[];
/** The numbers the session panel shows, by its names: Context, Output and Turns, and Cost when the agent
 *  reported one (Claude's cost is its list-price figure for the tokens, whatever the plan; null if none). */
export type AgentViewLiveSpend = { context: number; output: number; turns: number; costUsd: number | null };
export type AgentViewLiveTests = {
  /** "unknown" when Realm cannot tell: the output says nothing it reads and the exit is not the test
   *  command's own (a pipe, `;`, `||`), or the run was refused, cut short or sent to the background. */
  state: "running" | "passed" | "failed" | "unknown" | "none";
  passed: number | null; failed: number | null; skipped: number | null;
  /** The test runner's name ("vitest", "pytest", "go test"), never the command line: a command can hold
   *  a secret in an environment assignment or an argument, and the runner is what a view needs. */
  command: string | null;
  startedAt: number | null; endedAt: number | null;
  failing: string[];
};
export type AgentViewLiveValue = AgentViewLiveTests | AgentViewLiveAgents | AgentViewLiveSpend;

const HIDDEN_ALL = new RegExp(HIDDEN_CHARS.source, "gu");
/** Text for a live value: the characters a person cannot see taken out, and cut to length. */
export function liveText(text: string): string {
  return [...text.replace(HIDDEN_ALL, "")].slice(0, AGENT_VIEW_LIVE_TEXT_MAX).join("");
}
/** A count, time or amount for a live value: a finite number, or null. */
export const liveNumber = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
