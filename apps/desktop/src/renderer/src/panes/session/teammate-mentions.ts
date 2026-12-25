import { createContext } from "react";
import { iconSvg } from "@realm/ui";
import type { Teammate } from "@realm/contracts";

/** The space's teammates by handle, for drawing an `@handle` in a reply as the prompter draws it. */
export type TeammateHandles = ReadonlyMap<string, string>;
export const NO_HANDLES: TeammateHandles = new Map();
export const TeammateMentions = createContext<TeammateHandles>(NO_HANDLES);

/** `lead` names the space's Lead, as `team_message` reads it, unless a teammate holds that handle. */
export function teammateHandles(teammates: readonly Pick<Teammate, "id" | "handle" | "lead">[]): TeammateHandles {
  const lead = teammates.find((t) => t.lead);
  return new Map([...(lead ? [["lead", lead.id] as const] : []), ...teammates.map((t) => [t.handle, t.id] as const)]);
}

/** An `@name` standing alone: not the tail of an address (`me@review`), nor the head of a package or a
 *  domain (`@review/ui`, `@review.dev`). */
const MENTION = /(?<![\p{L}\p{N}_@./+-])@([a-z0-9][a-z0-9-]*)(?![\p{L}\p{N}_/@-]|\.[\p{L}\p{N}])/giu;
/** A link has a destination already, and code is text to copy. */
const SKIP = "a, pre, code, button, math, .katex, .msg-token";

/* The sigil's mark is this mask (session.css), not an SVG of six paths in every token: a long chat names
   teammates hundreds of times, and a return to it restyles and lays out each element again. It is the
   glyph `Icon` draws, so a build with the Pro pack masks with the Pro drawing. An SVG read as an image
   needs its namespace. */
document.documentElement.style.setProperty("--msg-token-team",
  `url("data:image/svg+xml,${encodeURIComponent(iconSvg("team", 12).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '))}")`);

/** Draw each teammate a reply names as its token, the prompter's chip at rest: the `@` stays in the text
 *  under the mark, so a copy or a Quote still names the teammate. `html` is already sanitized; a name that
 *  is nobody's handle stays the words the agent wrote, and with none drawn the HTML comes back as it was. */
export function markTeammates(html: string, handles: TeammateHandles): string {
  if (handles.size === 0 || !html.includes("@")) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n.data.includes("@") && !n.parentElement?.closest(SKIP)) texts.push(n);
  }
  let drawn = false;
  for (const t of texts) {
    const out = doc.createDocumentFragment();
    let last = 0;
    for (const m of t.data.matchAll(MENTION)) {
      const handle = m[1]!.toLowerCase(), id = handles.get(handle);
      if (!id) continue;
      const token = doc.createElement("span");
      token.className = "msg-token";
      token.setAttribute("data-kind", "teammate");
      token.setAttribute("data-teammate", id);
      token.setAttribute("role", "link");
      token.setAttribute("tabindex", "0");
      token.title = "Open beside this one";
      token.innerHTML = `<span class="msg-token-sigil">@</span><span class="msg-token-name">${handle}</span>`;
      out.append(t.data.slice(last, m.index), token);
      last = m.index + m[0].length;
    }
    if (last === 0) continue;
    out.append(t.data.slice(last));
    t.replaceWith(out);
    drawn = true;
  }
  return drawn ? doc.body.innerHTML : html;
}
