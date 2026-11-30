import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { unloadRefusal } from "./unload-guard";
import { holdOpenBuffers, keepTyping, forgetAllKeptTyping } from "./panes/documents/kept-typing";
import { opened, edited } from "./panes/documents/buffers";
import { forgetHeld, useReviewDraft } from "./panes/code-review/held";
import { EMPTY_DRAFT } from "./panes/code-review/code-review-model";
import { MemoryDoc } from "./components/settings/MemoryDoc";
import "./panes";
import { PageOverlay } from "./components/PageOverlay";
import { Sheet } from "./components/Sheet";
import { StoreContext, createAppStore } from "./state/store";
import { fakeApi } from "./state/store.test-fakes";

/**
 * A window main unloads gives up its renderer, and with it everything held only there. What must die:
 * any one of these left out, so a window with an unsent prompt, a file the reader has not settled or a
 * review half written goes for having been left alone, and the work with it.
 */
const nothing = { drafts: {}, pendingAttachments: {}, commitMessages: {}, draftTabs: {}, draftElements: {}, draftLinks: {}, draftSessionRefs: {}, draftRefs: {} };

describe("a window holding work kept nowhere else", () => {
  afterEach(() => { forgetAllKeptTyping(); forgetHeld(); document.body.innerHTML = ""; });

  it("unloads when it holds nothing", () => {
    expect(unloadRefusal(nothing, document)).toBeNull();
    // Empty or blank drafts, and lists with nothing in them, are nothing.
    expect(unloadRefusal({ ...nothing, drafts: { s1: "", s2: "  \n" }, pendingAttachments: { s1: [] }, commitMessages: { "/w": "" }, draftTabs: { s1: [] } }, document)).toBeNull();
  });

  it("refuses with a prompt typed and not sent", () => {
    expect(unloadRefusal({ ...nothing, drafts: { s1: "draft the release notes" } }, document)).toBe("unsaved");
  });

  it("refuses with an attachment picked and not sent", () => {
    expect(unloadRefusal({ ...nothing, pendingAttachments: { s1: [{ name: "shot.png" }] } }, document)).toBe("unsaved");
  });

  it("refuses with a card, chip or reference beside an empty box", () => {
    // THE MUTANT: only the text counted, so a tab or a session picked for the next prompt goes.
    for (const key of ["draftTabs", "draftElements", "draftLinks", "draftSessionRefs", "draftRefs"] as const) {
      expect(unloadRefusal({ ...nothing, drafts: { s1: "" }, [key]: { s1: [{ id: "x" }] } }, document)).toBe("unsaved");
    }
  });

  it("refuses with a commit message written and not committed", () => {
    expect(unloadRefusal({ ...nothing, commitMessages: { "/work/realm": "Fix the idle sweep" } }, document)).toBe("unsaved");
  });

  it("refuses with a code review being written", () => {
    const { result } = renderHook(() => useReviewDraft("pr:1"));
    expect(unloadRefusal(nothing, document)).toBeNull();
    act(() => result.current[1]({ ...EMPTY_DRAFT, body: "The sweep needs a test" }));
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
  });

  it("refuses with typing in an open document, in conflict, or deleted under the reader", () => {
    const clean = opened("a.md", "hello", "h1");
    const off = holdOpenBuffers("docs-1", () => [clean]);
    expect(unloadRefusal(nothing, document)).toBeNull();
    off();
    const typed = edited(clean, "hello there");
    const offTyped = holdOpenBuffers("docs-1", () => [typed]);
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    offTyped();
    const offConflict = holdOpenBuffers("docs-1", () => [{ ...clean, conflict: { theirs: "theirs", theirHash: "h2" } }]);
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    offConflict();
    const offMissing = holdOpenBuffers("docs-1", () => [{ ...clean, missing: true }]);
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    offMissing();
    expect(unloadRefusal(nothing, document)).toBeNull();
  });

  it("refuses with typing kept from a documents pane no longer on screen", () => {
    keepTyping("docs-2", edited(opened("b.md", "x", "h"), "xy"));
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
  });

  it("refuses with a memory document typed into and not yet saved", async () => {
    // THE MUTANT: Settings' memory editor left out, so its edit dies with the renderer before its
    // pause in typing writes it.
    let saved!: () => void;
    const onSave = () => new Promise<void>((resolve) => { saved = resolve; });
    const { unmount } = render(createElement(MemoryDoc, { label: "Space memory", doc: "kept", placeholder: "", onSave }));
    expect(unloadRefusal(nothing, document)).toBeNull();
    fireEvent.change(screen.getByLabelText("Space memory"), { target: { value: "kept, and more" } });
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    fireEvent.blur(screen.getByLabelText("Space memory"));
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    await act(async () => { saved(); });
    expect(unloadRefusal(nothing, document)).toBeNull();
    unmount();
  });

  it("refuses while a sheet or a dialog is open", () => {
    document.body.innerHTML = `<div role="dialog" aria-modal="true">Delete space?</div>`;
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    document.body.innerHTML = `<div role="alertdialog">Discard?</div>`;
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    document.body.innerHTML = `<dialog open>Settings</dialog>`;
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
    document.body.innerHTML = `<dialog>closed</dialog>`;
    expect(unloadRefusal(nothing, document)).toBeNull();
  });
});

describe("a window left on a page or beside a dock", () => {
  afterEach(() => { cleanup(); document.body.innerHTML = ""; });

  async function mountPages() {
    const store = createAppStore(fakeApi());
    await store.getState().boot();
    render(createElement(StoreContext.Provider, { value: store }, createElement(PageOverlay)));
    return store;
  }

  it("unloads on a space's Overview", async () => {
    // THE MUTANT: any role="dialog" counted, so every window left on its Overview stayed loaded.
    const store = await mountPages();
    act(() => store.getState().openSpacePage("s1"));
    expect(screen.getByRole("dialog", { name: "Versed" })).toBeInTheDocument();
    expect(unloadRefusal(nothing, document)).toBeNull();
  });

  it("unloads on Settings", async () => {
    const store = await mountPages();
    act(() => store.getState().openDestinationPage("settings-page"));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(unloadRefusal(nothing, document)).toBeNull();
  });

  it("unloads with a dock pinned beside the session", () => {
    document.body.innerHTML = `
      <div class="terminal-dock pane-dock" role="dialog" aria-label="Terminal for Chat" data-pinned="true"></div>
      <div class="session-summary pane-dock" role="dialog" aria-label="Session summary" data-pinned="true"></div>
      <div class="session-files pane-dock" role="dialog" aria-label="Files for Chat" data-pinned="true"></div>`;
    expect(unloadRefusal(nothing, document)).toBeNull();
  });

  it("stays with a confirm sheet open over the page", async () => {
    // THE MUTANT: the sheet's aria-modal dropped from the check along with the page's role.
    const store = await mountPages();
    act(() => store.getState().openSpacePage("s1"));
    render(createElement(StoreContext.Provider, { value: store },
      createElement(Sheet, { title: "Delete Versed?", onClose: () => {}, children: "Its sessions go with it." })));
    expect(screen.getByRole("dialog", { name: "Delete Versed?" })).toBeInTheDocument();
    expect(unloadRefusal(nothing, document)).toBe("unsaved");
  });

  it("stays with a prompt typed, on a page", async () => {
    const store = await mountPages();
    act(() => store.getState().openSpacePage("s1"));
    expect(unloadRefusal({ ...nothing, drafts: { s1: "draft the release notes" } }, document)).toBe("unsaved");
  });
});
