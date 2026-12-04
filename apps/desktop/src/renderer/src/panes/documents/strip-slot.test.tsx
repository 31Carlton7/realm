import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Item } from "@realm/contracts";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));

import { DocumentsPane } from "./DocumentsPane";
import { setStripSlot } from "./strip-slot";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";

const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: "docs1" });
const store = () => createAppStore(fakeApi({
  documentWorkspaces: { docs1: { id: "docs1", spaceId: "s1", environmentId: "env-s1", openPaths: ["a.tex", "b.tex"], activePath: "a.tex", createdAt: 0, updatedAt: 0 } },
  documentFiles: { docs1: { "a.tex": "x", "b.tex": "y" } },
}));

afterEach(() => { cleanup(); setStripSlot("i1", null); });

describe("the open files in the pane bar's strip", () => {
  it("draw in the bar's slot when the bar offers one, and still switch and close there", async () => {
    /* THE MUTANT: render the strip inline whatever the slot says — it stays under the bar, and the
       window shows two rows of tabs again. */
    const slot = document.body.appendChild(document.createElement("div"));
    act(() => setStripSlot("i1", slot));
    render(<StoreContext.Provider value={store()}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
    await waitFor(() => expect(slot.querySelector(".documents-tabs")).not.toBeNull());
    expect(document.querySelectorAll(".documents-tabs")).toHaveLength(1);
    expect(document.querySelector(".documents-pane .documents-tabs")).toBeNull();

    fireEvent.click(screen.getByTitle("b.tex"));
    await screen.findByLabelText("Edit b.tex");
    fireEvent.click(screen.getByLabelText("Close b.tex"));
    await waitFor(() => expect(screen.queryByLabelText("Close b.tex")).toBeNull());
    slot.remove();
  });

  it("stay at the top of the pane with no bar around it", async () => {
    render(<StoreContext.Provider value={store()}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
    await waitFor(() => expect(document.querySelector(".documents-pane .documents-tabs")).not.toBeNull());
  });
});
