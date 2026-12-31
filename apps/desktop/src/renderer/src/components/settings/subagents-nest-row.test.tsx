import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SUBAGENTS_NEST_KEY } from "@realm/contracts";

const stored = new Map<string, unknown>();
const writes: { key: string; value: unknown }[] = [];
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: { key: string; value?: unknown }) => {
      if (method === "settings.get") return { value: stored.get(params.key) ?? null };
      if (method === "settings.set") { writes.push({ key: params.key, value: params.value }); return { ok: true }; }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { SubagentsNestRow } from "./SubagentsNestRow";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function mount(value?: unknown) {
  stored.clear();
  writes.length = 0;
  if (value !== undefined) stored.set(SUBAGENTS_NEST_KEY, value);
  render(<StoreContext.Provider value={createAppStore(fakeApi())}><SubagentsNestRow /></StoreContext.Provider>);
  return screen.getByRole("switch", { name: "Sub-agents can start their own" }) as HTMLInputElement;
}

describe("Settings ▸ General ▸ Sub-agents can start their own", () => {
  it("is on when nothing was ever chosen, and says the warning that comes instead of a limit", async () => {
    const on = mount();
    await waitFor(() => expect(on.checked).toBe(true));
    expect(screen.getByText("No depth limit. Realm warns when the Mac or the plan is strained")).toBeTruthy();
  });

  it("reads a stored off, and says the one-level rule it brings back", async () => {
    const off = mount(false);
    await waitFor(() => expect(off.checked).toBe(false));
    expect(screen.getByText("Only the session you are in starts sub-agents")).toBeTruthy();
  });

  it("writes the setting the server reads when it is switched", async () => {
    const sw = mount();
    await waitFor(() => expect(sw.checked).toBe(true));
    fireEvent.click(sw);
    await waitFor(() => expect(writes).toEqual([{ key: SUBAGENTS_NEST_KEY, value: false }]));
    expect(sw.checked).toBe(false);
  });
});
