import type { ReactNode } from "react";
import { Icon } from "@realm/ui";
import { Sheet } from "./Sheet";

/**
 * Every confirmation, one shape: a title, one line naming what it is about, one line of body, at most
 * one tucked detail, two buttons. The tucked detail is an info glyph after the title whose tooltip
 * carries what the sheet used to say in a third paragraph.
 *
 * `children` is for what a particular confirm cannot do without (a choice, a list of what goes);
 * they sit between the body and the buttons and are not a place to put more prose.
 */
export function ConfirmSheet({ title, line, body, info, children, cancelLabel = "Cancel", confirmLabel, onCancel, onConfirm, confirmDisabled, width = 420 }: {
  title: string;
  line?: ReactNode;
  body?: ReactNode;
  info?: string;
  children?: ReactNode;
  cancelLabel?: string;
  confirmLabel: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  confirmDisabled?: boolean;
  width?: number;
}) {
  return (
    <Sheet title={title} onClose={onCancel} width={width} tone="confirm"
      titleAside={info ? <span className="confirm-info" role="img" aria-label={info} title={info}><Icon name="info" size={14} /></span> : undefined}
      footer={<>
        <button type="button" className="btn ghost" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className="btn destructive" disabled={confirmDisabled} onClick={onConfirm}>{confirmLabel}</button>
      </>}>
      <div className="confirm-stack">
        {line && <p className="confirm-line">{line}</p>}
        {body && <p className="confirm-body">{body}</p>}
        {children}
      </div>
    </Sheet>
  );
}
