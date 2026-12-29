import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { BACKGROUND_SETTING, DEFAULT_BACKGROUND, ItemKindSchema, SESSION_VIEW_OVERRIDES_KEY, openInSidePane, type BackgroundImage, type Layout, type SessionView } from "@realm/contracts";
import { PaneHost } from "./PaneHost";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { readStyles } from "../test-utils/read-styles";
import { setBrowserBridgesForTests } from "../panes/browser/browser-client";
import { fakeBrowserBridges } from "../panes/browser/browser-bridges.test-fakes";
import { TerminalHub, setTerminalHubForTests, type TerminalLike } from "../panes/terminal-hub";

/* The owner, 12-22 (3.0.11): a machine opened as a pane of the split, beside a session over a
   wallpaper, showed the desktop through it, as its tab in the side panel had before #1297. Every pane
   of the split that is not a session takes the canvas the session's wall is laid on, and with no wall
   paints nothing. Driven by the item kinds, so a kind added tomorrow is held to it. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const GROUNDS = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) => {
  const values = [...m[2]!.matchAll(/(?:^|;)\s*background(?:-color)?:\s*([^;]+)/g)].map((v) => v[1]!.trim());
  return values.length ? [{ selectors: m[1]!.split(",").map((s) => s.trim()).filter(Boolean), values }] : [];
});

/** The grounds the stylesheet paints on `el` itself (a selector jsdom cannot parse is not about it). */
function groundsOn(el: Element): string[] {
  const matches = (s: string) => { try { return el.matches(s); } catch { return false; } };
  return GROUNDS.filter((r) => r.selectors.some(matches)).flatMap((r) => r.values).filter((v) => !/^(none|transparent)$/.test(v));
}

/** Every ground painted from the slot showing `itemId` up to its pane, nearest first. */
function groundsUnder(itemId: string, where: ".view-main" | ".view-panel"): string[][] {
  const pane = [...document.querySelectorAll(`${where} .panel`)].find((p) => p.querySelector(".pane-slot:not([hidden])") && (p as HTMLElement).dataset.item === itemId);
  const slot = pane?.querySelector(".pane-slot:not([hidden])");
  if (!pane || !slot) throw new Error(`${itemId} is not on screen in ${where}`);
  const out: string[][] = [];
  for (let el: Element | null = slot; el && el !== pane.parentElement; el = el.parentElement) {
    const values = groundsOn(el);
    if (values.length) out.push(values);
  }
  return out;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); document.documentElement.removeAttribute("data-background-off"); });

/** A session in the split and, beside it, `kind` as a pane of the split or a tab of the side panel. */
async function mount(kind: string, background: string, place: "main" | "panel" = "main") {
  const lead = item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" });
  const other = item(`i-${kind}`, "s1", { kind: kind as never, refId: `r-${kind}`, title: kind });
  const api = fakeApi({ items: { s1: [lead, other] }, sessions: [session("lead", "s1")], settings: { [BACKGROUND_SETTING]: background } });
  const store = createAppStore(api);
  await store.getState().boot();
  const layout: Layout = place === "main"
    ? { type: "split", id: "S", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: lead.id }, { type: "leaf", id: "L2", itemId: other.id }] }
    : openInSidePane({ type: "leaf", id: "L1", itemId: lead.id }, lead.id, other.id)!;
  const tree = () => (
    <StoreContext.Provider value={store}>
      <PaneHost layout={layout} items={store.getState().items} focusedLeafId="L1" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
    </StoreContext.Provider>
  );
  render(tree());
  return { store, id: other.id, leadId: lead.id };
}

/** Every kind but a page, which opens over the panes rather than as a pane (the store's `isPageItemKind`). */
const KINDS = ItemKindSchema.options.filter((k) => !k.endsWith("-page"));

describe("the wall waits for the person's own pictures (12-22)", () => {
  // First in the file, so the pictures have not been read yet: a choice among them (Shuffle) has no
  // wall until they arrive, and the pane takes the canvas the moment they do.
  // THE MUTANT: `mine` dropped from the memo's dependencies.
  it("a machine pane takes the canvas once Shuffle's pictures are read, while it is mounted", async () => {
    let answer: (v: BackgroundImage[]) => void = () => {};
    vi.stubGlobal("realm", { ...(window as { realm?: object }).realm, backgrounds: { list: () => new Promise<BackgroundImage[]>((r) => { answer = r; }) } });
    const { id } = await mount("machine", "shuffle");
    expect(groundsUnder(id, ".view-main")).toEqual([]);
    await act(async () => { answer([]); await Promise.resolve(); });
    expect(groundsUnder(id, ".view-main")).toEqual([["var(--canvas)"]]);
  });
});

describe("every pane of the split stands on the session's ground (12-22)", () => {
  for (const kind of KINDS.filter((k) => k !== "session")) {
    it(`a ${kind} pane beside the session takes the canvas over a wallpaper`, async () => {
      // THE MUTANTS: the main panes' canvas rule deleted or its selector narrowed; the attribute
      // dropped from the leaf, or kept off this kind.
      const { id } = await mount(kind, "sky-and-cliffs");
      const grounds = groundsUnder(id, ".view-main");
      expect(grounds.length, `${kind}: nothing under the pane, so the desktop shows through it`).toBeGreaterThan(0);
      for (const g of grounds) expect(g, kind).toEqual(["var(--canvas)"]);
    });

    it(`a ${kind} pane paints nothing with no wallpaper, so it shows the panes' sheet the session shows`, async () => {
      const { id } = await mount(kind, "off");
      expect(groundsUnder(id, ".view-main")).toEqual([]);
    });
  }

  it("the session pane is left to lay its own wall: nothing is painted under it", async () => {
    // THE MUTANT: the attribute on every leaf of the split, the session's included.
    const { leadId } = await mount("machine", "sky-and-cliffs");
    expect(groundsUnder(leadId, ".view-main")).toEqual([]);
  });
});

describe("the ground follows the wallpaper while a pane is open (12-22)", () => {
  // THE MUTANT: `pref` dropped from the memo's dependencies, so the ground is the one the pane mounted with.
  it("a machine pane takes the canvas when the wallpaper comes on, and gives it up when it goes", async () => {
    const { store, id } = await mount("machine", "off");
    expect(groundsUnder(id, ".view-main")).toEqual([]);
    await act(async () => { await store.getState().setBackground("sky-and-cliffs"); });
    expect(groundsUnder(id, ".view-main")).toEqual([["var(--canvas)"]]);
    await act(async () => { await store.getState().setBackground("off"); });
    expect(groundsUnder(id, ".view-main")).toEqual([]);
  });

  it("the side panel knows the wallpaper came on and went, though its floating sheet is the canvas either way (12-24)", async () => {
    const { store } = await mount("machine", "off", "panel");
    const over = () => document.querySelector(".view-panel")!.hasAttribute("data-over-wall");
    expect(over()).toBe(false);
    await act(async () => { await store.getState().setBackground("sky-and-cliffs"); });
    expect(over()).toBe(true);
    await act(async () => { await store.getState().setBackground("off"); });
    expect(over()).toBe(false);
  });
});

describe("the divider beside the session stands on the canvas over a wallpaper (12-22)", () => {
  /** The grounds the stylesheet paints on the divider between the session and the pane beside it. */
  const divider = () => {
    const h = document.querySelector(".view-main .resize-handle");
    if (!h) throw new Error("no divider in the split");
    return groundsOn(h);
  };

  // THE MUTANTS: the divider's canvas rule deleted, or the attribute dropped from the handle. Without
  // the canvas the 1px line is laid on nothing, and at pane 0 the desktop shows through the seam.
  it("over a wallpaper the line is laid on the canvas the panes stand on", async () => {
    await mount("machine", "sky-and-cliffs");
    expect(divider()).toContain("linear-gradient(var(--line), var(--line)), var(--canvas)");
  });

  it("with no wallpaper it is the line alone, on the panes' sheet", async () => {
    await mount("machine", "off");
    expect(divider().some((g) => g.includes("--canvas"))).toBe(false);
  });
});

describe("an empty pane of the split stands on the canvas over a background", () => {
  /** A session and, beside it, a pane with nothing open in it, on the background `pref`. App sets the
   *  root's attribute from the same setting, so it is set here by hand. */
  async function mountEmpty(pref: string, onNewSessionHere?: (leafId: string) => void) {
    document.documentElement.toggleAttribute("data-background-off", pref === "off");
    const lead = item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" });
    const api = fakeApi({ items: { s1: [lead] }, sessions: [session("lead", "s1")], settings: { [BACKGROUND_SETTING]: pref } });
    const store = createAppStore(api);
    await store.getState().boot();
    const layout: Layout = { type: "split", id: "S", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: lead.id }, { type: "leaf", id: "L2", itemId: null }] };
    render(
      <StoreContext.Provider value={store}>
        <PaneHost layout={layout} items={store.getState().items} focusedLeafId="L1" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} onNewSessionHere={onNewSessionHere} />
      </StoreContext.Provider>,
    );
  }

  /** Every ground painted from the empty pane's message up to its pane, nearest first. */
  function groundsUnderEmpty(): string[][] {
    const pane = document.querySelector(".view-main .panel[data-empty]");
    const message = pane?.querySelector(".empty-state");
    if (!pane || !message) throw new Error("no empty pane in the split");
    const out: string[][] = [];
    for (let el: Element | null = message; el && el !== pane.parentElement; el = el.parentElement) {
      const values = groundsOn(el);
      if (values.length) out.push(values);
    }
    return out;
  }

  // THE MUTANTS: the empty pane's canvas rule deleted, so on the default wave it shows the bare window
  // (black under light ink on Linux); or the rule kept on with the background Off.
  for (const [what, onNew] of [["with its New session button", () => {}], ["without it", undefined]] as const) {
    it(`an empty pane ${what} takes the canvas on the default background`, async () => {
      await mountEmpty(DEFAULT_BACKGROUND, onNew);
      expect(groundsUnderEmpty()).toEqual([["var(--canvas)"]]);
    });
  }

  it("an empty pane takes the canvas on a wallpaper", async () => {
    await mountEmpty("sky-and-cliffs", () => {});
    expect(groundsUnderEmpty()).toEqual([["var(--canvas)"]]);
  });

  it("an empty pane paints nothing with the background Off, where the panes' sheet is the canvas", async () => {
    await mountEmpty("off", () => {});
    expect(groundsUnderEmpty()).toEqual([]);
  });
});

describe("a session in Native terminal stands on the canvas the other panes do (12-26)", () => {
  /** A session in `view` beside a machine pane on the background `pref`. Native terminal draws a real
   *  terminal, so the hub is a fake one, as in session-tui.test.tsx. */
  async function mountView(view: SessionView, pref: string) {
    const term: TerminalLike = {
      cols: 80, rows: 24, open: () => {}, write: () => {}, dispose: () => {}, focus: () => {},
      onData: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }),
    };
    setTerminalHubForTests(new TerminalHub(
      { on: () => () => {}, call: async (method) => (method === "terminals.read" ? { runId: "r1", seq: 0, live: "", truncated: false, running: true, history: null } : { ok: true }) },
      () => ({ term, fit: { fit() {} } }),
    ));
    const lead = item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" });
    const other = item("i-machine", "s1", { kind: "machine", refId: "r-machine", title: "machine" });
    const api = fakeApi({ items: { s1: [lead, other] }, sessions: [session("lead", "s1")], settings: { [BACKGROUND_SETTING]: pref, [SESSION_VIEW_OVERRIDES_KEY]: { lead: view } } });
    const store = createAppStore(api);
    await store.getState().boot();
    const layout: Layout = { type: "split", id: "S", dir: "row", sizes: [50, 50], children: [{ type: "leaf", id: "L1", itemId: lead.id }, { type: "leaf", id: "L2", itemId: other.id }] };
    await act(async () => {
      render(
        <StoreContext.Provider value={store}>
          <PaneHost layout={layout} items={store.getState().items} focusedLeafId="L1" onFocus={() => {}} onClose={() => {}} onSplit={() => {}} />
        </StoreContext.Provider>,
      );
    });
    return { store, leadId: lead.id };
  }
  afterEach(() => setTerminalHubForTests(null));

  // THE MUTANTS: the attribute kept off every session, so the agent's TUI, which draws no wall, showed
  // the window's material with the line's ground standing inside the line as a second one; or given to a
  // session in Chat view too, over the wall it lays itself.
  it("takes the canvas over a wallpaper, and gives it up when the session goes back to Chat view", async () => {
    const { store, leadId } = await mountView("native", "sky-and-cliffs");
    expect(groundsUnder(leadId, ".view-main")).toEqual([["var(--canvas)"]]);
    await act(async () => { await store.getState().setSessionView("lead", "chat"); });
    expect(groundsUnder(leadId, ".view-main")).toEqual([]);
    await act(async () => { await store.getState().setSessionView("lead", "native"); });
    expect(groundsUnder(leadId, ".view-main")).toEqual([["var(--canvas)"]]);
  });

  // THE MUTANT: the peek clause reverted, so a peeked session in Native terminal, which shows the
  // transcript and lays its own wall, still took the canvas under it.
  it("a peeked session in Native terminal lays its wall, and takes the canvas again when not peeked", async () => {
    const { store, leadId } = await mountView("native", "sky-and-cliffs");
    const lead = store.getState().items.find((i) => i.id === leadId)!;
    expect(groundsUnder(leadId, ".view-main")).toEqual([["var(--canvas)"]]);
    await act(async () => { store.setState({ peek: { item: lead, owner: "i-machine" } }); });
    expect(groundsUnder(leadId, ".view-main")).toEqual([]);
    await act(async () => { store.setState({ peek: null }); });
    expect(groundsUnder(leadId, ".view-main")).toEqual([["var(--canvas)"]]);
  });

  it("a session in Chat view or Terminal view lays its own wall: nothing is painted under it", async () => {
    for (const view of ["chat", "terminal"] as const) {
      const { leadId } = await mountView(view, "sky-and-cliffs");
      expect(groundsUnder(leadId, ".view-main"), view).toEqual([]);
      cleanup();
    }
  });

  it("paints nothing with no wallpaper, where the panes' sheet is the canvas already", async () => {
    const { leadId } = await mountView("native", "off");
    expect(groundsUnder(leadId, ".view-main")).toEqual([]);
  });
});
