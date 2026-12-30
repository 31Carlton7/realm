import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DesignCompare } from "@realm/contracts";
import { setBrowserBridgesForTests } from "../browser-client";
import { fakeBrowserBridges } from "../browser-bridges.test-fakes";
import type { LinkedFrame } from "./design-frames";
import { useDesignCompare } from "./use-design-compare";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const frame: LinkedFrame = { id: "node:12:408", link: null, name: "Hero / Desktop", file: "Fieldnote", nodeId: "12:408", image: null, thumbnail: PNG, context: null, width: 1440 };

function bridges() {
  const drawn: (DesignCompare | null)[] = [];
  let leave: ((left: boolean) => void) | null = null;
  setBrowserBridgesForTests(fakeBrowserBridges({ host: {
    setDesignCompare: async (_id, compare) => { drawn.push(compare); },
    waitDesignCompare: () => new Promise((resolve) => { leave = resolve; }),
  } }));
  return { drawn, leave: (left: boolean) => act(async () => { leave?.(left); await Promise.resolve(); }) };
}

afterEach(() => { cleanup(); setBrowserBridgesForTests(null); });

describe("Compare", () => {
  it("lays the frame over the page with its picture once, then redraws without it", async () => {
    const { drawn } = bridges();
    const { result } = renderHook(() => useDesignCompare("b1", { on: true, frame, selector: "#hero" }));
    expect(drawn).toEqual([]);
    act(() => result.current.setMode("overlay"));
    expect(drawn.at(-1)).toMatchObject({ mode: "overlay", image: PNG, selector: "#hero", width: 1440, opacity: 0.5, label: "Hero / Desktop" });
    act(() => result.current.setOpacity(0.8));
    expect(drawn.at(-1)).toMatchObject({ mode: "overlay", opacity: 0.8 });
    expect(drawn.at(-1)).not.toHaveProperty("image");
    act(() => result.current.setMode("swipe"));
    expect(drawn.at(-1)).toMatchObject({ mode: "swipe", at: 0.5 });
  });

  it("goes back to Off when Escape takes it off the page", async () => {
    const { drawn, leave } = bridges();
    const { result } = renderHook(() => useDesignCompare("b1", { on: true, frame, selector: null }));
    act(() => result.current.setMode("swipe"));
    await leave(true);
    expect(result.current.mode).toBe("off");
    // The page took it down itself, so nothing more is sent; choosing it again sends the picture again.
    expect(drawn.filter((d) => d === null)).toEqual([]);
    act(() => result.current.setMode("overlay"));
    expect(drawn.at(-1)).toMatchObject({ mode: "overlay", image: PNG });
  });

  it("goes back to Off when the page goes", async () => {
    const { leave } = bridges();
    const { result } = renderHook(() => useDesignCompare("b1", { on: true, frame, selector: null }));
    act(() => result.current.setMode("overlay"));
    await leave(false);
    expect(result.current.mode).toBe("off");
  });

  it("is taken off the page by Off, by design mode ending and by a frame with no picture", () => {
    const { drawn } = bridges();
    const { result, rerender } = renderHook((p: { on: boolean; frame: LinkedFrame | null }) => useDesignCompare("b1", { ...p, selector: null }), { initialProps: { on: true, frame } });
    act(() => result.current.setMode("overlay"));
    act(() => result.current.setMode("off"));
    expect(drawn.at(-1)).toBeNull();

    act(() => result.current.setMode("overlay"));
    rerender({ on: false, frame });
    expect(drawn.at(-1)).toBeNull();
    expect(result.current.mode).toBe("off");
    rerender({ on: true, frame });
    expect(result.current.mode).toBe("off");

    act(() => result.current.setMode("swipe"));
    rerender({ on: true, frame: { ...frame, thumbnail: null } });
    expect(drawn.at(-1)).toBeNull();
    expect(result.current).toMatchObject({ mode: "off", comparable: false });
  });

  it("Side by side draws nothing in the page", () => {
    const { drawn } = bridges();
    const { result } = renderHook(() => useDesignCompare("b1", { on: true, frame, selector: null }));
    act(() => result.current.setMode("side"));
    expect(result.current.mode).toBe("side");
    expect(drawn).toEqual([]);
  });
});
