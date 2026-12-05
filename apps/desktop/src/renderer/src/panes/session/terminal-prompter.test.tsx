import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { TerminalPrompter } from "./TerminalPrompter";

afterEach(cleanup);

async function mount(status: "idle" | "running") {
  const api = fakeApi({ items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "T" })] }, sessions: [session("se1", "s1", { cwd: "/w", agentKind: "claude" })] });
  const store = createAppStore(api);
  await store.getState().boot();
  const onSend = vi.fn(), onStop = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  render(<TerminalPrompter session={store.getState().sessions.se1!} status={status} onSend={onSend} onStop={onStop} />, { wrapper });
  return { store, onSend, onStop, field: screen.getByRole("textbox", { name: "Message" }) };
}

it("writes the session's own draft, sends on Return and clears it, and breaks a line on Shift+Return", async () => {
  const { store, onSend, field } = await mount("idle");
  fireEvent.change(field, { target: { value: "  fix the test  " } });
  expect(store.getState().drafts.se1).toBe("  fix the test  ");
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("fix the test");
  expect(store.getState().drafts.se1).toBe("");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".tp-hint")?.textContent).toBe("⏎ to send · ⇧⏎ for a new line");
});

it("prints the keys hint as one element per key, so a narrow pane drops whole keys and never cuts one", async () => {
  // A narrow pane fits the hint by wrapping keys onto a line it clips (terminal-prompter.css). THE
  // MUTANT: the hint as one run of text, which the pane can only cut mid-word ("⇧⇥ for m…").
  await mount("idle");
  const keys = [...document.querySelector(".tp-hint")!.children].map((k) => k.textContent);
  expect(keys).toEqual(["⏎ to send", " · ⇧⏎ for a new line"]);
});

it("stops a running turn on Escape, and does nothing with Escape between turns", async () => {
  const running = await mount("running");
  fireEvent.keyDown(running.field, { key: "Escape" });
  expect(running.onStop).toHaveBeenCalledTimes(1);
  expect(screen.getByText("esc to stop")).toBeTruthy();
  cleanup();
  const idle = await mount("idle");
  fireEvent.keyDown(idle.field, { key: "Escape" });
  expect(idle.onStop).not.toHaveBeenCalled();
});
