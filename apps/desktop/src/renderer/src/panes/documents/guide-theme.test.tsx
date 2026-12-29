import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { guideTheme, useGuideTheme } from "./guide-theme";
import { guideEnvelope } from "./guide-state";

afterEach(() => { document.documentElement.removeAttribute("style"); document.documentElement.removeAttribute("data-mode"); });

describe("guideTheme", () => {
  it("reads the guide's variables off the tokens the window is in", () => {
    const root = document.documentElement;
    root.setAttribute("data-mode", "light");
    root.style.setProperty("--canvas", "#faf4ed");
    root.style.setProperty("--ink", "#575279");
    root.style.setProperty("--accent", "#907aa9");
    root.style.setProperty("--green", "#286983");
    root.style.setProperty("--red", "#b4637a");
    const t = guideTheme()!;
    expect(t.mode).toBe("light");
    expect(t.vars["--rg-bg"]).toBe("#faf4ed");
    expect(t.vars["--rg-fg"]).toBe("#575279");
    expect(t.vars["--rg-accent"]).toBe("#907aa9");
    expect(t.vars["--rg-good"]).toBe("#286983");
    expect(t.vars["--rg-bad"]).toBe("#b4637a");
  });

  it("leaves a token the window does not hold out, so the guide's own fallback is drawn", () => {
    document.documentElement.style.setProperty("--canvas", "#111");
    expect(guideTheme()!.vars["--rg-line"]).toBeUndefined();
  });

  it("has nothing to send from a window with none of them", () => {
    expect(guideTheme()).toBeNull();
  });

  it("changes with the theme", () => {
    document.documentElement.style.setProperty("--canvas", "#111");
    expect(guideTheme()!.vars["--rg-bg"]).toBe("#111");
    document.documentElement.style.setProperty("--canvas", "#eee");
    expect(guideTheme()!.vars["--rg-bg"]).toBe("#eee");
  });
});

describe("guideEnvelope with a theme", () => {
  it("carries the theme alone when the guide has no state yet", () => {
    expect(JSON.parse(guideEnvelope("d/g.html", null, null, { mode: "dark", vars: {} })).theme).toEqual({ mode: "dark", vars: {} });
  });
  it("carries it beside the state", () => {
    const e = JSON.parse(guideEnvelope("d/g.html", { v: 1, top: 4 }, null, { mode: "dark", vars: {} }));
    expect(e.state).toEqual({ v: 1, top: 4 });
    expect(e.theme.mode).toBe("dark");
  });
});

describe("useGuideTheme", () => {
  const frame = () => {
    const postMessage = vi.fn();
    const el = document.createElement("iframe");
    Object.defineProperty(el, "contentWindow", { value: { postMessage } });
    return { el, postMessage };
  };

  it("sends the theme at once and again each time the window's theme changes", async () => {
    document.documentElement.style.setProperty("--canvas", "#111");
    const { el, postMessage } = frame();
    renderHook(() => useGuideTheme({ current: el }, true));
    expect(postMessage).toHaveBeenLastCalledWith({ type: "realm-guide:theme", theme: { mode: "dark", vars: { "--rg-bg": "#111" } } }, "*");
    act(() => { document.documentElement.style.setProperty("--canvas", "#eee"); document.documentElement.setAttribute("data-mode", "light"); });
    await waitFor(() => expect(postMessage).toHaveBeenLastCalledWith({ type: "realm-guide:theme", theme: { mode: "light", vars: { "--rg-bg": "#eee" } } }, "*"));
  });

  it("sends nothing until the frame exists", () => {
    document.documentElement.style.setProperty("--canvas", "#111");
    const { el, postMessage } = frame();
    renderHook(() => useGuideTheme({ current: el }, false));
    expect(postMessage).not.toHaveBeenCalled();
  });
});
