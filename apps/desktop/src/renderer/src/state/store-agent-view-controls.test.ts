import { describe, expect, it } from "vitest";
import { AGENT_VIEWS_SEND_KEY } from "@realm/contracts";
import { createAppStore } from "./store";
import { fakeApi, item, session } from "./store.test-fakes";

/* A control in a view the agent wrote fills the prompter or sends (agent views, slice 3). */

function setup(settings: Record<string, unknown> = {}) {
  const api = fakeApi({
    items: { s1: [item("i1", "s1", { kind: "session", title: "A", refId: "se1" })] },
    sessions: [session("se1", "s1", { agentKind: "claude" })],
    settings,
  });
  return { api, store: createAppStore(api) };
}

describe("a fill from a view", () => {
  it("puts the text in an empty prompter, and asks the prompter to take focus", () => {
    const { store } = setup();
    store.getState().fillFromView("se1", "Book the 9am train");
    expect(store.getState().drafts.se1).toBe("Book the 9am train");
    // THE MUTANT: no bump, and the prompter never takes focus after a fill.
    expect(store.getState().viewFills.se1).toBe(1);
  });

  it("keeps the draft and puts the text on a new line after it, once", () => {
    const { store } = setup();
    store.getState().setDraft("se1", "Also check the return\n\n");
    // THE MUTANT: setDraft(text), and the person's draft is thrown away.
    store.getState().fillFromView("se1", "Book the 9am train");
    expect(store.getState().drafts.se1).toBe("Also check the return\nBook the 9am train");
    store.getState().fillFromView("se1", "and a seat");
    expect(store.getState().drafts.se1).toBe("Also check the return\nBook the 9am train\nand a seat");
    expect(store.getState().viewFills.se1).toBe(2);
  });
});

describe("Views can send messages", () => {
  it("is unknown until the setting is read, so a send fills until then", async () => {
    const { store } = setup({ [AGENT_VIEWS_SEND_KEY]: false });
    // THE MUTANT: start at true, and a send right after launch goes out with the setting off.
    expect(store.getState().agentViewsSend).toBeNull();
    await store.getState().boot();
    await expect.poll(() => store.getState().agentViewsSend).toBe(false);
  });

  it("is on when never set", async () => {
    const { store } = setup();
    await store.getState().boot();
    await expect.poll(() => store.getState().agentViewsSend).toBe(true);
  });
});
