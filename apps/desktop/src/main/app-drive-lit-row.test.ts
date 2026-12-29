// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { APP_DRIVE_GLOBAL, type BrowserAction } from "@realm/contracts";
import { AppDriveHost, picksLitRow } from "./app-drive";

/**
 * A list that keeps focus in its field (the prompter's slash list) names its lit row with
 * `aria-activedescendant`, and Return picks that row with focus never leaving the box. The checks on
 * the ref and on the focused element both see only the box, so the drive follows the box's lit row
 * for the keys that pick it. Run against a real DOM: the check is JavaScript main sends into the window.
 */
afterEach(() => { document.body.innerHTML = ""; });

/** Realm's window over CDP, as far as an act on a key needs it: the DOM is jsdom's, and what reaches
 *  the window as a key press is recorded. */
function windowOver() {
  const objects = new Map<string, unknown>();
  const keys: string[] = [];
  const send = async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
    const expression = String(params?.expression ?? "");
    if (method === "Runtime.evaluate" && expression.includes(APP_DRIVE_GLOBAL)) return { result: { value: true } };
    if (method === "Runtime.evaluate" && expression.includes("activeElement")) return { result: { value: (0, eval)(expression) } };
    if (method === "DOM.resolveNode") {
      const el = document.querySelector(`[data-ref="${String(params?.backendNodeId)}"]`);
      if (!el) return {};
      objects.set(`ref-${String(params?.backendNodeId)}`, el);
      return { object: { objectId: `ref-${String(params?.backendNodeId)}` } };
    }
    if (method === "Runtime.callFunctionOn") {
      const fn = (0, eval)(`(${String(params?.functionDeclaration)})`) as (this: unknown) => unknown;
      return { result: { value: fn.call(objects.get(String(params?.objectId))) } };
    }
    if (method === "DOM.describeNode") return { node: { nodeName: "TEXTAREA", attributes: [] } };
    if (method === "Input.dispatchKeyEvent" && params?.type !== "keyUp") keys.push(String(params?.key));
    return {};
  };
  return { drive: new AppDriveHost({ attach: () => ({ send }) }), keys };
}

/** The prompter's box with "/share" typed and its row lit, the row marked as SlashPicker marks it. */
function prompter(mark: string | null) {
  document.body.innerHTML = `
    <textarea data-ref="7" aria-activedescendant="slash-share"></textarea>
    <ul role="listbox"><li id="slash-share" role="option"${mark ? ` data-no-agent="${mark}"` : ""}>/share</li></ul>`;
  document.querySelector("textarea")!.focus();
}

const key = (k: string, ref?: number): BrowserAction => ({ kind: "key", key: k, ...(ref ? { ref } : {}) });

describe("AppDriveHost and a field's lit row", () => {
  it("refuses Return on a marked row the box has lit, named or focused", async () => {
    // THE MUTANT: follow neither ref nor focus to the lit row, so typing "/share" and Return runs it.
    prompter("session share");
    const { drive, keys } = windowOver();
    for (const action of [key("Enter"), key("Enter", 7), key("Tab"), key("ArrowRight")]) {
      const r = await drive.act(action);
      expect(r).toMatchObject({ ok: false, refused: "realm_protected" });
      expect(r.ok === false && r.error).toContain("session share");
    }
    expect(keys).toEqual([]);
  });

  it("lets letters through, so an agent can type past a marked row to another command", async () => {
    prompter("session share");
    const { drive, keys } = windowOver();
    expect(await drive.act(key("x"))).toMatchObject({ ok: true });
    expect(keys).toEqual(["x"]);
  });

  it("presses Return when the lit row is not marked", async () => {
    prompter(null);
    const { drive, keys } = windowOver();
    expect(await drive.act(key("Enter"))).toMatchObject({ ok: true });
    expect(keys).toEqual(["Enter"]);
  });

  it("refuses the Return a type act ends in when the box has lit a marked row", async () => {
    // THE MUTANT: ask only of the focus per key, so "/share" typed with submit presses Return on the row.
    prompter("session share");
    const { drive, keys } = windowOver();
    for (const action of [
      { kind: "type", ref: 7, text: "/share", method: "keys", submit: true },
      { kind: "type", ref: 7, text: "/share\n", method: "keys", submit: false },
    ] satisfies BrowserAction[]) {
      keys.length = 0;
      const r = await drive.act(action);
      expect(r).toMatchObject({ ok: false, refused: "realm_protected" });
      expect(r.ok === false && r.error).toContain("session share");
      expect(keys).toEqual(["/", "s", "h", "a", "r", "e"]);
    }
  });

  it("refuses the keypad's Enter on a marked row", async () => {
    prompter("session share");
    const { drive } = windowOver();
    expect(picksLitRow("NumpadEnter")).toBe(true);
    expect(await drive.act(key("NumpadEnter"))).toMatchObject({ ok: false, refused: "realm_protected" });
  });

  it("reads the key a chord ends in", () => {
    expect(picksLitRow("Shift+Enter")).toBe(true);
    expect(picksLitRow("Meta+a")).toBe(false);
    expect(picksLitRow("+")).toBe(false);
  });
});
