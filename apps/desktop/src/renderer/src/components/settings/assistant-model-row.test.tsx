import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/** The row reads and writes two settings over the socket. */
const stored = new Map<string, unknown>();
const writes: { key: string; value: unknown }[] = [];
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: { key: string; value?: unknown }) => {
      if (method === "settings.get") return { value: stored.get(params.key) ?? null };
      if (method === "settings.set") { writes.push({ key: params.key, value: params.value }); stored.set(params.key, params.value); return {}; }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { AssistantModelRow } from "./AssistantModelRow";
import { StoreContext, createAppStore, type AgentProbe } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

afterEach(() => { cleanup(); stored.clear(); writes.length = 0; });

const claude: AgentProbe = { kind: "claude", available: true, version: "2.1.300", loggedIn: true, reason: null,
  models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }, { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }] };
const codex: AgentProbe = { kind: "codex", available: true, version: "1.0.0", loggedIn: true, reason: null,
  models: [{ id: "gpt-5-codex", label: "GPT-5 Codex" }] };

async function mount(home: Record<string, unknown> = {}) {
  for (const [key, value] of Object.entries(home)) stored.set(key, value);
  const store = createAppStore(fakeApi({ agentProbe: [claude, codex] }));
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><AssistantModelRow /></StoreContext.Provider>);
}

const chip = () => screen.getByRole("button", { name: "Model" });
const open = async () => {
  fireEvent.click(chip());
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Model picker" })).toBeInTheDocument());
};

describe("the Assistant model row", () => {
  it("shows the Quick chat model while nothing is stored, with no way back to offer", async () => {
    await mount();
    await waitFor(() => expect(chip().textContent).toContain("Haiku 5.5"));
    expect(screen.getByText("Follows the Quick chat model")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use the Quick chat model" })).toBeNull();
  });

  it("stores the pick under assistantModel as a Claude model", async () => {
    await mount();
    await open();
    fireEvent.click(screen.getByRole("option", { name: /Opus 5\.5/ }));
    await waitFor(() => expect(writes).toEqual([{ key: "assistantModel", value: { agentKind: "claude", model: "claude-opus-5-5" } }]));
    await waitFor(() => expect(chip().textContent).toContain("Opus 5.5"));
    expect(screen.getByRole("button", { name: "Use the Quick chat model" })).toBeInTheDocument();
  });

  it("offers no model from another agent, since answers run on Claude only", async () => {
    await mount();
    await open();
    expect(screen.queryByRole("option", { name: /GPT-5 Codex/ })).toBeNull();
  });

  it("goes back to following the Quick chat model", async () => {
    await mount({ assistantModel: { agentKind: "claude", model: "claude-sonnet-5-5" } });
    await waitFor(() => expect(chip().textContent).toContain("Sonnet 5.5"));
    fireEvent.click(screen.getByRole("button", { name: "Use the Quick chat model" }));
    await waitFor(() => expect(writes).toEqual([{ key: "assistantModel", value: "" }]));
    await waitFor(() => expect(chip().textContent).toContain("Haiku 5.5"));
  });

  it("promises nothing about being undetectable", async () => {
    await mount();
    await waitFor(() => expect(chip().textContent).toContain("Haiku 5.5"));
    expect(document.body.textContent).not.toMatch(/undetectable|invisible/i);
  });
});
