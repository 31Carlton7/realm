import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { BACKGROUND_SETTING, ItemKindSchema, openInSidePane, type Layout } from "@realm/contracts";
import { PaneHost } from "./PaneHost";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { readStyles } from "../test-utils/read-styles";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";

/* The owner, 12-22: the machine tab in the side panel was see-through over a wallpaper, beside a
   Documents pane and a session that stand on the canvas. A session lays its wall opaque on the canvas,
   so every tab of the side panel takes the canvas there, and with no wall paints nothing, which is the
   panes' sheet the session shows. Driven by the item kinds, so a kind added tomorrow is held to it.
   The owner, 12-24: beside the panes the panel floats, a sheet of its own on the canvas, solid with or
   without a wallpaper, in the frame's colour round it. Its tabs still paint nothing of their own then. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const GROUNDS = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) => {
  const values = [...m[2]!.matchAll(/(?:^|;)\s*background(?:-color)?:\s*([^;]+)/g)].map((v) => v[1]!.trim());
  return values.length ? [{ selectors: m[1]!.split(",").map((s) => s.trim()).filter(Boolean), values }] : [];
});

/** The grounds the stylesheet paints on `el` itself (a selector jsdom cannot parse is not about it).
 *  A two-layer ground (the floating panel's: the canvas inside its line, the rim's ground under the
 *  line) counts as its padding-box layer, which is what the tab sits on. */
function groundsOn(el: Element): string[] {
  const matches = (s: string) => { try { return el.matches(s); } catch { return false; } };
  return GROUNDS.filter((r) => r.selectors.some(matches)).flatMap((r) => r.values).filter((v) => !/^(none|transparent)$/.test(v))
    .map((v) => /^linear-gradient\((var\(--[\w-]+\)) 0 0\) padding-box,/.exec(v)?.[1] ?? v);
}

/** Every ground painted from the tab's slot up to the floating panel's sheet, nearest first. */
function groundsUnderTab(): { el: string; values: string[] }[] {
  const panel = document.querySelector(".view-panel .panel-body");
  const slot = panel?.querySelector(".pane-slot:not([hidden])");
  if (!panel || !slot) throw new Error("the side panel shows no tab");
  const out: { el: string; values: string[] }[] = [];
  for (let el: Element | null = slot; el && el !== panel.parentElement; el = el.parentElement) {
    const values = groundsOn(el);
    if (values.length) out.push({ el: el.className, values });
  }
  return out;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

async function mountTab(kind: string, background: string) {
  const lead = item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" });
  const tab = item(`i-${kind}`, "s1", { kind: kind as never, refId: `r-${kind}`, title: kind });
  const api = fakeApi({ items: { s1: [lead, tab] }, sessions: [session("lead", "s1")], settings: { [BACKGROUND_SETTING]: background } });
  const store = createAppStore(api);
  await store.getState().boot();
  const layout: Layout = openInSidePane({ type: "leaf", id: "L1", itemId: "i-lead" }, "i-lead", tab.id)!;
  render(
    <StoreContext.Provider value={store}>
      <PaneHost layout={layout} items={store.getState().items} focusedLeafId="L1" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
    </StoreContext.Provider>,
  );
}

/** Every kind but a page, which opens over the panes rather than as a tab (the store's `isPageItemKind`). */
const KINDS = ItemKindSchema.options.filter((k) => !k.endsWith("-page"));

describe("every tab of the side panel stands on the session's ground (12-22)", () => {
  it("floating beside the panes, the panel's sheet is the canvas, wallpaper or none (12-24)", async () => {
    // THE MUTANTS: the sheet left see-through, so the frame's colour in the gap shows through it; the
    // canvas only over a wallpaper.
    for (const background of ["off", "sky-and-cliffs"]) {
      await mountTab("documents", background);
      expect([...new Set(groundsOn(document.querySelector(".view-panel .panel-body")!))], background).toEqual(["var(--canvas)"]);
      cleanup();
    }
  });

  for (const kind of KINDS) {
    it(`a ${kind} tab takes the canvas over a wallpaper, as the session beside it does`, async () => {
      // THE MUTANTS: the panel's canvas rule deleted, or scoped to one kind's pane; the attribute
      // dropped from the panel; a see-through ground laid over the canvas on the way to the tab.
      await mountTab(kind, "sky-and-cliffs");
      const grounds = groundsUnderTab();
      expect(grounds.length, `${kind}: nothing under the tab, so the desktop shows through it`).toBeGreaterThan(0);
      for (const g of grounds) expect([...new Set(g.values)], `${kind}: ${g.el}`).toEqual(["var(--canvas)"]);
    });

    it(`a ${kind} tab paints nothing of its own with no wallpaper, so it shows the panel's own sheet`, async () => {
      // THE MUTANT: a ground on the tab whatever the background, over the sheet's.
      await mountTab(kind, "off");
      expect(groundsUnderTab()).toEqual([{ el: "panel-body", values: ["var(--canvas)"] }]);
    });
  }
});
