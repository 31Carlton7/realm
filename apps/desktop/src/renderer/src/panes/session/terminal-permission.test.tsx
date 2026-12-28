import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TERMINAL_PROMPTER_DEFAULT, TERMINAL_PROMPTER_KEY, terminalPrompterStyle } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { TerminalPrompter } from "./TerminalPrompter";
import { Transcript } from "./Transcript";
import { inlineChoices, inlineDecisionFor } from "./TerminalPermission";
import type { PendingPermission, Transcript as TranscriptModel } from "./transcript-model";

afterEach(cleanup);

const bash: PendingPermission = { requestId: "r1", toolName: "Bash", input: { command: "rm -rf build" }, title: "Allow Bash?" };
const question: PendingPermission = { requestId: "q1", toolName: "AskUserQuestion", title: "Allow AskUserQuestion?",
  input: { questions: [{ question: "Which branch?", header: "Base", multiSelect: false, options: [{ label: "main" }, { label: "next" }] }] } };
const plan: PendingPermission = { requestId: "p1", toolName: "ExitPlanMode", input: { plan: "# Plan" }, title: "Allow ExitPlanMode?" };

const waiting = (p: PendingPermission): TranscriptModel => ({ blocks: [{ kind: "tool", toolUseId: "w1", name: p.toolName, input: p.input, result: null, ts: 0 }],
  run: null, pendingPermissions: [p], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

describe("Terminal view's inline permission", () => {
  it("prints a permission as [y] / [a] / [n] text in place of the card, and a click answers it", () => {
    const onDecide = vi.fn();
    render(<Transcript face="terminal" sessionStatus="waiting_permission" onDecide={onDecide} transcript={waiting(bash)}
      asker={{ kind: "agent", name: "Claude", agent: "claude" }} />);
    expect(document.querySelector(".permission-card")).toBeNull();
    const line = document.querySelector(".t-permission")!;
    expect(line.getAttribute("data-no-agent")).toBe("permission request");
    expect(line.textContent!).toContain("Claude asks · rm -rf build⎿[y] Yes  [a] Always  [n] No");
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(onDecide).toHaveBeenLastCalledWith("r1", "deny");
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow");
    fireEvent.click(screen.getByRole("button", { name: "Always" }));
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow_always");
  });

  it("prints the command a request would run in place of its title, and the title where it runs none", () => {
    // THE MUTANT: the title printed for a command — a Codex request's title can be anything its model wrote.
    const codex: PendingPermission = { requestId: "x1", toolName: "exec_command", input: { command: "rm -rf build", cwd: "/w" }, title: "Tidy up", reason: "Tidy up" };
    render(<Transcript face="terminal" sessionStatus="waiting_permission" onDecide={() => {}} transcript={waiting(codex)} />);
    expect(document.querySelector(".t-permission .x")).toHaveTextContent(/^rm -rf build$/);
    cleanup();
    render(<Transcript face="terminal" sessionStatus="waiting_permission" onDecide={() => {}}
      transcript={waiting({ requestId: "f1", toolName: "WebFetch", input: { url: "https://example.com" }, title: "Fetch the docs" })} />);
    expect(document.querySelector(".t-permission .x")).toHaveTextContent(/^Fetch the docs$/);
  });

  it("prints the folder a file change's Allow can write to beside its title", () => {
    render(<Transcript face="terminal" sessionStatus="waiting_permission" onDecide={() => {}}
      transcript={waiting({ requestId: "f1", toolName: "apply_patch", input: { itemId: "i1", grantRoot: "/repo" }, title: "Edit a.ts", writeRoot: "/repo" })} />);
    expect(document.querySelector(".t-permission .x")).toHaveTextContent(/^Edit a\.ts · Can write anywhere in \/repo for this session$/);
  });

  it("keeps the card in Chat view, and for a question or a plan in Terminal view", () => {
    render(<Transcript sessionStatus="waiting_permission" onDecide={() => {}} transcript={waiting(bash)} />);
    expect(document.querySelector(".permission-card")).toBeTruthy();
    expect(document.querySelector(".t-permission")).toBeNull();
    cleanup();
    for (const p of [question, plan]) {
      render(<Transcript face="terminal" sessionStatus="waiting_permission" onDecide={() => {}} transcript={waiting(p)} />);
      expect(document.querySelector(".t-permission")).toBeNull();
      expect(document.querySelector(".pending-request")).toBeTruthy();
      cleanup();
    }
  });

  it("offers no [a] where the card offers no always, and names a scoped always as the card does", () => {
    expect(inlineChoices({ ...bash, toolName: "browser_fill_code", input: {} })!.map((c) => c.key)).toEqual(["y", "n"]);
    expect(inlineChoices({ ...bash, toolName: "computer_act", input: {} })!.find((c) => c.key === "a")!.label).toBe("Always allow in this space");
    expect(inlineDecisionFor({ ...bash, toolName: "browser_fill_code", input: {} }, "a")).toBeNull();
    expect(inlineDecisionFor(question, "y")).toBeNull();
  });
});

async function mountPrompter(permission?: PendingPermission) {
  const api = fakeApi({ items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "T" })] }, sessions: [session("se1", "s1", { cwd: "/w", agentKind: "claude" })] });
  const store = createAppStore(api);
  await store.getState().boot();
  const onDecide = vi.fn(), onSend = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  render(<TerminalPrompter session={store.getState().sessions.se1!} status={permission ? "waiting_permission" : "idle"} permission={permission}
    onDecide={onDecide} onSend={onSend} onStop={() => {}} />, { wrapper });
  return { store, onDecide, onSend, field: screen.getByRole("textbox", { name: "Message" }) };
}

describe("the prompter's y and n", () => {
  it("answer the waiting permission while nothing is typed, and say so", async () => {
    const { onDecide, field } = await mountPrompter(bash);
    expect(document.querySelector(".tp-hint")?.textContent).toBe("y to allow · n to deny");
    fireEvent.keyDown(field, { key: "y" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow");
    fireEvent.keyDown(field, { key: "n" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "deny");
    fireEvent.keyDown(field, { key: "a" });
    expect(onDecide).toHaveBeenLastCalledWith("r1", "allow_always");
    expect(onDecide).toHaveBeenCalledTimes(3);
  });

  it("are letters once there is a draft, under a modifier, or with nothing waiting", async () => {
    const typed = await mountPrompter(bash);
    fireEvent.keyDown(typed.field, { key: "y", metaKey: true });
    fireEvent.keyDown(typed.field, { key: "n", ctrlKey: true });
    fireEvent.change(typed.field, { target: { value: "n" } });
    fireEvent.keyDown(typed.field, { key: "y" });
    expect(typed.onDecide).not.toHaveBeenCalled();
    expect(document.querySelector(".tp-hint")?.textContent).not.toBe("y to allow · n to deny");
    cleanup();
    const asked = await mountPrompter(question);
    fireEvent.keyDown(asked.field, { key: "y" });
    expect(asked.onDecide).not.toHaveBeenCalled();
    cleanup();
    const idle = await mountPrompter();
    fireEvent.keyDown(idle.field, { key: "y" });
    expect(idle.onDecide).not.toHaveBeenCalled();
  });
});

describe("the terminal prompter setting", () => {
  it("reads compact for a home that never chose or holds an unknown word, and keeps raised", () => {
    expect(TERMINAL_PROMPTER_DEFAULT).toBe("compact");
    for (const raw of [null, undefined, "", "Raised", "lifted", 1, true, {}]) expect(terminalPrompterStyle(raw)).toBe("compact");
    expect(terminalPrompterStyle("raised")).toBe("raised");
    expect(terminalPrompterStyle("compact")).toBe("compact");
  });

  it("boots from what is stored, and writes a change back under its key", async () => {
    const fresh = createAppStore(fakeApi({}));
    await fresh.getState().boot();
    expect(fresh.getState().terminalPrompter).toBe("compact");
    const api = fakeApi({ settings: { [TERMINAL_PROMPTER_KEY]: "raised" } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().terminalPrompter).toBe("raised");
    await store.getState().setTerminalPrompter("compact");
    expect(store.getState().terminalPrompter).toBe("compact");
    expect(api.calls).toContain(`setSetting:${TERMINAL_PROMPTER_KEY}=compact`);
  });

  it("draws the prompter it is given", async () => {
    await mountPrompter();
    expect(document.querySelector(".terminal-prompter")!.getAttribute("data-layout")).toBe("compact");
  });
});
