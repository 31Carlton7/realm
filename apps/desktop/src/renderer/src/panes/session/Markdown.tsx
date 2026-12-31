import DOMPurify from "dompurify";
import { brandMarks, iconSvg, type BrandName } from "@realm/ui";
import { LINK_SERVICE_META, SESSION_LINK_PREFIX, describeLink, scanElementChips, sessionIdFromLink, type LinkService, type MediaFile } from "@realm/contracts";
import { marked, type TokenizerExtensionFunction } from "marked";
import markedFootnote from "marked-footnote";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { grammarFor, highlightToHtml } from "./rich/highlight";
import { mathExtension } from "./rich/math";
import { useRichLibs } from "./rich/rich-libs";
import { mediaExtension, mediaRefsIn } from "./media/md-media";
import { MediaFrame } from "./media/MediaView";
import { useOpenViewer } from "../../components/viewer/open";
import { useAppStoreMaybe } from "../../state/store";
import { useMediaByCandidate } from "./media/use-media";
import { markPaths } from "./file-paths";
import { TeammateMentions, markTeammates } from "./teammate-mentions";
import { markFileRefs, useFileLinks, type FileLinkContext } from "./file-links";
import { NO_ARRIVALS, arrivalLength, markArrivals, noteArrival, type Arrivals } from "./arrival-fade";
import { agentViews, agentViewStreamingHtml, blockFenceAttrs, parkUiBlock, useUiBlockPortals } from "./rich/ui-block-md";
import { fileCardFence, useFileCardPortals } from "./rich/file-card-md";
import { TABLE_TOOLS_HTML, keepTableWords, useTableTools } from "../../components/table-tools";
import { renderStreaming, type StreamCheckpoint } from "./stream-blocks";
import { fenceLanguageName } from "../documents/code-languages";
import { fenceMark } from "../../components/file-icon";

marked.setOptions({ gfm: true, breaks: false });
/* Fenced code is tokenised here rather than left as plain text (Plan 24 W1). It happens BEFORE
 * sanitize on purpose: highlight.js emits only `<span class>` and escapes everything else, and
 * running its output through DOMPurify with the rest of the document keeps one gate for all
 * generated markup instead of a trusted side channel around it. The `language-*` class survives so
 * `decorate` below can still label the block's header. */
marked.use({
  renderer: {
    code({ text, lang, raw }) {
      const name = (lang ?? "").trim().split(/\s+/)[0] ?? "";
      const cards = fileCardFence(name.toLowerCase(), raw, text);
      if (cards) return cards;
      const drawing = agentViewStreamingHtml(name, raw, lang ?? "");
      if (drawing) return drawing;
      // A chart's or a comparison's body is JSON, and reads as JSON for as long as it is code.
      const grammar = grammarFor(/^realm-(?:chart|compare)$/i.test(name) ? "json" : name);
      const cls = ["hljs", name && `language-${name.toLowerCase().replace(/[^\w+-]/g, "")}`].filter(Boolean).join(" ");
      // The trailing newline is marked\'s own: a fence\'s last line ends in one, and dropping it
      // changes what the copy button puts on the clipboard. A block fence that has CLOSED is marked
      // to be drawn (rich/ui-block-md.tsx); one still streaming in stays code.
      return `<pre${blockFenceAttrs(name, raw, lang ?? "")}><code class="${cls}">${highlightToHtml(text, grammar)}\n</code></pre>\n`;
    },
  },
});
marked.use(mathExtension);
/* marked's autolinker only knows `http` and `www`, so a teammate's bare `realm://session/<id>` was
 * left as text and the path marker then drew its `/session/<id>` as a file. It becomes the same link
 * `[Session](realm://session/<id>)` is; `markSessionLinks` below draws both. */
marked.use({
  extensions: [{
    name: "sessionAddress",
    level: "inline",
    start: (src: string) => src.indexOf(SESSION_LINK_PREFIX),
    tokenizer(src: string) {
      // Inside a link's own label marked's autolinker stays out, and so does this.
      if (this.lexer.state.inLink) return undefined;
      const raw = /^realm:\/\/session\/[0-9A-Za-z]+/.exec(src)?.[0];
      if (!raw || !sessionIdFromLink(raw)) return undefined;
      return { type: "link", raw, href: raw, title: null, text: "Session", tokens: [{ type: "text", raw: "Session", text: "Session" }] };
    },
  }],
});
/* Local `![](…)` and `[](…)` become parked placeholders the component below fills with a real
 * player. AFTER the math extension so a formula is never mistaken for a path. */
marked.use(mediaExtension);
marked.use(markedFootnote({ headingClass: "visually-hidden" }));
// Links open in the OS browser: main's setWindowOpenHandler denies in-app windows and hands the URL to the shell.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
});

/* DOMPurify's own list of link schemes, and Realm's link to a session (`realm://session/<id>`) — the one
   a teammate writes into its report that is not the web's. Any other `realm:` link is still dropped. */
export const ALLOWED_URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|realm:\/\/session\/|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

const NO_CITATIONS: readonly string[] = [];

/** How long the copy button holds its ✓ before cross-fading back (matches ToolCard's COPIED_MS). */
const COPIED_MS = 1400;

const noSubscribe = () => () => {};
const COPY_BUTTON_HTML = iconSvg("copy", 14, "copy-icon") + iconSvg("check", 14, "copied-icon")
  + `<span class="md-copy-word copy-word">Copy</span><span class="md-copy-word copied-word">Copied</span>`;
const SOURCE_CODE_HTML = iconSvg("sourceCode", 16, "md-code-mark");

/** The fence's logo as the file marks draw it (`FileMark`), or the `</>` glyph where the set has none. */
export function codeMark(doc: Document, lang: string): Element {
  const mark = fenceMark(lang);
  const span = doc.createElement("span");
  if (!mark) {
    span.innerHTML = SOURCE_CODE_HTML;
    return span.firstElementChild!;
  }
  const img = (src: string, className: string) => {
    const el = doc.createElement("img");
    Object.assign(el, { className, src, alt: "", width: 16, height: 16, draggable: false });
    return el;
  };
  span.className = "file-mark md-code-mark";
  span.dataset.mark = mark.id;
  span.append(img(mark.src, "file-mark-img"));
  if (mark.light) {
    span.dataset.hasLight = "";
    span.append(img(mark.light, "file-mark-img file-mark-light"));
  }
  return span;
}

/** GitHub's admonition syntax: a blockquote whose first line is `[!NOTE]` (or TIP / IMPORTANT /
 *  WARNING / CAUTION). Agents write these constantly and a plain grey bar throws away the one thing
 *  the marker was for — which of the five it is. Anything else in the brackets is left alone. */
const CALLOUTS = new Set(["note", "tip", "important", "warning", "caution"]);

const citeKey = (url: string): string => url.replace(/\/+$/, "");

/** A brand's mark as a token's inline SVG string — the markdown renderer writes HTML, not React. */
export function brandMarkSvg(name: BrandName): string {
  const m = brandMarks[name];
  const paths = typeof m.d === "string" ? [m.d] : m.d;
  const rule = "evenOdd" in m ? ' fill-rule="evenodd"' : "";
  return `<svg class="msg-token-mark" data-brand="${name}" width="12" height="12" viewBox="${("viewBox" in m && m.viewBox) || "0 0 24 24"}" fill="currentColor" aria-hidden="true">${paths.map((d) => `<path d="${d}"${rule}/>`).join("")}</svg>`;
}

/** The app's mark, for a link to it. */
const markSvg = (service: LinkService): string => brandMarkSvg(LINK_SERVICE_META[service].icon as BrandName);

/** A token's name as markup, escaped: the run its hover underline is drawn under. */
function tokenName(doc: Document, label: string): string {
  const name = doc.createElement("span");
  name.className = "msg-token-name";
  name.textContent = label;
  return name.outerHTML;
}

/**
 * A link to an app the agent can reach is drawn as the same token the user's own message draws: the
 * app's mark and a name a person can read, never the URL. The anchor stays an anchor — clicking it
 * still opens the thing — and the URL stays on the title. A link Realm cannot name is left as the
 * agent wrote it.
 */
function markAppLinks(doc: Document): void {
  for (const a of Array.from(doc.body.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const href = a.getAttribute("href") ?? "";
    const ref = describeLink(href);
    if (!ref) continue;
    // The agent's own words for the link win when it wrote any that are not the URL itself.
    const said = (a.textContent ?? "").trim();
    const label = said && said !== href && !/^https?:\/\//.test(said) ? said : ref.label;
    a.className = "msg-token";
    a.setAttribute("data-kind", "link");
    a.setAttribute("data-service", ref.service);
    a.setAttribute("title", href);
    a.innerHTML = `${markSvg(ref.service)}${tokenName(doc, label)}`;
  }
}

/**
 * A link to a session (`realm://session/<id>`, what a teammate writes beside the work it started) is
 * the session's token: its glyph and the words the agent gave it, opening that session beside this
 * one rather than handing an address the OS cannot open to the browser.
 */
function markSessionLinks(doc: Document): void {
  for (const a of Array.from(doc.body.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const id = sessionIdFromLink(a.getAttribute("href") ?? "");
    if (!id) continue;
    const said = (a.textContent ?? "").trim();
    a.className = "msg-token";
    a.setAttribute("data-kind", "session");
    a.setAttribute("data-session", id);
    a.setAttribute("title", "Open beside this one");
    a.removeAttribute("target");
    a.removeAttribute("rel");
    a.innerHTML = `${iconSvg("session", 12, "msg-token-mark")}${tokenName(doc, said || "Session")}`;
  }
}

/**
 * A numbered marker on a link the agent DID fetch.
 *
 * The numbers are the sources list's own, so `[2]` in the prose and `2` in the disclosure are one
 * page. Only links whose href matches something actually retrieved get one: a marker on a url the
 * model merely typed would present a claim as a citation, which is the one thing a citation must
 * never do. A message with no matching links gets no markers and still gets its sources list —
 * they answer different questions ("where did this sentence come from" against "what did you
 * read"), and only the first needs the model to have linked anything.
 */
function markCitations(doc: Document, cite: readonly string[]): void {
  const index = new Map(cite.map((url, i) => [citeKey(url), i + 1]));
  for (const a of Array.from(doc.body.querySelectorAll("a[href]"))) {
    const n = index.get(citeKey(a.getAttribute("href") ?? ""));
    if (n === undefined) continue;
    const sup = doc.createElement("sup");
    sup.className = "md-cite";
    sup.textContent = String(n);
    a.after(sup);
  }
}

/** Post-sanitize DOM pass (DOMParser is inert — never executes scripts; the input is already
 *  DOMPurify-clean, and everything added here is our own static markup):
 *  - A-M1: a wide table must scroll inside its own container instead of stretching the transcript.
 *    The card is a second box around that scroller, so the scroller's bars can sit clear of the
 *    card's rounded corners, and it holds the table's toolbar, which stays put while the rows scroll.
 *  - Plan 9 W2 (BUI CodeBlock): each fenced block becomes an editor panel — a header naming the
 *    fence's language beside a copy control, the <pre> as the body. The button is inert HTML;
 *    the Markdown component below wires it up by delegation. */
function decorate(html: string, cite: readonly string[]): string {
  if (cite.length === 0 && !html.includes("<table") && !html.includes("<pre") && !html.includes("<blockquote") && !html.includes("<a ")) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  markCitations(doc, cite);
  markAppLinks(doc);
  markSessionLinks(doc);
  for (const quote of Array.from(doc.body.querySelectorAll("blockquote"))) {
    const first = quote.firstElementChild;
    const m = /^\[!(\w+)\]\s*/.exec(first?.textContent ?? "");
    const kind = m?.[1]?.toLowerCase() ?? "";
    if (!first || !CALLOUTS.has(kind)) continue;
    // The marker line is the callout's TITLE, not its body: it becomes the header, and whatever the
    // agent wrote after it on the same line stays as the first paragraph.
    first.textContent = first.textContent!.slice(m![0].length);
    if (!first.textContent.trim()) first.remove();
    const head = doc.createElement("div");
    head.className = "md-callout-head";
    head.textContent = kind.charAt(0).toUpperCase() + kind.slice(1);
    quote.prepend(head);
    quote.className = "md-callout";
    quote.setAttribute("data-kind", kind);
  }
  for (const table of Array.from(doc.body.querySelectorAll("table"))) {
    const frame = doc.createElement("div");
    frame.className = "md-table-frame";
    frame.innerHTML = TABLE_TOOLS_HTML;
    const card = frame.appendChild(doc.createElement("div"));
    card.className = "md-table";
    const wrap = card.appendChild(doc.createElement("div"));
    wrap.className = "md-scroll";
    table.replaceWith(frame);
    wrap.appendChild(table);
    keepTableWords(table);
  }
  for (const pre of Array.from(doc.body.querySelectorAll("pre"))) {
    const lang = /language-([\w+-]+)/.exec(pre.querySelector("code")?.className ?? "")?.[1] ?? "";
    const wrap = doc.createElement("div");
    wrap.className = "md-code";
    const head = doc.createElement("div");
    head.className = "md-code-head";
    const bar = head.appendChild(doc.createElement("div"));
    bar.className = "md-code-bar";
    if (lang) {
      const label = doc.createElement("span");
      label.className = "md-code-lang";
      label.textContent = fenceLanguageName(lang);
      bar.append(codeMark(doc, lang), label);
    }
    const copy = doc.createElement("button");
    copy.type = "button";
    copy.className = "md-copy tool-copy";
    copy.setAttribute("aria-label", "Copy code");
    copy.innerHTML = COPY_BUTTON_HTML;
    bar.append(copy);
    pre.replaceWith(wrap);
    wrap.append(head, pre);
    parkUiBlock(wrap);
  }
  return doc.body.innerHTML;
}

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** `@[src/__init__.py]` is one word to markdown, so `markUserTokens` finds it whole: its underscores
 *  read as bold otherwise. One with a `(…)` after it is a link the person wrote. */
const elementChip: TokenizerExtensionFunction = (src) => {
  if (!src.startsWith("@[")) return undefined;
  const chip = scanElementChips(src)[0];
  if (chip?.start !== 0 || src[chip.end] === "(") return undefined;
  const raw = src.slice(0, chip.end);
  return { type: "text", raw, text: raw };
};

/** What a person typed is shown as typed: a tag in it is the characters they wrote, not markup for the
 *  sanitizer to strip, and a line they broke stays broken. Marked's per-call `walkTokens` and
 *  `extensions` replace the registered ones, so those are carried along. */
function typedOptions() {
  const { walkTokens: own, extensions } = marked.defaults;
  return {
    breaks: true,
    extensions: {
      ...extensions!,
      inline: [elementChip, ...(extensions?.inline ?? [])],
      startInline: [(src: string) => src.indexOf("@["), ...(extensions?.startInline ?? [])],
    },
    walkTokens(this: unknown, t: Parameters<NonNullable<typeof own>>[0]) {
      if (t.type === "html") {
        const text = escapeHtml(t.raw);
        Object.assign(t, t.block
          ? { type: "paragraph", text, tokens: [{ type: "text", raw: t.raw, text, escaped: true }] }
          : { type: "text", text, escaped: true });
      }
      return own?.call(this as never, t);
    },
  };
}

/** `cite` — urls the agent actually retrieved for this message, in the order the sources list shows
 *  them. Empty everywhere but an assistant message that fetched something. `typed` is a person's own
 *  message rather than an agent's. */
export function renderMarkdown(text: string, cite: readonly string[] = [], typed = false): string {
  const html = marked.parse(text, { async: false, ...(typed ? typedOptions() : {}) });
  /* MathML and SVG join the HTML profile for KaTeX's sake: it emits `<math>` alongside its visual
   * markup (so the expression can be selected, copied and read aloud) and `<svg>` for the parts CSS
   * cannot draw — surd bars, stretchy braces. With the html profile alone the sanitizer strips both
   * and every formula loses its accessible half and its radicals. */
  return decorate(DOMPurify.sanitize(html, { USE_PROFILES: { html: true, mathMl: true, svg: true }, ADD_ATTR: ["target"], ALLOWED_URI_REGEXP: ALLOWED_URI }), cite);
}

/** The sanitized html with its file paths marked (see `file-paths.ts`), and the places a file in the
 *  session's checkout might be named marked for `useFileLinks` to confirm (`file-links.ts`). Split
 *  from `renderMarkdown` so the citation tests can read one without the other, and so a caller that
 *  has no session to open a path INTO can skip the pass entirely. */
export function renderMarkdownWithPaths(text: string, cite: readonly string[] = [], typed = false): string {
  const doc = new DOMParser().parseFromString(renderMarkdown(text, cite, typed), "text/html");
  markPaths(doc.body);
  markFileRefs(doc.body);
  return doc.body.innerHTML;
}

/** Assistant prose: markdown → sanitized HTML. The text itself is whatever has actually arrived:
 *  deltas pace the stream, there is no reveal timer, so a re-render can never replay it.
 *
 *  §6's entrance is NOT this component's to carry: the rule reaches `.transcript-col`'s direct
 *  children, and the prose has a wrapper above it that owns the mark instead. */
export function Markdown({ text, className = "", cite = NO_CITATIONS, onPath, arrive = false, streaming = false, files, views = false, typed = false, mark, openToken }: {
  text: string; className?: string; cite?: readonly string[];
  /** Draw ```realm-view fences as views. Only for the agent's own reply in a session's transcript:
   *  anywhere else (a PR body, a comment, a skill, a memory) the fence is a stranger's, and stays code. */
  views?: boolean;
  /** A person's own message: their line breaks kept, and a tag they typed shown as they typed it. */
  typed?: boolean;
  /** Draws what the message names (a skill, a picked element, a file) in the rendered, sanitized html,
   *  before teammates are. Keep its identity stable: the message renders again when it changes. */
  mark?: (html: string) => string;
  /** A press on something `mark` drew; true when it opened it. */
  openToken?: (at: EventTarget) => boolean;
  /** The text is still arriving: each frame re-renders only its open last block (`stream-blocks.ts`).
   *  The frame after it stops is a full render, so what stays on screen never depends on the split. */
  streaming?: boolean;
  /** The session's checkout, for drawing a file the prose names as a link that opens it. Absent — a
   *  read-only mount, a message still streaming — leaves every such name as the agent wrote it. */
  files?: FileLinkContext;
  /** Fade in text that arrives after the first render (`arrival-fade.ts`). For prose that STREAMS —
   *  everything else that renders markdown is written once and has nothing arriving. */
  arrive?: boolean;
  /** A path in the prose was clicked. Absent (a read-only mount, a plan sheet) leaves paths as plain
   *  text — a control that cannot do anything is worse than none. */
  onPath?: (path: string, at: HTMLElement) => void;
}) {
  /* Keyed on WHETHER there is a path handler, not on which one: it only picks the renderer, and the
     caller's handler is usually an inline arrow, new on every render. Keyed on its identity, every
     message in the transcript re-parsed and re-sanitised its Markdown whenever the pane re-rendered —
     each keystroke, each streamed event. The handler itself is read at click time, below. */
  const withPaths = onPath !== undefined;
  // KaTeX and highlight.js load after boot; when they land, prose rendered without them renders again.
  const libs = useRichLibs();
  const handles = useContext(TeammateMentions);
  const checkpoint = useRef<StreamCheckpoint | null>(null);
  const viewStore = useAppStoreMaybe();
  const viewsOn = useSyncExternalStore(viewStore?.subscribe ?? noSubscribe, () => viewStore?.getState().agentViews ?? true);
  const drawn = views && viewsOn;
  const html = useMemo(() => {
    agentViews.on = drawn;
    try {
      const render = (source: string) => {
        const html = withPaths ? renderMarkdownWithPaths(source, cite, typed) : renderMarkdown(source, cite, typed);
        return markTeammates(mark ? mark(html) : html, handles);
      };
      if (!streaming) { checkpoint.current = null; return render(text); }
      const out = renderStreaming(text, render, `${withPaths}|${libs}|${drawn}|${typed}|${cite.join(" ")}|${[...handles.keys()].join(" ")}`, checkpoint.current);
      checkpoint.current = out.checkpoint;
      return out.html;
    } finally { agentViews.on = false; }
  }, [text, cite, withPaths, libs, streaming, handles, drawn, typed, mark]);
  const body = useRef<HTMLDivElement>(null);
  const media = useMediaPortals(body, html);
  const blocks = useUiBlockPortals(body, html);
  const cards = useFileCardPortals(body, html, files);
  const tableTools = useTableTools(body);
  // After `useMediaPortals`, whose layout effect writes the markup this one marks: a component's
  // layout effects run in the order its hooks were called.
  useArrivalFade(body, html, arrive);
  // Last: it replaces marked runs with links, and the arrival fade must have read the text first.
  useFileLinks(body, html, files);
  // Copy buttons live inside dangerouslySetInnerHTML, so they are wired by delegation; the ✓ hold
  // is a DOM attribute (the injected nodes are outside React's tree), timers cleared on unmount.
  const timers = useRef(new Map<Element, ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);
  const store = useAppStoreMaybe();
  const openTeammate = (at: EventTarget): boolean => {
    const id = at instanceof Element ? at.closest("[data-teammate]")?.getAttribute("data-teammate") : null;
    const st = store?.getState();
    if (!id || !st) return false;
    const home = Object.values(st.teammates).flat().find((t) => t.id === id)?.homeSessionId;
    st.run(() => (home ? st.peekSession(home) : st.openTeammate(id)));
    return true;
  };
  const onClick = (e: ReactMouseEvent) => {
    if (openToken?.(e.target) || openTeammate(e.target)) return;
    // A footnote's link is a jump within this message. Left to the anchor, its `target="_blank"` would
    // hand `#footnote-1` to the OS browser, and every message's notes share the same ids anyway.
    const note = e.target instanceof Element ? e.target.closest<HTMLElement>("a[data-footnote-ref], a[data-footnote-backref]") : null;
    if (note) {
      e.preventDefault();
      const id = (note.getAttribute("href") ?? "").slice(1);
      const to = Array.from(body.current?.querySelectorAll("[id]") ?? []).find((el) => el.id === id);
      // Centred, so the note clears the fade at the transcript's foot and the prompter docked over it.
      to?.scrollIntoView({ block: "center" });
      return;
    }
    const session = e.target instanceof Element ? e.target.closest<HTMLElement>("a[data-session]") : null;
    if (session) {
      e.preventDefault();
      const st = store?.getState();
      st?.run(() => st.peekSession(session.getAttribute("data-session") ?? ""));
      return;
    }
    const file = e.target instanceof Element ? e.target.closest<HTMLElement>(".md-file") : null;
    if (file && files) {
      const line = file.getAttribute("data-line");
      files.onOpen(file.getAttribute("data-file") ?? "", line ? Number(line) : null);
      return;
    }
    const path = e.target instanceof Element ? e.target.closest<HTMLElement>(".md-path") : null;
    if (path && onPath) { onPath(path.getAttribute("data-path") ?? "", path); return; }
    const btn = e.target instanceof Element ? e.target.closest(".md-copy") : null;
    if (!btn) return;
    const code = btn.closest(".md-code")?.querySelector("pre")?.textContent ?? "";
    void navigator.clipboard.writeText(code);
    btn.setAttribute("data-copied", "");
    clearTimeout(timers.current.get(btn));
    timers.current.set(btn, setTimeout(() => { btn.removeAttribute("data-copied"); timers.current.delete(btn); }, COPIED_MS));
  };
  return (
    <div className={`md ${className}`.trim()}>
      {/* The markup is written imperatively rather than through `dangerouslySetInnerHTML`, and the
          reason is portals: React 19 does not commit a portal into a node it created by setting
          innerHTML, so media parked inside the prose would never appear. A node the effect below
          made is an ordinary foreign node, and portals into it land. The string is the same
          DOMPurify-clean html either way. */}
      <div ref={body} onClick={onClick} onKeyDown={(e) => {
        // The inline-code paths are `<code role="button" tabindex="0">`, which the browser does not
        // activate on Enter or Space the way it does a real `<button>`. The bare-text ones are real
        // buttons and already work; handling both here costs one branch and keeps them equivalent.
        // A file link is an inline `role="link"` for the same reason, and answers the same keys.
        if (e.key !== "Enter" && e.key !== " ") return;
        const file = e.target instanceof Element ? e.target.closest<HTMLElement>(".md-file") : null;
        if (file && files) {
          e.preventDefault();
          const line = file.getAttribute("data-line");
          files.onOpen(file.getAttribute("data-file") ?? "", line ? Number(line) : null);
          return;
        }
        if (e.key === "Enter" && (openToken?.(e.target) || openTeammate(e.target))) { e.preventDefault(); return; }
        const el = e.target instanceof Element ? e.target.closest<HTMLElement>("code.md-path") : null;
        if (!el || !onPath) return;
        e.preventDefault();
        onPath(el.getAttribute("data-path") ?? "", el);
      }} />
      {media}
      {blocks}
      {cards}
      {tableTools}
    </div>
  );
}

/**
 * Marks the text that arrived since the last write, so it fades in rather than stamping on.
 *
 * Runs on every write of the markup, because every write destroys the marks the last one made —
 * which is why the record lives in a ref and the DOM is only ever its projection. Keyed to the
 * markup ALONE, so it runs after a write and never without one: `on` is read, not watched, because
 * a pass over markup that was not rewritten would find the last pass's spans still there and stack
 * a second fade inside them.
 */
function useArrivalFade(body: React.RefObject<HTMLDivElement | null>, html: string, on: boolean) {
  const seen = useRef<Arrivals>(NO_ARRIVALS);
  useLayoutEffect(() => {
    const el = body.current;
    if (!on || !el) return;
    const now = performance.now();
    seen.current = noteArrival(seen.current, arrivalLength(el), now);
    markArrivals(el, seen.current.runs, now);
  }, [html, body]);
}

/**
 * Fills the placeholders `mediaExtension` parked for `![](/local/path)` with real players.
 *
 * Portals rather than markup: the player is a React component with state (playing, muted, the
 * scrub position) and the surrounding prose is an innerHTML blob React does not own. A portal is
 * what lets the two coexist — the span stays where the sentence put it, and the component inside it
 * survives every re-render the stream causes, so a video does not restart mid-message.
 *
 * Nothing is drawn for a path main did not confirm. An agent that embeds a file it failed to write
 * leaves the empty span it always would have, not a broken frame.
 */
function useMediaPortals(body: React.RefObject<HTMLDivElement | null>, html: string) {
  const [refs, setRefs] = useState<{ path: string; el: HTMLElement }[]>([]);
  // Layout effect, not effect: the markup has to be in the DOM before the browser paints, or every
  // message would flash empty for a frame — and, while streaming, on every delta.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    el.innerHTML = html;
    const found = mediaRefsIn(el);
    // Replacing the array unconditionally would re-portal on every delta of a streaming message.
    setRefs((prev) => (prev.length === found.length && prev.every((r, i) => r.el === found[i]!.el) ? prev : found));
  }, [html, body]);
  // Keyed by the candidate, not the resolved path: the placeholder holds `~/out/clip.mp4` and main
  // answers `/Users/me/out/clip.mp4`, so a by-path lookup would find nothing for every `~` embed.
  const byCandidate = useMediaByCandidate(refs.map((r) => r.path));
  const open = useOpenViewer();
  // Every embed main confirmed, in the order the prose has them: an answer showing three renders
  // opens on the one clicked, and ← and → walk the other two.
  const shown = refs.flatMap(({ path }) => { const f = byCandidate.get(path); return f ? [f] : []; });
  const expand = (file: MediaFile) => open?.({
    files: shown.map((f) => ({ path: f.path, mime: f.mime })), index: Math.max(0, shown.findIndex((f) => f.path === file.path)),
  });
  return (
    <>
      {refs.map(({ path, el }) => {
        const file = byCandidate.get(path);
        return file ? createPortal(<MediaFrame file={file} onExpand={open ? () => expand(file) : undefined} />, el, file.path) : null;
      })}
    </>
  );
}
