import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { APP_DRIVE_GLOBAL, NO_AGENT_ATTR, type BrowserAction } from "@realm/contracts";
import { AppDriveHost } from "../../../main/app-drive";
import { Menu } from "./Menu";

/**
 * `app_act` driving a real Menu. The ref check in `app-drive.ts` is of the row an act starts on, but
 * a letter typed in an open menu moves the focus to the row it starts, so `type` with `submit` could
 * start on an unmarked row and press a marked one with its Return.
 */

/** CDP over this jsdom document: refs are the menu's rows, keys go to the focused element. */
function cdpOver(rows: HTMLElement[]) {
  const node = (id: unknown) => rows[Number(id) - 1]!;
  const send = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    switch (method) {
      case "Runtime.evaluate": {
        const expression = String(params.expression);
        // The drive marks and the focus check run as they would in the window; the drawn marks do not.
        if (!expression.includes(APP_DRIVE_GLOBAL) && !expression.includes(NO_AGENT_ATTR)) return {};
        return { result: { value: (0, eval)(expression) } };
      }
      case "DOM.resolveNode": return { object: { objectId: String(params.backendNodeId) } };
      case "Runtime.callFunctionOn": {
        const fn = (0, eval)(`(${String(params.functionDeclaration)})`) as (this: HTMLElement) => unknown;
        return { result: { value: fn.call(node(params.objectId)) } };
      }
      case "DOM.describeNode": return { node: { nodeName: "BUTTON", attributes: [] } };
      case "DOM.focus": node(params.backendNodeId).focus(); return {};
      case "DOM.getContentQuads": return { quads: [] };
      case "Input.dispatchKeyEvent": {
        const type = params.type === "keyUp" ? "keyup" : "keydown";
        act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent(type, { key: String(params.key), bubbles: true, cancelable: true })); });
        return {};
      }
      default: return {};
    }
  };
  return send;
}

describe("an agent typing into an open menu", () => {
  afterEach(cleanup);

  it("never presses a marked row its letters moved the focus to", async () => {
    // THE MUTANT: check only the row the act names. "del" walks the focus from Rename to Delete…,
    // and the Return that `submit` sends deletes.
    const rename = vi.fn();
    const remove = vi.fn();
    (window as unknown as Record<string, unknown>)[APP_DRIVE_GLOBAL] ??= Object.freeze({ begin: () => true, end: () => {} });
    render(<Menu label="Session" onClose={() => {}} items={[
      { label: "Rename", onSelect: rename },
      { label: "Delete…", onSelect: remove, danger: true },
    ]} />);
    const rows = [screen.getByRole("menuitem", { name: "Rename" }), screen.getByRole("menuitem", { name: "Delete…" })];
    expect(rows[1]).toHaveAttribute(NO_AGENT_ATTR);

    const drive = new AppDriveHost({ attach: () => ({ send: cdpOver(rows) }) });
    const r = await drive.act({ kind: "type", ref: 1, text: "del", submit: true } as BrowserAction);

    expect(remove).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: false, refused: "realm_protected" });
  });

  it("still types and presses an unmarked row", async () => {
    const rename = vi.fn();
    (window as unknown as Record<string, unknown>)[APP_DRIVE_GLOBAL] ??= Object.freeze({ begin: () => true, end: () => {} });
    render(<Menu label="Session" onClose={() => {}} items={[
      { label: "Delete…", onSelect: () => {}, danger: true },
      { label: "Rename", onSelect: rename },
    ]} />);
    const rows = [screen.getByRole("menuitem", { name: "Delete…" }), screen.getByRole("menuitem", { name: "Rename" })];

    const drive = new AppDriveHost({ attach: () => ({ send: cdpOver(rows) }) });
    // Starts on Rename itself: "re" keeps the focus there, and Return presses it.
    const r = await drive.act({ kind: "type", ref: 2, text: "re", submit: true } as BrowserAction);

    expect(r.ok).toBe(true);
    expect(rename).toHaveBeenCalledOnce();
  });
});
