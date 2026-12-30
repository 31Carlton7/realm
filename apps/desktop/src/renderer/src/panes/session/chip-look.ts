import { LINK_SERVICE_META, describeLink, type Chip, type LinkChip, type LinkService } from "@realm/contracts";
import { iconSvg, type BrandName } from "@realm/ui";
import { brandMarkSvg } from "./Markdown";
import { drawToken, type UserTokens } from "./user-text";

/** What the prompter knows about the names in its draft, for drawing them as the sent message will. */
export type ChipLookContext = Omit<UserTokens, "opens"> & {
  /** The draft's pasted links by their chip's label. */
  links: ReadonlyMap<string, LinkChip>;
  /** A command's own mark, as the `/` list draws it. */
  commandIcon: (id: string) => string | null;
  /** An app Realm may not drive: its chip takes the warning tone. */
  appBlocked: boolean;
};

function linkToken(doc: Document, label: string, url: string, service: LinkService | null): HTMLElement {
  const el = doc.createElement("span");
  el.className = "msg-token";
  el.setAttribute("data-kind", "link");
  el.title = url;
  if (service) {
    el.setAttribute("data-service", service);
    el.insertAdjacentHTML("beforeend", brandMarkSvg(LINK_SERVICE_META[service].icon as BrandName));
  }
  const name = el.appendChild(doc.createElement("span"));
  name.className = "msg-token-name";
  name.textContent = label;
  return el;
}

/**
 * A chip in the rich prompter, drawn as the sent message draws the same characters (`drawToken`): the
 * mark and the name in the token's ink, a teammate's own icon with the Lead's star, an app's icon, a
 * link's service mark and its `describeLink` label. A link Realm cannot name is the URL, as in the
 * message. The token's characters stay in the draft; what is drawn is only the name, so a screen
 * reader hears the name.
 */
export function chipToken(doc: Document, text: string, kind: string, cx: ChipLookContext): HTMLElement {
  let el: HTMLElement;
  if (kind === "link") {
    const ref = describeLink(text);
    el = linkToken(doc, ref?.label ?? text, text, ref?.service ?? null);
  } else if (kind === "slash") {
    el = doc.createElement("span");
    el.className = "msg-token";
    el.setAttribute("data-kind", "slash");
    const icon = cx.commandIcon(text.slice(1).toLowerCase());
    if (icon) el.insertAdjacentHTML("beforeend", iconSvg(icon, 12, "msg-token-mark"));
    const name = el.appendChild(doc.createElement("span"));
    name.className = "msg-token-name";
    name.textContent = icon ? text.slice(1) : text;
  } else {
    const element = kind === "element";
    const label = element ? text.slice(2, -1) : text.slice(1);
    const link = element ? cx.links.get(label) : undefined;
    if (link) el = linkToken(doc, label, link.url, link.service);
    else {
      const chip: Chip = { kind: element ? "element" : "mention", label, start: 0, end: text.length };
      el = drawToken(doc, { chip, text }, { ...cx, opens: () => false });
      const ref = element ? cx.refs.get(label) : undefined;
      if (ref?.kind === "app" && cx.appBlocked) el.setAttribute("data-warn", "");
    }
  }
  el.removeAttribute("data-chip");
  el.removeAttribute("role");
  el.removeAttribute("tabindex");
  el.querySelector(".msg-token-sigil")?.setAttribute("aria-hidden", "true");
  const mark = el.querySelector(".msg-token-mark, .msg-token-sigil");
  mark?.classList.add("chip-mark");
  if (mark instanceof HTMLImageElement) mark.classList.add("chip-app");
  return el;
}
