import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
function mountOn(clicked: string, files: Record<string, string>) {
  const earlier = ["old-1.md", "old-2.md"];
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: "env-s1", openPaths: [...earlier, clicked], activePath: clicked, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { "old-1.md": "# one", "old-2.md": "# two", ...files } },
  });
  const read = api.readDocument;
  api.readDocument = (id, path) => (earlier.includes(path) ? new Promise(() => {}) : read(id, path));
  render(<StoreContext.Provider value={createAppStore(api)}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return api;
}

describe("opening a session's file in the documents pane", () => {
  it("shows a .md in the space at once, not after the other tabs are read", async () => {
    mountOn("notes/report.md", { "notes/report.md": "# Report" });
    expect(await screen.findByRole("tab", { name: /^report\b/, selected: true })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Files", selected: true })).toBeNull();
  });

  it("shows an absolute path outside the space at once", async () => {
    const outside = "/Users/someone/other-checkout/PLAN.md";
    mountOn(outside, { [outside]: "# Plan" });
    expect(await screen.findByRole("tab", { name: /^PLAN\b/, selected: true })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Files", selected: true })).toBeNull();
  });
});
