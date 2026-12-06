import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createAppStore, StoreContext } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { FailoverPanel } from "./FailoverPanel";

afterEach(() => cleanup());

async function mount(failover?: { retry: boolean; chain: string[] }) {
  const api = fakeApi(failover ? { failover: failover as never } : {});
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><FailoverPanel /></StoreContext.Provider>);
  await waitFor(() => expect(store.getState().failover).not.toBeNull());
  return { api, store };
}

const chain = () => screen.getByRole("list", { name: "Hand over to, in order" });
const chip = (label: string) => within(chain()).getByRole("button", { name: new RegExp(`^\\d+\\. ${label}`) });
const add = (label: string) => {
  fireEvent.click(within(chain()).getByRole("button", { name: /^Add/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${label}`) }));
};
const pick = (label: string, row: string) => {
  fireEvent.click(chip(label));
  fireEvent.click(screen.getByRole("menuitem", { name: row }));
};

describe("the failover panel", () => {
  it("starts with retries on and nowhere to hand over, and says what that means", async () => {
    // The default, and the reason for it: a retry finishes the turn on the agent the user picked,
    // where a handoff changes who is doing their work and who is billed for it.
    await mount();
    expect(screen.getByRole("switch", { name: "Retry a stalled turn" })).toBeChecked();
    expect(screen.getByText(/the turn stops and says so/)).toBeInTheDocument();
    expect(within(chain()).queryAllByRole("listitem")).toHaveLength(1);
  });

  it("turns retries off on the switch", async () => {
    const { store } = await mount({ retry: true, chain: [] });
    fireEvent.click(screen.getByRole("switch", { name: "Retry a stalled turn" }));
    await waitFor(() => expect(store.getState().failover?.retry).toBe(false));
  });

  it("draws the chain as numbered chips in order, and says what a handoff carries", async () => {
    await mount({ retry: true, chain: ["codex", "acp:gemini"] });
    expect(within(chain()).getAllByRole("button", { name: /^\d+\. / }).map((b) => b.getAttribute("aria-label"))).toEqual(["1. Codex", "2. Gemini"]);
    // The one thing about a handoff a user could not otherwise learn.
    expect(screen.getByText(/carried across as text/)).toBeInTheDocument();
  });

  it("appends a newly-added engine at the END of the chain", async () => {
    // The chain is an ORDER. Inserting at the list's own position would silently make the agent the
    // user just added the FIRST one asked, which is a different policy to the one they expressed.
    const { store } = await mount({ retry: true, chain: ["acp:gemini"] });
    add("Codex");
    await waitFor(() => expect(store.getState().failover?.chain).toEqual(["acp:gemini", "codex"]));
  });

  it("offers only the engines not already in the chain", async () => {
    await mount({ retry: true, chain: ["codex"] });
    fireEvent.click(within(chain()).getByRole("button", { name: /^Add/ }));
    expect(screen.queryByRole("menuitem", { name: /^Codex/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /^Gemini/ })).toBeInTheDocument();
  });

  it("reorders without losing the rest of the chain", async () => {
    const { store } = await mount({ retry: true, chain: ["codex", "acp:gemini", "claude"] });
    pick("Gemini", "Ask earlier");
    await waitFor(() => expect(store.getState().failover?.chain).toEqual(["acp:gemini", "codex", "claude"]));
    pick("Gemini", "Ask later");
    await waitFor(() => expect(store.getState().failover?.chain).toEqual(["codex", "acp:gemini", "claude"]));
  });

  it("reorders by dragging a chip onto another", async () => {
    const { store } = await mount({ retry: true, chain: ["codex", "acp:gemini", "claude"] });
    const item = (label: string) => chip(label).closest("li")!;
    const dataTransfer = { effectAllowed: "", setData: () => {} };
    fireEvent.dragStart(item("Claude"), { dataTransfer });
    fireEvent.dragOver(item("Codex"), { dataTransfer });
    fireEvent.drop(item("Codex"), { dataTransfer });
    await waitFor(() => expect(store.getState().failover?.chain).toEqual(["claude", "codex", "acp:gemini"]));
  });

  it("cannot move the ends off the ends", async () => {
    await mount({ retry: true, chain: ["codex", "acp:gemini"] });
    fireEvent.click(chip("Codex"));
    expect(screen.getByRole("menuitem", { name: "Ask earlier" })).toBeDisabled();
  });

  it("cannot move the last one later", async () => {
    await mount({ retry: true, chain: ["codex", "acp:gemini"] });
    fireEvent.click(chip("Gemini"));
    expect(screen.getByRole("menuitem", { name: "Ask later" })).toBeDisabled();
  });

  it("removes one engine and keeps the others in order", async () => {
    const { store } = await mount({ retry: true, chain: ["codex", "acp:gemini", "claude"] });
    pick("Gemini", "Remove Gemini");
    await waitFor(() => expect(store.getState().failover?.chain).toEqual(["codex", "claude"]));
  });

  it("keeps whatever the server actually saved, not what was asked for", async () => {
    // Kinds this build has no adapter for are dropped rather than refused. Rendering the request
    // would show a chain that is not the one in force.
    const { store } = await mount({ retry: true, chain: [] });
    add("Qwen Code");
    await waitFor(() => expect(store.getState().failover?.chain).toEqual([]));
    expect(within(chain()).queryAllByRole("button", { name: /^\d+\. / })).toHaveLength(0);
  });
});
