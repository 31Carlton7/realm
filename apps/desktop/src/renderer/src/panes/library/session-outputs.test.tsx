import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SessionOutputs } from "./SessionOutputs";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";

describe("a session's outputs as a Library tab", () => {
  it("opens the Files section on that session's filter, titled by the session, with no other filters", async () => {
    // THE MUTANTS: the tab browsing Recents (the sentinel's page), or offering the profile's filters.
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    const tab = item("out-se1", "s1", { kind: "outputs", title: "Outputs", refId: "01J00000000000000000000SE1" });
    store.setState({ allSessions: { ...store.getState().allSessions, "01J00000000000000000000SE1": session("01J00000000000000000000SE1", "s1", { title: "Quarterly report" }) } });
    render(<StoreContext.Provider value={store}><SessionOutputs item={tab} visible /></StoreContext.Provider>);
    expect(await screen.findByRole("heading", { name: "Quarterly report", level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("browseLibrary:") && c.includes(":session:01J00000000000000000000SE1:"))).toBe(true));
    expect(screen.queryByRole("navigation", { name: "Library filters" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add files/ })).toBeNull();
  });
});
