import { createContext } from "react";
import { teammateIconSvg } from "@realm/ui";
import type { Teammate, TeammateIcon } from "@realm/contracts";

/** A teammate as its mention draws it: who it opens, and the icon its mark is. */
export type TeammateMark = { id: string; icon: TeammateIcon; lead: boolean };
/** The space's teammates by handle, for drawing an `@handle` in a reply as the prompter draws it. */
export type TeammateHandles = ReadonlyMap<string, TeammateMark>;
export const NO_HANDLES: TeammateHandles = new Map();
export const TeammateMentions = createContext<TeammateHandles>(NO_HANDLES);

/** `lead` names the space's Lead, as `team_message` reads it, unless a teammate holds that handle. */
export function teammateHandles(teammates: readonly Pick<Teammate, "id" | "handle" | "lead" | "icon">[]): TeammateHandles {
  const mark = (t: (typeof teammates)[number]): TeammateMark => ({ id: t.id, icon: t.icon, lead: t.lead });
  const lead = teammates.find((t) => t.lead);
  return new Map([...(lead ? [["lead", mark(lead)] as const] : []), ...teammates.map((t) => [t.handle, mark(t)] as const)]);
}

/** The same teammates, drawn the same way: what `Transcript` compares before handing messages a new map. */
export const sameMark = (a: TeammateMark | undefined, b: TeammateMark): boolean =>
  !!a && a.id === b.id && a.lead === b.lead && a.icon.shape === b.icon.shape && a.icon.color === b.icon.color;

/** An `@name` standing alone: not the tail of an address (`me@review`), nor the head of a package or a
 *  domain (`@review/ui`, `@review.dev`). */
const MENTION = /(?<![\p{L}\p{N}_@./+-])@([a-z0-9][a-z0-9-]*)(?![\p{L}\p{N}_/@-]|\.[\p{L}\p{N}])/giu;
/** A link has a destination already, and code is text to copy. */
const SKIP = "a, pre, code, button, math, .katex, .msg-token";

/** The size a mention's mark is drawn at, the app icon's size in a token. */
export const TEAMMATE_MARK_PX = 14;

/* A teammate's mark is its own icon, as one picture per teammate set on a stylesheet rule keyed by its
   id (`--teammate-mark`, session.css paints it), not an SVG in every token: a long chat names teammates
   hundreds of times, and a return to it restyles and lays out each element again. A picture is its own
   document and cannot follow the window's face, so each teammate has one for each face. */
const rules = new Map<string, { key: string; css: string }>();
let sheet: HTMLStyleElement | null = null;

const picture = (m: TeammateMark, face: "dark" | "light") =>
  `url("data:image/svg+xml,${encodeURIComponent(teammateIconSvg(m.icon, TEAMMATE_MARK_PX, m.lead, face))}")`;

/** Write the rule for every teammate in `marks` whose picture the stylesheet does not hold yet. Rules for
 *  another space's teammates stay: the sheet is the window's, and one window shows several spaces. */
export function drawTeammateMarks(marks: Iterable<TeammateMark>): void {
  let changed = false;
  for (const m of marks) {
    const key = `${m.icon.shape} ${m.icon.color} ${m.lead}`;
    if (rules.get(m.id)?.key === key) continue;
    const at = `[data-teammate=${JSON.stringify(m.id)}]`;
    rules.set(m.id, { key, css: `${at} { --teammate-mark: ${picture(m, "dark")}; }\n:root[data-mode="light"] ${at} { --teammate-mark: ${picture(m, "light")}; }` });
    changed = true;
  }
  if (!changed) return;
  sheet ??= document.head.appendChild(document.createElement("style"));
  sheet.textContent = [...rules.values()].map((r) => r.css).join("\n");
}

/** A teammate's token: its `@` stays in the text under the mark, so a copy or a Quote still names the
 *  teammate. */
export function teammateToken(doc: Document, id: string, name: string, title = "Open beside this one"): HTMLElement {
  const token = doc.createElement("span");
  token.className = "msg-token";
  token.setAttribute("data-kind", "teammate");
  token.setAttribute("data-teammate", id);
  token.setAttribute("role", "link");
  token.setAttribute("tabindex", "0");
  token.title = title;
  const sigil = token.appendChild(doc.createElement("span"));
  sigil.className = "msg-token-sigil";
  sigil.textContent = "@";
  const label = token.appendChild(doc.createElement("span"));
  label.className = "msg-token-name";
  label.textContent = name;
  return token;
}

/** Draw each teammate a reply names as its token, the prompter's chip at rest. `html` is already
 *  sanitized; a name that is nobody's handle stays the words the agent wrote, and with none drawn the
 *  HTML comes back as it was. */
export function markTeammates(html: string, handles: TeammateHandles): string {
  if (handles.size === 0 || !html.includes("@")) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n.data.includes("@") && !n.parentElement?.closest(SKIP)) texts.push(n);
  }
  let marked = false;
  for (const t of texts) {
    const out = doc.createDocumentFragment();
    let last = 0;
    for (const m of t.data.matchAll(MENTION)) {
      const handle = m[1]!.toLowerCase(), mark = handles.get(handle);
      if (!mark) continue;
      out.append(t.data.slice(last, m.index), teammateToken(doc, mark.id, handle));
      last = m.index + m[0].length;
    }
    if (last === 0) continue;
    out.append(t.data.slice(last));
    t.replaceWith(out);
    marked = true;
  }
  if (!marked) return html;
  drawTeammateMarks(handles.values());
  return doc.body.innerHTML;
}
