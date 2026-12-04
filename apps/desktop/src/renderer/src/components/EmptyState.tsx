import { Icon, type IconName } from "@realm/ui";
import type { ReactNode } from "react";

/**
 * What a page or a pane shows when it has nothing to show: a glyph on its tile, a title of five words
 * or fewer, a caption of two lines at most, and at most one primary action. Every empty view draws
 * through this, so the same moment reads as one kind of thing wherever it happens.
 *
 * `path` is a folder or file the state is about, in mono under the title. `note` is a quieter line
 * under the actions, for a step the action leaves to the person (what to do in the terminal it opens).
 */
export function EmptyState({ icon, title, path, children, actions, note, heading = "h2", role, className }: {
  icon?: IconName | (string & {});
  title?: ReactNode;
  path?: string;
  children?: ReactNode;
  actions?: ReactNode;
  note?: ReactNode;
  heading?: "h1" | "h2";
  role?: "status";
  className?: string;
}) {
  const Heading = heading;
  return (
    <div className={className ? `empty-state ${className}` : "empty-state"} role={role}>
      {/* off-ladder: the mockup draws the empty state's glyph at 22 to fill its 44 tile. */}
      {icon && <span className="empty-state-tile"><Icon name={icon} size={22} /></span>}
      {title && <Heading className="empty-state-title">{title}</Heading>}
      {path && <p className="empty-state-path">{path}</p>}
      {children && <p className="empty-state-line">{children}</p>}
      {actions && <div className="empty-state-actions">{actions}</div>}
      {note && <p className="empty-state-note">{note}</p>}
    </div>
  );
}
