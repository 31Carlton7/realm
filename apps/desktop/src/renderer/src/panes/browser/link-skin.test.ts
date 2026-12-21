import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdLinkSkin, transitionMs, type LinkSkin } from "./link-skin";

describe("transitionMs", () => {
  it("reads the longest transition named, its delay included", () => {
    expect(transitionMs("opacity 120ms ease")).toBe(120);
    expect(transitionMs("opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1)")).toBe(200);
    expect(transitionMs("opacity 120ms ease, visibility 0s linear 150ms")).toBe(150);
    expect(transitionMs("")).toBe(0);
  });
});

describe("holdLinkSkin", () => {
  const style = document.createElement("style");
  beforeEach(() => {
    style.textContent = `
      .browser-link-bubble { background-color: rgb(28, 29, 31); color: rgb(200, 200, 200); --link-bubble-inset: 6px; --link-bubble-in: opacity 200ms ease; --link-bubble-out: opacity 120ms ease; }
      [data-mode="light"] .browser-link-bubble { background-color: rgb(255, 255, 255); }`;
    document.head.appendChild(style);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  });
  afterEach(() => { style.remove(); delete document.documentElement.dataset.mode; vi.unstubAllGlobals(); });

  it("sends the rule as the theme resolves it, again when the theme moves, and only when it changed", async () => {
    const sent: LinkSkin[] = [];
    const release = holdLinkSkin((s) => sent.push(s));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.style["background-color"]).toBe("rgb(28, 29, 31)");
    expect(sent[0]).toMatchObject({ inset: 6, fadeIn: "opacity 200ms ease", fadeOut: "opacity 120ms ease", fadeOutMs: 120 });
    document.documentElement.dataset.mode = "light";
    await new Promise((r) => setTimeout(r, 5));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.style["background-color"]).toBe("rgb(255, 255, 255)");
    document.documentElement.setAttribute("data-window-inactive", "");
    await new Promise((r) => setTimeout(r, 5));
    expect(sent).toHaveLength(2);
    document.documentElement.removeAttribute("data-window-inactive");
    release();
  });

  it("keeps one probe for every pane holding it, and takes it away with the last", () => {
    const sent: LinkSkin[] = [];
    const a = holdLinkSkin((s) => sent.push(s));
    const b = holdLinkSkin((s) => sent.push(s));
    expect(document.querySelectorAll(".browser-link-bubble")).toHaveLength(1);
    a(); a();
    expect(document.querySelectorAll(".browser-link-bubble")).toHaveLength(1);
    b();
    expect(document.querySelectorAll(".browser-link-bubble")).toHaveLength(0);
  });

  it("does nothing in a build with no way to send it", () => {
    holdLinkSkin(undefined)();
    expect(document.querySelectorAll(".browser-link-bubble")).toHaveLength(0);
  });
});
