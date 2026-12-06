import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));

import { Main } from "../../App";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../browser/browser-client";
import { fakeBrowserBridges } from "../browser/browser-bridges.test-fakes";

/**
 * The owner, 12-05: the Documents tab in the side panel's strip opens a second row of tabs under the
 * strip, one per open file, the way a page's toolbar sits under its tab — not the files laid into the
 * strip beside the panel's other tabs, and not a page of everything.
 */

async function mount(others: boolean) {
  const store = createAppStore(fakeApi({
    items: { s1: [
      item("i-lead", "s1", { kind: "session", refId: "lead", title: "Pricing page" }),
      item("i-docs", "s1", { kind: "documents", title: "Documents", refId: "docs1" }),
      item("i-web", "s1", { kind: "browser", title: "Example", refId: "b1" }),
    ] },
    sessions: [session("lead", "s1", { title: "Pricing page" })],
    documentWorkspaces: { docs1: { id: "docs1", spaceId: "s1", environmentId: "env-s1", openPaths: ["plan.md", "notes.tex"], activePath: "plan.md", createdAt: 0, updatedAt: 0 } },
    documentFiles: { docs1: { "plan.md": "# Plan\n", "notes.tex": "x" } },
  }));
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  if (others) await store.getState().openInSidePane("lead", "i-web");
  await store.getState().openInSidePane("lead", "i-docs");
  render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  return store;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

describe("the Documents tab", () => {
  for (const others of [false, true]) {
    it(`opens its files as a second row under the strip${others ? ", beside a page's tab" : ", alone in the panel"}`, async () => {
      // THE MUTANT: the files portalled back into the bar's strip (#887's one row) — the strip then
      // holds the files and the panel's own tabs side by side, and there is no row under it.
      await mount(others);
      const docTab = await screen.findByRole("tab", { name: "Documents" });
      const strip = docTab.closest(".panel-bar")!;
      expect(docTab).toHaveAttribute("aria-selected", "true");
      const row = await screen.findByRole("tablist", { name: "Open documents" });
      await waitFor(() => expect(within(row).getAllByRole("tab").map((t) => t.textContent)).toEqual(expect.arrayContaining(["plan", "notes"])));
      expect(strip.contains(row)).toBe(false);
      expect(row.closest(".documents-pane")).not.toBeNull();
      // The strip names the panel's own items only.
      expect(within(strip as HTMLElement).queryByText("plan")).toBeNull();
      if (others) expect(within(strip as HTMLElement).getByRole("tab", { name: "Example" })).toBeInTheDocument();
      // A file is chosen from the row, and the row says which.
      fireEvent.click(within(row).getByTitle("notes.tex"));
      await waitFor(() => expect(within(row).getByTitle("notes.tex").closest(".documents-tab")).toHaveAttribute("data-active"));
    });
  }
});
