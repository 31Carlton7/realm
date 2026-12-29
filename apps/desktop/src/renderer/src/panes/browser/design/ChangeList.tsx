import { useRef, type ReactNode } from "react";
import { Icon, type IconName } from "@realm/ui";
import { useDissolve } from "../../../components/ScrollFades";
import { elementName } from "./read-styles";
import type { DesignGroup } from "./use-design-mode";

/** Each inspector field's glyph in the list, by the field's key. */
const FIELD_GLYPHS: Record<string, IconName> = {
  text: "edit", size: "arrowUpDown", leading: "arrowUpDown", tracking: "arrowUpDown", fill: "image", ink: "image",
  radius: "squareRoundCorner", borderWidth: "squareRoundCorner", borderColour: "squareRoundCorner", gap: "splitRight",
};

/** The column's body between its head and its foot, scrolling, and dissolving at the ends it scrolls past. */
export function ColumnScroll({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  return <div ref={scroller} className="dm-scroll">{children}</div>;
}

/**
 * The Changes tab: every pending edit on the page, grouped by element, newest element first, in the
 * transcript's design-edit grammar, then the comments pinned to it. A row's × drops that edit and puts
 * the page's value back, or drops the comment.
 * Versions sits under the groups, because a version is about the edit as a whole.
 */
export function ChangeList({ groups, onDrop, onDropComment, versions }: {
  groups: DesignGroup[]; onDrop(selector: string, key: string): void; onDropComment(selector: string, index: number): void; versions?: ReactNode;
}) {
  return <ColumnScroll>
    {groups.length === 0 && <div className="dm-empty">
      <span className="dm-tile"><Icon name="edit" size={20} /></span>
      <span className="dm-empty-title">No changes yet</span>
      <span className="dm-empty-cap">Edits to any element on this page gather here until you send them.</span>
    </div>}
    {groups.map(({ element, changes, comments }) => {
      const { name, tag } = elementName(element.selector, element.tag);
      const file = element.source ? element.source.file.split("/").pop() : null;
      return <section key={element.selector} className="dm-group" aria-label={name}>
        <div className="dm-group-h">{name}<span className="dm-tagchip">{tag}</span>{element.source && <span className="dm-src">{file}:{element.source.line}</span>}</div>
        {Object.entries(changes).map(([key, c]) => <div key={key} className="dm-change">
          <Icon name={FIELD_GLYPHS[key] ?? "edit"} size={14} />
          <b>{c.label}</b><span className="was">{c.from}</span>{c.to}
          <button type="button" className="icon-btn ghost dm-change-x" aria-label={`Drop the ${c.label.toLowerCase()} edit`} title="Drop this edit"
            onClick={() => onDrop(element.selector, key)}><Icon name="close" size={12} /></button>
        </div>)}
        {comments.map((text, i) => <div key={`comment-${i}`} className="dm-change dm-comment">
          <Icon name="pin" size={14} />
          <span>{text}</span>
          <button type="button" className="icon-btn ghost dm-change-x" aria-label="Drop this comment" title="Drop this comment"
            onClick={() => onDropComment(element.selector, i)}><Icon name="close" size={12} /></button>
        </div>)}
      </section>;
    })}
    {versions}
  </ColumnScroll>;
}
