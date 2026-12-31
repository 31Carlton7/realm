import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { platformCapabilities } from "@realm/contracts";
import type { ThemeSelection } from "@realm/ui";
import { hasWindowMaterial, suppressTransitions, useApplyTheme, type ThemePref } from "./useTheme";

afterEach(() => { cleanup(); vi.useRealTimers(); document.documentElement.removeAttribute("data-theme-switching"); document.documentElement.removeAttribute("style"); });

/** §6's do-NOT-animate list includes theme/mode switching. Rewriting the palette changes every
 *  colour at once; the surfaces carrying a 100ms hover transition would tween to the new theme
 *  while everything else snapped, so the swap is fenced by a no-transition mark on :root. */
describe("theme switching is not animated (§6)", () => {
  const marked = () => document.documentElement.hasAttribute("data-theme-switching");

  it("marks the root immediately and clears it once the new palette has painted", () => {
    vi.useFakeTimers();
    suppressTransitions(document.documentElement, 60);
    expect(marked()).toBe(true);
    act(() => { vi.advanceTimersByTime(59); });
    expect(marked()).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(marked()).toBe(false);
  });

  it("the disposer clears the mark and cancels the pending timer — no stale mark can outlive it", () => {
    vi.useFakeTimers();
    const done = suppressTransitions(document.documentElement, 60);
    done();
    expect(marked()).toBe(false);
    act(() => { vi.advanceTimersByTime(200); });
    expect(marked()).toBe(false); // the timer did not fire against a later, still-live suppression
  });

  it("applying a theme fences the write, and switching mode fences it again", () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ pref }) => useApplyTheme({ color: "#7c6cff", pref }), { initialProps: { pref: "dark" as ThemePref } });
    expect(marked()).toBe(true); // set by the same layout effect that writes the palette
    act(() => { vi.advanceTimersByTime(100); });
    expect(marked()).toBe(false);
    rerender({ pref: "light" });
    expect(marked()).toBe(true);
  });

  it("leaves no mark behind when the app unmounts mid-swap", () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useApplyTheme({ color: "#7c6cff", pref: "dark" }));
    expect(marked()).toBe(true);
    unmount();
    expect(marked()).toBe(false);
  });
});

/** The palette is a second axis over light/dark, with a slot per face. The interesting cases are the
 *  ones where the two axes could disagree: which slot a face reads, and a slot naming a palette that
 *  has no such face. */
describe("theme and mode compose", () => {
  const root = () => document.documentElement;
  const sel = (light: string, dark: string) => ({ light, dark }) as ThemeSelection;

  it("each face wears its OWN slot, and the mode is the preference and nothing else", () => {
    // THE one-slot mutant: read a single palette for both faces (`themes.dark` whatever the mode).
    // Everything below still paints, and the light window silently wears the dark palette.
    const { result, rerender } = renderHook(
      ({ pref }) => useApplyTheme({ color: "#7c6cff", pref, themes: sel("solarized", "one") }),
      { initialProps: { pref: "light" as ThemePref } },
    );
    expect(result.current).toBe("light");
    expect(root().dataset.theme).toBe("solarized");
    rerender({ pref: "dark" });
    expect(result.current).toBe("dark");
    expect(root().dataset.theme).toBe("one");
  });

  it("a palette can no longer move the mode — a slot it has no face for falls back instead", () => {
    // THE pinning mutant: keep the old rule that a one-faced palette resolves the mode to its own
    // face. With a slot per face that is a control changing the OTHER axis behind the user's back:
    // asking for light and being handed a dark window because of something stored in a slot the
    // light window does not read.
    const { result } = renderHook(() => useApplyTheme({ color: "#7c6cff", pref: "light", themes: sel("monokai", "monokai") }));
    expect(result.current).toBe("light");
    expect(root().dataset.mode).toBe("light");
    expect(root().dataset.theme).toBe("realm");
    expect(root().style.getPropertyValue("--page")).toBe("");
  });

  it("a custom palette paints inline and the default palette scrubs it off again", () => {
    const { rerender } = renderHook(
      ({ theme }) => useApplyTheme({ color: "#7c6cff", pref: "dark", themes: sel("realm", theme) }),
      { initialProps: { theme: "one" } },
    );
    expect(root().style.getPropertyValue("--page")).toMatch(/^oklch\(/);
    rerender({ theme: "realm" });
    expect(root().style.getPropertyValue("--page")).toBe("");
    expect(root().dataset.theme).toBe("realm");
  });

  it("switching palette is fenced by the no-transition mark, exactly like switching mode", () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(
      ({ theme }) => useApplyTheme({ color: "#7c6cff", pref: "dark", themes: sel("realm", theme) }),
      { initialProps: { theme: "realm" } },
    );
    act(() => { vi.advanceTimersByTime(100); });
    expect(root().hasAttribute("data-theme-switching")).toBe(false);
    // Repainting 34 custom properties at once is the same smear §6 fenced mode switching for; a
    // theme change that skipped the fence would tween the hovered row and snap everything else.
    rerender({ theme: "one" });
    expect(root().hasAttribute("data-theme-switching")).toBe(true);
  });
});

describe("the contrast preference reaches :root", () => {
  it("repaints the ink ramp when it changes, and touches nothing else", () => {
    // THE decorative-slider mutant: render the control, persist the number, never pass it to
    // applyTheme. It moves, it survives a restart, and the window never changes — the failure a
    // settings control is most likely to ship with and least likely to be noticed in.
    // THE missing-dependency mutant: leave `contrast` out of the layout effect's deps. Same symptom,
    // until something unrelated forces a re-apply.
    const root = document.documentElement;
    const { rerender } = renderHook(
      ({ contrast }) => useApplyTheme({ color: "#7c6cff", pref: "dark", themes: { light: "one", dark: "one" }, contrast }),
      { initialProps: { contrast: 60 } },
    );
    const at60 = { ink2: root.style.getPropertyValue("--ink-2"), page: root.style.getPropertyValue("--page"), accent: root.style.getPropertyValue("--accent") };
    expect(at60.ink2).toMatch(/^oklch\(/);
    rerender({ contrast: 10 });
    expect(root.style.getPropertyValue("--ink-2")).not.toBe(at60.ink2);
    // ...and the ground and the hues are untouched, or it is not a contrast control.
    expect(root.style.getPropertyValue("--page")).toBe(at60.page);
    expect(root.style.getPropertyValue("--accent")).toBe(at60.accent);
  });
});

describe("the adjustable ground reaches :root", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("carries the user's value, and a change to it repaints without a mode or theme change", () => {
    const { rerender } = renderHook(
      ({ alpha }) => useApplyTheme({ color: "#7c6cff", pref: "dark", groundAlpha: alpha }),
      { initialProps: { alpha: 82 } },
    );
    expect(document.documentElement.style.getPropertyValue("--ground-alpha")).toBe("82%");
    // THE missing-dependency mutant: leave groundAlpha out of the layout effect's deps. The slider
    // moves, the store updates, and the window does not change until something else forces a
    // re-apply — which for most users is never.
    rerender({ alpha: 60 });
    expect(document.documentElement.style.getPropertyValue("--ground-alpha")).toBe("60%");
  });

  it("is solid where the window has no material, whatever is saved, and the saved values on a Mac", () => {
    const applied = () => ["--ground-alpha", "--pane-alpha"].map((v) => document.documentElement.style.getPropertyValue(v));
    const saved = { color: "#7c6cff", pref: "light" as ThemePref, groundAlpha: 55, paneAlpha: 0 };
    for (const [platform, alphas] of [["linux", ["100%", "100%"]], ["win32", ["100%", "100%"]], ["darwin", ["55%", "0%"]]] as const) {
      vi.stubGlobal("realm", { platform, capabilities: platformCapabilities(platform) });
      const { unmount } = renderHook(() => useApplyTheme(saved));
      expect(applied(), platform).toEqual(alphas);
      unmount();
    }
  });

  it("an unknown platform is not macOS — a bridgeless renderer must not guess a material it may not have", () => {
    expect(hasWindowMaterial()).toBe(false);
    vi.stubGlobal("realm", { platform: "linux" });
    expect(hasWindowMaterial()).toBe(false);
    vi.stubGlobal("realm", { platform: "darwin" });
    expect(hasWindowMaterial()).toBe(true);
  });
});

/* The window's native material, menus and panels are drawn in the APP's appearance, which stays the
   Mac's unless main is told otherwise — Light on a Dark Mac came out grey (main/appearance.ts). */
describe("the native appearance follows the preference", () => {
  afterEach(() => { delete (window as { realm?: unknown }).realm; });

  it("tells main the PREFERENCE on mount and on every change — System stays System", () => {
    const setAppearance = vi.fn();
    Object.assign(window, { realm: { setAppearance } });
    const { rerender } = renderHook(({ pref }) => useApplyTheme({ color: "#7c6cff", pref }), { initialProps: { pref: "light" as ThemePref } });
    expect(setAppearance).toHaveBeenLastCalledWith("light");
    rerender({ pref: "system" });
    // Not the resolved mode: pinning "dark" here would stop following the Mac when it changes.
    expect(setAppearance).toHaveBeenLastCalledWith("system");
    rerender({ pref: "dark" });
    expect(setAppearance).toHaveBeenLastCalledWith("dark");
    expect(setAppearance).toHaveBeenCalledTimes(3);
  });

  it("is a no-op without the bridge (tests, a browser)", () => {
    expect(() => renderHook(() => useApplyTheme({ color: "#7c6cff", pref: "light" }))).not.toThrow();
  });
});
