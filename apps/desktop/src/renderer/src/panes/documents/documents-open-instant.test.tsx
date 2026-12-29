import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { Item } from "@realm/contracts";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));

import { DocumentsPane } from "./DocumentsPane";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";

const DOCS_ID = "docs1";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

/**
 * A file opened from a session's file list joins the END of the persisted strip and becomes active
 * (`documents.openPath`). The pane then mounts on it. Tabs opened earlier that are slow to read — a
 * large file, one in another checkout — must not keep the clicked file waiting behind them, and the
 * pane must not show the Library home meanwhile (#1058).
 */
function mountOn(clicked: string, files: Record<string, string>, reads?: (path: string) => Promise<{ text: string; hash: string }> | null) {
  const earlier = ["old-1.md", "old-2.md"];
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: "env-s1", openPaths: [...earlier, clicked], activePath: clicked, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { "old-1.md": "# one", "old-2.md": "# two", ...files } },
  });
  const read = api.readDocument;
  api.readDocument = (id, path) => reads?.(path) ?? (earlier.includes(path) ? new Promise(() => {}) : read(id, path));
  render(<StoreContext.Provider value={createAppStore(api)}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return api;
}

/** The home's own crumb: an open file's head has one too. */
const homeShown = () => document.querySelector(".docs-home .lib-crumb");

describe("opening a session's file in the documents pane", () => {
  it("shows a .md in the space at once, not after the other tabs are read", async () => {
    mountOn("notes/report.md", { "notes/report.md": "# Report" });
    expect(await screen.findByRole("tab", { name: /^report\b/, selected: true })).toBeTruthy();
    expect(homeShown()).toBeNull();
  });

  it("shows an absolute path outside the space at once", async () => {
    const outside = "/Users/someone/other-checkout/PLAN.md";
    mountOn(outside, { [outside]: "# Plan" });
    expect(await screen.findByRole("tab", { name: /^PLAN\b/, selected: true })).toBeTruthy();
    expect(homeShown()).toBeNull();
  });

  it("does not show the home while the clicked file is still being read", async () => {
    let finish: (() => void) | undefined;
    mountOn("notes/report.md", {}, (path) =>
      path === "notes/report.md" ? new Promise((resolve) => { finish = () => resolve({ text: "# Report", hash: "h" }); }) : null);
    await waitFor(() => expect(finish).toBeDefined());
    expect(homeShown()).toBeNull();
    finish!();
    expect(await screen.findByRole("tab", { name: /^report\b/, selected: true })).toBeTruthy();
  });

  it("keeps the strip in its saved order whichever tab is read first", async () => {
    let finishFirst!: () => void;
    mountOn("notes/report.md", { "notes/report.md": "# Report" }, (path) => {
      if (path === "old-1.md") return new Promise((resolve) => { finishFirst = () => resolve({ text: "# one", hash: "1" }); });
      if (path === "old-2.md") return Promise.resolve({ text: "# two", hash: "2" });
      return null;
    });
    await screen.findByRole("tab", { name: /^old-2\b/ });
    finishFirst();
    await screen.findByRole("tab", { name: /^old-1\b/ });
    const names = screen.getAllByRole("tab").map((t) => t.textContent ?? "").filter((n) => /old-1|old-2|report/.test(n));
    expect(names.map((n) => n.match(/old-1|old-2|report/)![0])).toEqual(["old-1", "old-2", "report"]);
  });

  it("shows the home when the clicked file cannot be read", async () => {
    mountOn("notes/gone.md", {}, (path) => (path === "notes/gone.md" ? Promise.reject(new Error("ENOENT")) : null));
    await waitFor(() => expect(homeShown()).not.toBeNull());
  });
});
