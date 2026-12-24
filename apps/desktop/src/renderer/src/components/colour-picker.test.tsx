import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { ColourChoice } from "./ColourPicker";

/**
 * The colour picker's three promises about what it saves (#1213), held against the real component:
 * Escape puts back the colour it opened on, letting go of a drag saves once, and closing it any other
 * way (a click away) saves what it shows. `space-colour-picker-live.mjs` proves the same against the
 * running app; these keep a regression from passing the suite.
 */

const ORIGINAL = "#7c6cff";

/** The row as a settings page holds it: each save becomes the value, as the store's echo would. */
function Row({ commits }: { commits: string[] }) {
  const [value, setValue] = useState(ORIGINAL);
  return <ColourChoice value={value} onCommit={(hex) => { commits.push(hex); setValue(hex); }} />;
}

/* jsdom lays nothing out and has no pointer capture: the tracks are given a 100px box, and the
   capture a drag takes is reported held, so the gesture's own handlers run as in the browser. */
const proto = Element.prototype as Element & Record<string, unknown>;
const saved = { rect: proto.getBoundingClientRect, set: proto.setPointerCapture, has: proto.hasPointerCapture };
beforeEach(() => {
  proto.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  proto.setPointerCapture = () => {};
  proto.hasPointerCapture = () => true;
});
afterEach(() => {
  proto.getBoundingClientRect = saved.rect;
  proto.setPointerCapture = saved.set;
  proto.hasPointerCapture = saved.has;
});

/** jsdom has no PointerEvent; a MouseEvent of the pointer's type carries the coordinates and button. */
const pointer = (el: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

async function openPicker() {
  const commits: string[] = [];
  render(<Row commits={commits} />);
  fireEvent.click(screen.getByRole("button", { name: "Custom colour…" }));
  const dialog = await screen.findByRole("dialog", { name: "Choose a colour" });
  // The popover listens for a press outside and for Escape a tick after it opens.
  await new Promise((r) => setTimeout(r, 0));
  return {
    commits,
    dialog,
    field: screen.getByRole("slider", { name: "Saturation and brightness" }),
    hex: screen.getByRole("textbox", { name: "Hex colour" }) as HTMLInputElement,
  };
}

const closed = () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose a colour" })).toBeNull());

describe("the colour picker", () => {
  it("saves a drag once, when it is let go", async () => {
    const { commits, field, hex } = await openPicker();
    pointer(field, "pointerdown", 20, 80);
    for (const [x, y] of [[30, 70], [45, 55], [60, 40], [75, 25]] as const) pointer(field, "pointermove", x, y);
    // THE MUTANT: a save per frame of the drag, five writes to the server for one gesture.
    expect(commits).toEqual([]);
    pointer(field, "pointerup", 85, 15);
    expect(commits).toEqual([hex.value]);
    expect(hex.value).not.toBe(ORIGINAL);
    // Closing after it adds nothing: the colour it shows is the one already saved.
    fireEvent(document.body, new MouseEvent("pointerdown", { bubbles: true }));
    await closed();
    expect(commits).toHaveLength(1);
  });

  it("puts back the colour it opened on when Escape is pressed", async () => {
    const { commits, field, hex } = await openPicker();
    pointer(field, "pointerdown", 85, 15);
    pointer(field, "pointerup", 85, 15);
    const dragged = hex.value;
    expect(commits).toEqual([dragged]);
    fireEvent.keyDown(field, { key: "Escape" });
    await closed();
    // THE MUTANT: Escape keeping the dragged colour, so there is no way to back out of a try.
    expect(commits).toEqual([dragged, ORIGINAL]);
    expect(screen.getByRole("radio", { name: `Colour ${ORIGINAL}` })).toHaveAttribute("aria-checked", "true");
  });

  it("saves what it shows when clicked away from, a typed hex not yet entered or a run of keys still waiting", async () => {
    const typed = await openPicker();
    fireEvent.change(typed.hex, { target: { value: "#12ab34" } });
    expect(typed.commits).toEqual([]);
    fireEvent(document.body, new MouseEvent("pointerdown", { bubbles: true }));
    await closed();
    // THE MUTANT: a click away dropping what the picker shows, as if it were a cancel.
    expect(typed.commits).toEqual(["#12ab34"]);
  });

  it("saves a run of arrow keys still waiting to settle when clicked away from", async () => {
    const { commits, field, hex } = await openPicker();
    fireEvent.keyDown(field, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(field, { key: "ArrowLeft", shiftKey: true });
    const shown = hex.value;
    expect(shown).not.toBe(ORIGINAL);
    fireEvent(document.body, new MouseEvent("pointerdown", { bubbles: true }));
    await closed();
    expect(commits).toEqual([shown]);
  });

  it("repeats none of the row's presets", async () => {
    const { dialog } = await openPicker();
    expect(dialog.querySelectorAll(".sf-sw")).toHaveLength(0);
    expect(screen.getAllByRole("radio")).toHaveLength(10);
  });
});
