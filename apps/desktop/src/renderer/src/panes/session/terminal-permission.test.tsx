import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Transcript } from "./Transcript";
import type { PendingPermission, Transcript as TranscriptModel } from "./transcript-model";

afterEach(cleanup);

const bash: PendingPermission = { requestId: "r1", toolName: "Bash", input: { command: "pnpm test" }, title: "Claude wants to run pnpm test" };
const question: PendingPermission = { requestId: "r2", toolName: "AskUserQuestion", input: { questions: [{ question: "Pick?", options: [{ label: "A" }] }] }, title: "Question" };

const model = (pendingPermissions: PendingPermission[]): TranscriptModel =>
  ({ blocks: [], run: null, pendingPermissions, usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

/** The transcript in a session pane beside an empty terminal prompter, as SessionPane lays them out. */
function mount(pending: PendingPermission[], { face = "terminal", focused = true }: { face?: "chat" | "terminal"; focused?: boolean } = {}) {
  const onDecide = vi.fn();
  render(
    <div className="session-pane">
      <Transcript transcript={model(pending)} sessionStatus="waiting_permission" onDecide={onDecide} face={face} focused={focused} />
      <div className="terminal-prompter"><textarea aria-label="Message" defaultValue="" /></div>
    </div>,
  );
  return { onDecide, field: screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement };
}

describe("A permission in Terminal view", () => {
  it("is asked as plain [y] [a] [n] lines in place of the card", () => {
    mount([bash]);
    expect(document.querySelector(".permission-card")).toBeNull();
    const ask = screen.getByRole("group", { name: "Permission request" });
    expect(ask.textContent).toBe("?Claude wants to run pnpm test[y] Allow[a] Allow always[n] Deny");
    expect(ask.getAttribute("data-no-agent")).toBe("permission request");
  });

  it("answers y, a and n from the empty prompter, and leaves them to the prompter once something is typed", () => {
    const { onDecide, field } = mount([bash]);
    field.focus();
    fireEvent.keyDown(field, { key: "y" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow");
    fireEvent.keyDown(field, { key: "a" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow_always");
    fireEvent.keyDown(field, { key: "N" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "deny");
    expect(onDecide).toHaveBeenCalledTimes(3);

    fireEvent.change(field, { target: { value: "no wait" } });
    fireEvent.keyDown(field, { key: "n" });
    fireEvent.keyDown(field, { key: "y", metaKey: true });
    fireEvent.keyDown(document.body, { key: "x" });
    expect(onDecide).toHaveBeenCalledTimes(3);
  });

  it("answers from outside any field in the focused pane, never in another pane, and by click", () => {
    const { onDecide } = mount([bash]);
    fireEvent.keyDown(document.body, { key: "y" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow");
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenLastCalledWith("r1", "deny");
    cleanup();

    const away = mount([bash], { focused: false });
    fireEvent.keyDown(document.body, { key: "y" });
    expect(away.onDecide).not.toHaveBeenCalled();
  });

  it("leaves a question its card, and Chat view its permission card", () => {
    mount([question]);
    expect(screen.queryByRole("group", { name: "Permission request" })).toBeNull();
    cleanup();
    const chat = mount([bash], { face: "chat" });
    expect(document.querySelector(".permission-card")).not.toBeNull();
    expect(document.querySelector(".t-ask")).toBeNull();
    fireEvent.keyDown(chat.field, { key: "y" });
    expect(chat.onDecide).not.toHaveBeenCalled();
  });
});
