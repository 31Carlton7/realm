import { Icon } from "@realm/ui";
import type { Block } from "./transcript-model";

type DesignEditBlock = Extract<Block, { kind: "design_edit" }>;

const PROP_ICON: Record<string, "edit" | "squareRoundCorner"> = { Text: "edit", Radius: "squareRoundCorner" };

/** "src/components/Hero.tsx" is "Hero": the component the element sits in. */
function componentOf(file: string): string {
  return file.split("/").pop()!.replace(/\.[^.]+$/, "");
}

/**
 * A design edit in the transcript. An event that carries the element it was scoped to draws the mock's
 * log (mock: .dm-log) above the applied line: what was selected, then one line per property that
 * changed. An event from before those fields existed draws the one applied line it always did.
 */
export function DesignEditLines({ block, enter }: { block: DesignEditBlock; enter: boolean }) {
  const applied = <div className="msg-design-edit" role="note" data-enter={enter || undefined}>
    <Icon name="edit" size={14} />Applied design edit <b>{block.label}</b>
  </div>;
  if (!block.element) return applied;
  return <>
    <div className="msg-design-log" data-enter={enter || undefined}>
      <div className="msg-design-edit" role="note">
        <Icon name="designPick" size={14} />Selected <b>{block.element.name}</b>{block.file ? ` in ${componentOf(block.file)}` : ""}
      </div>
      {block.changes?.map((c, i) => <div key={i} className="msg-design-edit" role="note">
        <Icon name={PROP_ICON[c.prop] ?? "edit"} size={14} />{c.prop}
        {c.from !== undefined && <span className="was">{c.from}</span>}
        <b>{c.to}</b>
      </div>)}
    </div>
    {applied}
  </>;
}
