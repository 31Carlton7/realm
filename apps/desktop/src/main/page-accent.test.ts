import { describe, expect, it } from "vitest";
import { registerPageAccent } from "./page-accent";

const WINDOW = { id: "window" };
const PANEL = { id: "panel" };

function wired() {
  const agent: string[] = [];
  const appDrive: string[] = [];
  let handler: ((e: { sender: unknown }, ...a: unknown[]) => void) | undefined;
  registerPageAccent({
    on: (c, fn) => { if (c === "browser:set-accent") handler = fn; },
    fromWindow: (s) => s === WINDOW,
    hosts: [{ setAccent: (a) => agent.push(a) }, { setAccent: (a) => appDrive.push(a) }],
  });
  return { agent, appDrive, push: (sender: unknown, v: unknown) => handler!({ sender }, v) };
}

describe("the page accent main keeps", () => {
  it("takes a window's accent for both the page marks and Realm's own", () => {
    const { agent, appDrive, push } = wired();
    push(WINDOW, "#c4a7e7");
    expect(agent).toEqual(["#c4a7e7"]);
    expect(appDrive).toEqual(["#c4a7e7"]);
  });

  /* THE bug: the hidden quick-chat panel has not booted, so it pushes the default theme's blue, and
     it pushed last at every launch and every light/dark flip. */
  it("ignores a sender that is not a window with panes", () => {
    const { agent, appDrive, push } = wired();
    push(WINDOW, "#c4a7e7");
    push(PANEL, "#3d9aff");
    expect(agent).toEqual(["#c4a7e7"]);
    expect(appDrive).toEqual(["#c4a7e7"]);
  });

  it("ignores an empty, blank or non-string accent", () => {
    const { agent, appDrive, push } = wired();
    push(WINDOW, "");
    push(WINDOW, "  ");
    push(WINDOW, 42);
    expect(agent).toEqual([]);
    expect(appDrive).toEqual([]);
  });
});
