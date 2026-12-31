import { iconSvg } from "@realm/ui";
import { MAC_SKILL_ID, chipRuns, type ChipRun, type MentionRef } from "@realm/contracts";
import { fileMark } from "./mention-sources";
import { brandMarkSvg } from "./Markdown";
import { drawTeammateMarks, teammateToken, type TeammateHandles } from "./teammate-mentions";

/** What the person's message names, and what the window knows about each, for drawing its tokens. */
export type UserTokens = {
  mentionIds: readonly string[];
  /** The message's own refs by their chip's label: a named file, app, teammate or sub-agent. */
  refs: ReadonlyMap<string, MentionRef>;
  appIcons: Readonly<Record<string, string | null>>;
  handles: TeammateHandles;
  /** Whether a press on this token opens something. One that does not is only its tone. */
  opens: (run: ChipRun, ref: MentionRef | null) => boolean;
};

/** A link has a destination already, and code is text to copy. */
const SKIP = "a, pre, code, button, math, .katex, .msg-token";

/** What a named thing's chip says under the pointer: where the file is, what the app mention did. */
export function refTitle(ref: MentionRef): string {
  if (ref.kind === "role") return ref.childId ? `${ref.label} — started as this session's sub-agent` : `${ref.label} — not started${ref.refused ? `: ${ref.refused}` : ""}`;
  if (ref.kind === "agent") return ref.delivered ? `${ref.label} — passed this message too` : `${ref.label} — not passed on${ref.refused ? `: ${ref.refused}` : ""}`;
  return ref.kind === "app" ? `${ref.name} — computer use for this session (${ref.bundleId})` : ref.path;
}

/** A token's run and the ref it names, read back from the token's own `data-chip`. */
export function tokenRun(raw: string, cx: Pick<UserTokens, "mentionIds" | "refs">): { run: ChipRun; ref: MentionRef | null } | null {
  const run = chipRuns(raw, cx.mentionIds)[0];
  if (!run?.chip || run.text !== raw) return null;
  return { run, ref: run.chip.kind === "element" ? cx.refs.get(run.chip.label) ?? null : null };
}

/** Every token is a mark and a name: a skill's spark, a picked element's target, a file's type, an
 *  app's own icon, @mac's Apple mark, a teammate's own icon. A mention shows the characters the user
 *  typed, `@` included; an element shows its label alone, because `@[` and `]` are delimiters, and the
 *  whole token stays on its `data-chip`, which is what a press reads back. */
export function drawToken(doc: Document, run: ChipRun, cx: UserTokens): HTMLElement {
  const chip = run.chip!;
  const ref = chip.kind === "element" ? cx.refs.get(chip.label) ?? null : null;
  const title = ref ? refTitle(ref) : run.text;
  const teammate = ref?.kind === "role" ? [...cx.handles.values()].find((m) => m.id === ref.roleId) : undefined;
  let el: HTMLElement;
  if (teammate) {
    drawTeammateMarks([teammate]);
    el = teammateToken(doc, teammate.id, chip.label, title);
  } else {
    el = doc.createElement("span");
    el.className = "msg-token";
    el.setAttribute("data-kind", chip.kind);
    if (ref) el.setAttribute("data-ref", ref.kind);
    el.title = title;
    const appIcon = ref?.kind === "app" ? cx.appIcons[ref.path] : null;
    if (appIcon) {
      const img = el.appendChild(doc.createElement("img"));
      img.src = appIcon;
      img.alt = "";
      img.className = "msg-token-mark msg-token-app";
      img.draggable = false;
    } else {
      const icon = ref ? (ref.kind === "app" ? "pointer" : ref.kind === "role" ? "team" : ref.kind === "agent" ? "bot" : fileMark(ref.path))
        : chip.kind === "element" ? "target"
        : run.text === `@${MAC_SKILL_ID}` ? "apple" : "sparkles";
      el.insertAdjacentHTML("beforeend", icon === "apple" ? brandMarkSvg("apple") : iconSvg(icon, 12, "msg-token-mark"));
    }
    const name = el.appendChild(doc.createElement("span"));
    name.className = "msg-token-name";
    name.textContent = chip.kind === "mention" ? run.text : chip.label;
  }
  el.setAttribute("data-chip", run.text);
  // A teammate's token opens its chat whatever the message recorded, as one in a reply does.
  if (!teammate && cx.opens(run, ref)) {
    el.setAttribute("role", "link");
    el.setAttribute("tabindex", "0");
  }
  return el;
}

/**
 * Draw what a person's rendered message names as tokens, in its text and never inside code, a link or
 * another token: a mention typed in backticks is code to copy. Links are the renderer's, which already
 * draws one to a known app as its token. Concatenating a text node's runs gives back its text exactly,
 * so only the tokens change.
 */
export function markUserTokens(html: string, cx: UserTokens): string {
  if (!html.includes("@")) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n.data.includes("@") && !n.parentElement?.closest(SKIP)) texts.push(n);
  }
  let drawn = false;
  for (const t of texts) {
    const runs = chipRuns(t.data, cx.mentionIds);
    if (!runs.some((r) => r.chip && r.chip.kind !== "link")) continue;
    const out = doc.createDocumentFragment();
    for (const r of runs) out.append(r.chip && r.chip.kind !== "link" ? drawToken(doc, r, cx) : r.text);
    t.replaceWith(out);
    drawn = true;
  }
  return drawn ? doc.body.innerHTML : html;
}
