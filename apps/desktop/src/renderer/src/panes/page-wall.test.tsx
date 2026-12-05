import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { BACKGROUND_SETTING } from "@realm/contracts";
import { PageWall, PAGE_KINDS } from "./PageWall";
import { PAGE_LOOK } from "./session/wall-gl";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi } from "../state/store.test-fakes";

beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
});
afterEach(() => {
  cleanup();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

const open = async (look: string) => {
  const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: look } }));
  await store.getState().boot();
  const item = { id: "i1", kind: "library-page" } as never;
  const view = render(<StoreContext.Provider value={store}><PageWall item={item} shown><div className="page" /></PageWall></StoreContext.Provider>);
  await act(async () => {});
  return view.container;
};

describe("a full page's wallpaper", () => {
  it("is one canvas before the page, in the host's own stacking context", async () => {
    const host = (await open("sky-and-cliffs")).querySelector(".page-wall-host")!;
    expect([...host.children].map((c) => c.tagName + "." + c.className.split(" ")[0])).toEqual(["CANVAS.hero-backdrop", "DIV.page"]);
  });
  it("is nothing when the background is Off, and the page is still there", async () => {
    const host = (await open("off")).querySelector(".page-wall-host")!;
    expect(host.querySelector("canvas")).toBeNull();
    expect(host.querySelector(".page")).not.toBeNull();
  });
  it("covers the pages named in the plan, and not a session", () => {
    for (const k of ["library-page", "documents", "connections-page", "schedules-page", "code-review-page", "settings-page", "profile-page"]) expect(PAGE_KINDS.has(k as never)).toBe(true);
    expect(PAGE_KINDS.has("session")).toBe(false);
  });
  it("is shell.js's paintPageWall: lift 0.2 dark, 0.12 light, fade 0.1 to 1.25", () => {
    expect(PAGE_LOOK.dark).toEqual({ lift: 0.2, contrast: 1.8, fade: [0.1, 1.25], cell: 1 });
    expect(PAGE_LOOK.light).toEqual({ lift: 0.12, contrast: 1.8, fade: [0.1, 1.25], cell: 1 });
  });
});
