import { agentViewId, agentViewTitle, fenceClosed, isAgentViewFence, parseAgentView, uiBlockKind, type UiBlockKind } from "@realm/contracts";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AgentView } from "../../app-view/AgentView";
import { UiBlockPortal } from "./UiBlock";

/**
 * Where a ```mermaid, ```realm-chart or ```realm-compare fence becomes a block in assistant prose.
 *
 * The code renderer in `Markdown.tsx` still writes the fence as highlighted code — that is what a
 * body that does not parse falls back to, and it is the source a reader can show again — and marks
 * it to be drawn only once its closing fence has arrived. `decorate` then parks the code in a
 * placeholder, and `useUiBlockPortals` portals the drawn block into it: the media extension's
 * pattern, for the same reason, since the prose is an innerHTML blob React does not own.
 */

/** Stamped on a fence the renderer itself parked, so markup an agent wrote by hand (`<pre
 *  data-ui-block>`) cannot pass for one and draw before its fence has closed. */
export const BLOCK_MARK = Math.random().toString(36).slice(2, 10);

/** The attributes the code renderer adds to a block fence's `<pre>` — none for any other fence, or
 *  for a block fence still open. */
export function blockFenceAttrs(lang: string, raw: string, info = lang): string {
  if (isAgentViewFence(lang)) {
    return agentViews.on && fenceClosed(raw) ? ` data-ui-block="agent-view" data-ui-mark="${BLOCK_MARK}" data-ui-title="${escapeAttr(agentViewTitle(info))}"` : "";
  }
  const kind = uiBlockKind(lang);
  return kind && fenceClosed(raw) ? ` data-ui-block="${kind}" data-ui-mark="${BLOCK_MARK}"` : "";
}

/** Whether ```realm-view fences are drawn in the Markdown being rendered now. Off unless `Markdown`
 *  is rendering an agent's reply with views on (its `views` prop and Settings ▸ Appearance), and off
 *  again once it has: anything else rendered meanwhile shows the fence as code. */
export const agentViews = { on: false };

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What a ```realm-view fence still streaming in is shown as: one line, never its markup scrolling
 *  past. Null for every other fence, for one that has closed, and while views are switched off. */
export function agentViewStreamingHtml(lang: string, raw: string, info: string): string | null {
  if (!isAgentViewFence(lang) || !agentViews.on || fenceClosed(raw)) return null;
  return `<p class="agent-view-drawing">The agent is drawing \u201c${escapeAttr(agentViewTitle(info))}\u201d\u2026</p>\n`;
}

/** Run by `decorate` on each code panel it builds: a parked block's panel goes into the placeholder,
 *  with a slot in its head for the reason it stays code, if it does. */
export function parkUiBlock(panel: HTMLElement): void {
  const pre = panel.querySelector("pre");
  if (pre?.getAttribute("data-ui-mark") !== BLOCK_MARK) { pre?.removeAttribute("data-ui-block"); return; }
  const kind = pre.getAttribute("data-ui-block") ?? "";
  const title = pre.getAttribute("data-ui-title");
  pre.removeAttribute("data-ui-mark");
  pre.removeAttribute("data-ui-block");
  pre.removeAttribute("data-ui-title");
  const doc = panel.ownerDocument;
  const holder = doc.createElement("div");
  holder.className = "md-block";
  holder.setAttribute("data-ui-block", kind);
  if (title !== null) holder.setAttribute("data-ui-title", title);
  const reason = doc.createElement("span");
  reason.className = "md-block-reason";
  panel.querySelector(".md-code-lang")?.after(reason);
  panel.replaceWith(holder);
  holder.appendChild(panel);
}

/** Fills the placeholders `parkUiBlock` made. After `useMediaPortals`, whose layout effect writes
 *  the markup these are read from. */
export function useUiBlockPortals(body: RefObject<HTMLDivElement | null>, html: string): ReactNode {
  const [refs, setRefs] = useState<{ kind: UiBlockKind | "agent-view"; title: string; source: string; el: HTMLElement; reason: HTMLElement | null }[]>([]);
  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    const found = Array.from(root.querySelectorAll<HTMLElement>(".md-block")).flatMap((el) => {
      const kind = el.dataset["uiBlock"] as UiBlockKind | "agent-view" | undefined;
      const code = el.querySelector("pre code");
      // The renderer ends the highlighted text with the fence's own newline; the body is what is inside.
      return kind && code ? [{ kind, title: el.dataset["uiTitle"] ?? "", source: (code.textContent ?? "").replace(/\n$/, ""), el, reason: el.querySelector<HTMLElement>(".md-block-reason") }] : [];
    });
    setRefs((prev) => (prev.length === found.length && prev.every((r, i) => r.el === found[i]!.el) ? prev : found));
  }, [html, body]);
  let views = 0;
  return refs.map((r, i) => createPortal(r.kind === "agent-view"
    ? <AgentViewPortal title={r.title} source={r.source} reasonSlot={r.reason} index={views} overCount={++views > AGENT_VIEWS_PER_MESSAGE} />
    : <UiBlockPortal kind={r.kind} source={r.source} reasonSlot={r.reason} />, r.el, String(i)));
}

/** The most views drawn in one message; the rest stay code (DESIGN rule 15). */
export const AGENT_VIEWS_PER_MESSAGE = 8;

/** The reply a Markdown body is, when it is one of a session's: what a view in it is kept under. Absent
 *  (a plan, a document, a read-only mount), views are drawn and keep nothing. */
export const AgentViewMessage = createContext<{ sessionId: string; messageId: string } | null>(null);

/** A closed ```realm-view fence: the view, or its code with the reason it stayed code. */
function AgentViewPortal({ title, source, reasonSlot, index, overCount }: { title: string; source: string; reasonSlot: HTMLElement | null; index: number; overCount: boolean }) {
  const message = useContext(AgentViewMessage);
  const place = useMemo(() => message ? { sessionId: message.sessionId, viewId: agentViewId(message.messageId, index, source) } : null,
    [message?.sessionId, message?.messageId, index, source]);
  const parsed = useMemo(() => parseAgentView(source), [source]);
  const [failed, setFailed] = useState<string | null>(null);
  const onFailed = useCallback((reason: string) => setFailed(reason), []);
  const reason = overCount ? `only the first ${AGENT_VIEWS_PER_MESSAGE} views in a message are drawn` : parsed.ok ? failed : parsed.reason;
  if (reason) return reasonSlot ? createPortal(<>Not drawn: {reason}</>, reasonSlot) : null;
  return <AgentView title={title} source={source} onFailed={onFailed} place={place} />;
}
