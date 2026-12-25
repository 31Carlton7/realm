import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import "../panes";
import { Main } from "../App";
import { PageOverlay } from "./PageOverlay";
import { PageNavProvider } from "./page-nav";
import { replayEntrance, startNow } from "./page-entrance";
import { Sidebar } from "./sidebar/Sidebar";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, session, teammate } from "../state/store.test-fakes";
import { rendererDir } from "../test-utils/read-styles";

/* The owner, 12-24: "I want a slight animation whenever any new page opens up instead just throwing
   it on the screen." A page's sections swap what is under one mounted `.page`, so the stylesheet's
   entrance never ran again for them: Files to Skills to Memory was a cut. */

const shownPage = () => document.querySelector<HTMLElement>(".page-overlay .page-wall-host > .page")!;
/** Opens a page and waits for it: Settings and Code review load their code on first open. */
async function openPage(open: () => void): Promise<HTMLElement> {
  act(open);
  await waitFor(() => expect(shownPage()).not.toBeNull());
  return shownPage();
}

/** Every inline `animation-name` the element (or anything under it) was given while `run` ran. */
function restartsDuring(root: Node, run: () => void): string[] {
  const seen = new MutationObserver(() => {});
  seen.observe(root, { attributes: true, attributeFilter: ["style"], attributeOldValue: true, subtree: true });
  run();
  return seen.takeRecords().map((r) => r.oldValue ?? "").filter((v) => v.includes("animation-name"));
}

async function mountPages() {
  const store = createAppStore(fakeApi());
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <PageNavProvider>
        <Sidebar collapsed={false} />
        <PageOverlay />
      </PageNavProvider>
    </StoreContext.Provider>,
  );
  return store;
}

afterEach(() => cleanup());

describe("a page's sections settle in", () => {
  it("replays the entrance on the page already there when a section is picked, without remounting it", async () => {
    // THE mutant: a page that stops reporting its section, or the overlay that stops replaying it.
    const store = await mountPages();
    const cases: [string, () => void, () => void][] = [
      ["settings", () => store.getState().openDestinationPage("settings-page"), () => store.getState().setSettingsPageTab("appearance")],
      ["library", () => store.getState().openDestinationPage("library-page"), () => store.getState().setLibraryTab("s1", "memory")],
      ["space", () => store.getState().openSpacePage("s1"), () => store.getState().setSpacePageTab("s1", "team")],
    ];
    for (const [name, open, pick] of cases) {
      const page = await openPage(open);
      const restarts = restartsDuring(page, () => act(pick));
      expect(shownPage(), `${name}: the page was remounted`).toBe(page);
      expect(restarts, name).toEqual([expect.stringContaining("animation-name: none")]);
      // Put back once restarted: the stylesheet's entrance is the one that plays.
      expect(page.style.animationName, name).toBe("");
    }
  });

  it("starts again on each of several quick picks rather than queueing them", async () => {
    const store = await mountPages();
    const page = await openPage(() => store.getState().openDestinationPage("settings-page"));
    const restarts = restartsDuring(page, () => {
      for (const tab of ["appearance", "keys", "general"] as const) act(() => store.getState().setSettingsPageTab(tab));
    });
    expect(restarts).toHaveLength(3);
    expect(page.style.animationName).toBe("");
  });

  it("leaves a page alone when nothing about its section changed", async () => {
    const store = await mountPages();
    const page = await openPage(() => store.getState().openDestinationPage("settings-page"));
    expect(restartsDuring(page, () => act(() => store.getState().setSettingsPageTab("general")))).toEqual([]);
  });
});

describe("a switch of session or teammate chat", () => {
  it("is a cut, with no entrance replayed anywhere", async () => {
    // design.md, Motion: a switch of session is seen a hundred times a day and gets no entrance.
    // THE mutant: the replay hooked into a pane the session or a teammate's chat is drawn in.
    const store = createAppStore(fakeApi({
      sessions: [
        session("mine", "s1", { title: "Alpha" }),
        session("other", "s1", { title: "Beta" }),
        session("home-cto", "s1", { title: "cto", teammateId: "cto", teammateHome: true }),
      ],
      teammates: [teammate("cto", "s1", { name: "cto", homeSessionId: "home-cto" })],
    }));
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><Main /><PageOverlay /></StoreContext.Provider>);
    await act(() => store.getState().openSession("mine"));
    const restarts: string[] = [];
    for (const go of [() => store.getState().openSession("other"), () => store.getState().openTeammate("cto"), () => store.getState().openSession("mine")]) {
      const seen = new MutationObserver(() => {});
      seen.observe(document.body, { attributes: true, attributeFilter: ["style"], attributeOldValue: true, subtree: true });
      await act(go);
      restarts.push(...seen.takeRecords().map((r) => r.oldValue ?? "").filter((v) => v.includes("animation-name")));
    }
    expect(document.querySelector(".panehost")).not.toBeNull();
    expect(restarts).toEqual([]);
  });

  it("keeps the page entrance off every surface but a page over the panes", () => {
    // The rule that plays it is scoped to the overlay's page, so no session, teammate chat or
    // browser slot (a native view, which follows layout and not a transform) can pick it up.
    const css = readFileSync(join(rendererDir(), "styles", "main.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const users = [...css.matchAll(/([^{}]+)\{[^{}]*\brl-page-in\b[^{}]*\}/g)].map((m) => m[1]!.trim())
      .filter((sel) => !sel.startsWith("@keyframes") && !/^(from|to)$/.test(sel));
    expect(users).toEqual([".page-overlay .page-wall-host > .page"]);
  });
});

describe("under Reduce motion", () => {
  const css = readFileSync(join(rendererDir(), "styles", "main.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("keeps a plain short fade for a page, with no travel", () => {
    const blocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?\})\s*\}/g)].map((m) => m[1]!);
    const rule = blocks.flatMap((b) => [...b.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
      .find((m) => m[1]!.trim() === ".page-overlay .page-wall-host > .page");
    expect(rule?.[2]).toMatch(/animation:\s*rl-fade-in var\(--dur-fast\) var\(--ease-fade\) !important/);
  });

  it("restarts that fade too: the clear outranks its !important", () => {
    // Reduce motion's fade is `!important`, so a clear without it would lose and nothing would replay.
    const el = document.createElement("div");
    const set = vi.spyOn(el.style, "setProperty");
    replayEntrance(el);
    expect(set).toHaveBeenCalledWith("animation-name", "none", "important");
    expect(el.style.animationName).toBe("");
  });
});

describe("an entrance's clock", () => {
  it("starts at the frame of the click, so a section slow to draw is never later than a cut", () => {
    // THE mutant: the start left to the first frame the section is drawn in, which on a long frame
    // showed the new section at opacity 0 and kept it there past when the cut would have shown it.
    const el = document.createElement("div");
    const running = { startTime: null as number | null };
    Object.assign(el, { getAnimations: () => [running] });
    Object.defineProperty(document, "timeline", { configurable: true, value: { currentTime: 1234 } });
    try {
      startNow(el);
      expect(running.startTime).toBe(1234);
      running.startTime = null;
      replayEntrance(el);
      expect(running.startTime).toBe(1234);
    } finally {
      Reflect.deleteProperty(document, "timeline");
    }
  });

  it("starts a page that replaces another at the frame of the click too", async () => {
    // THE mutant: the overlay leaving a newly mounted page's entrance to start when it is first drawn.
    const store = await mountPages();
    await openPage(() => store.getState().openDestinationPage("library-page"));
    const running = new WeakMap<Element, { startTime: number | null }>();
    const animationOf = (el: Element) => running.get(el) ?? running.set(el, { startTime: null }).get(el)!;
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value(this: Element) { return [animationOf(this)]; } });
    Object.defineProperty(document, "timeline", { configurable: true, value: { currentTime: 1234 } });
    try {
      act(() => store.getState().openDestinationPage("connections-page"));
      expect(shownPage()).toHaveClass("connections-page-pane");
      expect(animationOf(shownPage()).startTime).toBe(1234);
    } finally {
      Reflect.deleteProperty(Element.prototype, "getAnimations");
      Reflect.deleteProperty(document, "timeline");
    }
  });
});
