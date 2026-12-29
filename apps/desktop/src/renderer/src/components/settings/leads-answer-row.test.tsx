import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SETTING_LEADS_ANSWER_SUB_AGENTS } from "@realm/contracts";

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

import { LeadsAnswerRow } from "./LeadsAnswerRow";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function mount(value?: unknown) {
  stored.clear();
  writes.length = 0;
  if (value !== undefined) stored.set(SETTING_LEADS_ANSWER_SUB_AGENTS, value);
  render(<StoreContext.Provider value={createAppStore(fakeApi())}><LeadsAnswerRow /></StoreContext.Provider>);
  return screen.getByRole("switch", { name: "Let leads answer their sub-agents" }) as HTMLInputElement;
}

describe("Let leads answer their sub-agents", () => {
  it("is off when the person never set it", async () => {
    const toggle = mount();
    await waitFor(() => expect(toggle.checked).toBe(false));
    expect(screen.getByText("Every question and approval comes to you")).toBeTruthy();
  });

  it("reads back on from a stored true, and turning it off writes false", async () => {
    const toggle = mount(true);
    await waitFor(() => expect(toggle.checked).toBe(true));
    fireEvent.click(toggle);
    await waitFor(() => expect(writes).toEqual([{ key: SETTING_LEADS_ANSWER_SUB_AGENTS, value: false }]));
    expect(toggle.checked).toBe(false);
  });

  it("turning it on writes true", async () => {
    const toggle = mount();
    await waitFor(() => expect(toggle.checked).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(writes).toEqual([{ key: SETTING_LEADS_ANSWER_SUB_AGENTS, value: true }]));
    expect(toggle.checked).toBe(true);
  });
});
