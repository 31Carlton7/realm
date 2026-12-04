import type { ElementType, HTMLAttributes } from "react";

/** A group the eye rests in: the card's fill on the card rung, with no edge and no lift. */
export function Card({ as: Tag = "div", className, ...rest }: HTMLAttributes<HTMLElement> & { as?: ElementType }) {
  return <Tag className={className ? `card ${className}` : "card"} {...rest} />;
}
