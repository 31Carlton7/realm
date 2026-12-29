import { describe, expect, it, vi } from "vitest";
import { agentViewAction, type AgentViewActionDeps } from "./agent-view-controls";

const URL_ = "http://k1.agent-view.localhost:8788/v/abc";

function deps(over: Partial<AgentViewActionDeps> = {}) {
  const d = {
    url: URL_,
    spendGesture: vi.fn(async () => true),
    canTake: () => true,
    cardWaiting: () => false,
    sends: () => true,
    draft: () => "",
    fill: vi.fn(),
    send: vi.fn(async () => {}),
    ...over,
  };
  return d;
}

describe("a view's fill and send", () => {
  it("sends on a gesture, with the exact text", async () => {
    const d = deps();
    expect(await agentViewAction({ type: "realm-view:send", text: "Book the 9am" }, d)).toEqual({ done: "sent" });
    expect(d.spendGesture).toHaveBeenCalledWith(URL_);
    expect(d.send).toHaveBeenCalledWith("Book the 9am");
  });

  it("fills on a gesture", async () => {
    const d = deps();
    expect(await agentViewAction({ type: "realm-view:fill", text: "Plan day 2" }, d)).toEqual({ done: "filled" });
    expect(d.fill).toHaveBeenCalledWith("Plan day 2");
  });

  it("does nothing without a gesture, and says nothing", async () => {
    // THE MUTANT: skip the spend, and a view sends on load.
    const d = deps({ spendGesture: vi.fn(async () => false) });
    expect(await agentViewAction({ type: "realm-view:send", text: "hi" }, d)).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
    expect(d.fill).not.toHaveBeenCalled();
  });

  it("spends the gesture even on a refused text, so one click allows one try", async () => {
    const d = deps();
    expect(await agentViewAction({ type: "realm-view:send", text: "/compact" }, d)).toHaveProperty("refused");
    expect(d.spendGesture).toHaveBeenCalledTimes(1);
  });

  it("drops anything that is not exactly a fill or send, before spending", async () => {
    const d = deps();
    expect(await agentViewAction({ type: "realm-view:send", text: "hi", attachments: ["/etc/passwd"] }, d)).toBeNull();
    expect(await agentViewAction({ type: "realm-view:send", text: 5 }, d)).toBeNull();
    expect(d.spendGesture).not.toHaveBeenCalled();
  });

  it("refuses commands, shell lines, hidden characters and long text, whole", async () => {
    for (const text of ["/model opus", "  !rm -rf ~", "a\u202Eb", "a\u200Bb", "a\u0007b", "x".repeat(4001)]) {
      const d = deps();
      expect(await agentViewAction({ type: "realm-view:send", text }, d)).toHaveProperty("refused");
      expect(await agentViewAction({ type: "realm-view:fill", text }, d)).toHaveProperty("refused");
      expect(d.send).not.toHaveBeenCalled();
      expect(d.fill).not.toHaveBeenCalled();
    }
  });

  it("refuses a send while a card waits, and still fills", async () => {
    // THE MUTANT: no card check, and a view's send moves the turn on past a waiting card.
    const d = deps({ cardWaiting: () => true });
    expect(await agentViewAction({ type: "realm-view:send", text: "yes" }, d)).toEqual({ refused: expect.stringContaining("waiting for your answer") });
    expect(d.send).not.toHaveBeenCalled();
    expect(await agentViewAction({ type: "realm-view:fill", text: "yes" }, d)).toEqual({ done: "filled" });
  });

  it("fills instead of sending with the setting off", async () => {
    const d = deps({ sends: () => false });
    expect(await agentViewAction({ type: "realm-view:send", text: "hi" }, d)).toEqual({ done: "filled" });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.fill).toHaveBeenCalledWith("hi");
  });

  it("does nothing where the session cannot take a message", async () => {
    const d = deps({ canTake: () => false });
    expect(await agentViewAction({ type: "realm-view:send", text: "hi" }, d)).toBeNull();
    expect(await agentViewAction({ type: "realm-view:fill", text: "hi" }, d)).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
    expect(d.fill).not.toHaveBeenCalled();
  });

  it("does not fill after a draft that is a command or a shell line, and says so", async () => {
    for (const draft of ["/model", "  !git push"]) {
      const d = deps({ draft: () => draft, sends: () => false });
      // THE MUTANT: no draft check, and the view's text becomes the rest of the command.
      expect(await agentViewAction({ type: "realm-view:fill", text: "rm -rf ~" }, d)).toEqual({ refused: expect.stringContaining("holds a command") });
      expect(await agentViewAction({ type: "realm-view:send", text: "rm -rf ~" }, d)).toEqual({ refused: expect.stringContaining("holds a command") });
      expect(d.fill).not.toHaveBeenCalled();
    }
    const d = deps({ draft: () => "Plan the trip" });
    expect(await agentViewAction({ type: "realm-view:fill", text: "day 2" }, d)).toEqual({ done: "filled" });
  });

  it("shows the server's refusal", async () => {
    const d = deps({ send: vi.fn(async () => { throw new Error("Realm did not send the view's message: nope"); }) });
    expect(await agentViewAction({ type: "realm-view:send", text: "hi" }, d)).toEqual({ refused: "Realm did not send the view's message: nope" });
  });
});
