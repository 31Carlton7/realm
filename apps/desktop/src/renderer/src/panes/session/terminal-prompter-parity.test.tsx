import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { StoreContext, createAppStore, type PickedAttachment } from "../../state/store";
import { fakeApi, item, session, skillRow } from "../../state/store.test-fakes";
import type { DictationEvents } from "../../voice/dictation";
import type { DictationPort } from "../../voice/use-dictation";
import type { SlashCommand } from "./slash-commands";
import { TerminalPrompter, attachmentText } from "./TerminalPrompter";

afterEach(cleanup);

type Props = Partial<ComponentProps<typeof TerminalPrompter>>;

async function mount(props: Props = {}) {
  const api = fakeApi({ items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "T" })] }, sessions: [session("se1", "s1", { cwd: "/w", agentKind: "claude" })] });
  const store = createAppStore(api);
  await store.getState().boot();
  const onSend = vi.fn(), onStop = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  const view = render(<TerminalPrompter session={store.getState().sessions.se1!} status="idle" onSend={onSend} onStop={onStop} {...props} />, { wrapper });
  const field = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  const type = (value: string, at = value.length) => { fireEvent.change(field, { target: { value } }); field.setSelectionRange(at, at); fireEvent.select(field); };
  return { store, onSend, onStop, field, type, view };
}

const file = (name: string, mime: string): PickedAttachment => ({ path: `/att/${name}`, name, mime, size: 10 });

it("prints attachments as terminal text, numbering the pictures among themselves", () => {
  expect(attachmentText([file("a.png", "image/png"), file("notes.pdf", "application/pdf"), file("b.jpg", "image/jpeg"), file("src", "inode/directory")]))
    .toEqual(["[image #1]", "[file: notes.pdf]", "[image #2]", "[folder: src]"]);
});

it("removes an attachment by its ×, or the last one with Backspace on an empty prompt, and attaches a pasted file", async () => {
  const onRemoveAttachment = vi.fn(), onAttachFiles = vi.fn();
  const { field, type } = await mount({ attachments: [file("a.png", "image/png"), file("notes.pdf", "application/pdf")], onRemoveAttachment, onAttachFiles });
  const list = screen.getByRole("list", { name: "Attachments" });
  expect(within(list).getByText("[image #1]")).toBeTruthy();
  expect(within(list).getByText("[file: notes.pdf]")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
  expect(onRemoveAttachment).toHaveBeenLastCalledWith("/att/a.png");
  fireEvent.keyDown(field, { key: "Backspace" });
  expect(onRemoveAttachment).toHaveBeenLastCalledWith("/att/notes.pdf");
  type("x");
  field.setSelectionRange(0, 0);
  fireEvent.keyDown(field, { key: "Backspace" });
  expect(onRemoveAttachment).toHaveBeenCalledTimes(2);
  const pasted = new File(["png"], "shot.png", { type: "image/png" });
  fireEvent.paste(field, { clipboardData: { files: [pasted], getData: () => "" } });
  expect(onAttachFiles).toHaveBeenCalledWith([pasted]);
});

it("sends an attachment alone, as Chat view does", async () => {
  const { field, onSend } = await mount({ attachments: [file("a.png", "image/png")] });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("");
});

it("opens a bare / on the same menu as Chat view, and an exact command still takes Enter", async () => {
  const plan = vi.fn(), onPermission = vi.fn();
  const commands: SlashCommand[] = [{ id: "plan", label: "Plan", hint: "Plan before changing anything", icon: "plan", run: plan }];
  const { field, type } = await mount({ slashCommands: commands, allSkills: [skillRow("planner")], onPermission });
  type("/");
  const list = screen.getByRole("listbox", { name: "Skills, settings and commands" });
  expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["❯@plannerdoes planner", "All skills ›", "Permission modeAsk each time ›", "All commands ›"]);
  // → opens a level, ← steps back out of it.
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "ArrowRight" });
  expect(within(screen.getByRole("listbox", { name: "Permission mode" })).getByRole("option", { selected: true }).textContent).toContain("Ask each time");
  fireEvent.keyDown(field, { key: "ArrowLeft" });
  fireEvent.keyDown(field, { key: "ArrowUp" });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(within(screen.getByRole("listbox", { name: "All commands" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["‹ All commands", "❯/planPlan before changing anything"]);
  // Full access asks twice here, as the chip does.
  type("");
  type("/");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "Enter" });
  const full = () => within(screen.getByRole("listbox", { name: "Permission mode" })).getAllByRole("option").at(-1)!;
  fireEvent.click(full());
  expect(onPermission).not.toHaveBeenCalled();
  expect(full().textContent).toContain("Choose again to confirm");
  fireEvent.click(full());
  expect(onPermission).toHaveBeenCalledWith("bypassPermissions");
  type("/plan");
  expect(within(screen.getByRole("listbox")).getByRole("option", { selected: true }).textContent).toContain("/plan");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(plan).toHaveBeenCalledWith("");
});

it("opens / at the start of any word with only skills, as Chat view does, and never inside a word", async () => {
  const plan = vi.fn(), onToggleSkill = vi.fn();
  const commands: SlashCommand[] = [{ id: "plan", label: "Plan", hint: "Plan before changing anything", icon: "plan", run: plan }];
  const { field, type, store, onSend } = await mount({ slashCommands: commands, allSkills: [skillRow("design-review"), skillRow("polish"), skillRow("deslop", { enabled: false })], onToggleSkill });
  const names = () => within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);
  for (const text of ["apple/banana", "look in src/renderer", "and/or", "1/2", "see https://x", "open /Users"]) {
    type(text);
    expect(screen.queryByRole("listbox")).toBeNull();
  }
  // Mid-sentence: skills and All skills, no settings and no commands.
  type("fix this /");
  expect(screen.getByRole("listbox", { name: "Skills" })).toBeTruthy();
  // Unlit, so Enter on `list files in /` still sends.
  expect(names()).toEqual(["@design-reviewdoes design-review", "@polishdoes polish", "All skills ›"]);
  type("fix this /pol");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(store.getState().drafts.se1).toBe("fix this @polish ");
  // Right away, another — one that is off is switched on as it is picked.
  type("fix this @polish /desl");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(store.getState().drafts.se1).toBe("fix this @polish @deslop ");
  expect(onToggleSkill).toHaveBeenCalledWith("deslop", true);
  // A token in the middle of the text: only it is replaced.
  type("ok /design then go", 9);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(store.getState().drafts.se1).toBe("ok @design-review then go");
  // A line break after the token is kept.
  type("- fix /pol\n- then ship", 10);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(store.getState().drafts.se1).toBe("- fix @polish \n- then ship");
  // A command's name mid-sentence is not on the list, and Enter sends it as text.
  type("then /plan");
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(plan).not.toHaveBeenCalled();
  expect(onSend).toHaveBeenCalledWith("then /plan");
});

it("lists / commands under the prompt, steps them with the arrows, runs the pick and closes on Escape", async () => {
  const plan = vi.fn(), exp = vi.fn();
  const commands: SlashCommand[] = [
    { id: "plan", label: "Plan", hint: "Plan before changing anything", icon: "plan", run: plan },
    { id: "export", label: "Export", hint: "Save this transcript as Markdown", icon: "download", run: exp },
  ];
  const { field, type, store, onStop } = await mount({ slashCommands: commands });
  type("/");
  const list = screen.getByRole("listbox", { name: "Commands" });
  expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["❯/planPlan before changing anything", "/exportSave this transcript as Markdown"]);
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(within(list).getByRole("option", { selected: true }).textContent).toContain("/export");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(exp).toHaveBeenCalledWith("");
  expect(plan).not.toHaveBeenCalled();
  expect(store.getState().drafts.se1).toBe("");
  type("/pl");
  expect(screen.getByRole("listbox", { name: "Commands" })).toBeTruthy();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(onStop).not.toHaveBeenCalled();
});

it("completes an @ mention from the list into the draft's own token", async () => {
  const { field, type, store } = await mount({ mentionSkills: [skillRow("deploy")] });
  type("ship it @dep now", "ship it @dep".length);
  const list = screen.getByRole("listbox", { name: "Mentions" });
  expect(within(list).getByText("@deploy")).toBeTruthy();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(store.getState().drafts.se1).toBe("ship it @deploy  now");
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("follows the caret from typing alone, when no select event comes with the change", async () => {
  const { field } = await mount({ mentionSkills: [skillRow("deploy")] });
  fireEvent.change(field, { target: { value: "ship it @dep" } });
  expect(within(screen.getByRole("listbox", { name: "Mentions" })).getByText("@deploy")).toBeTruthy();
});

it("steps the mode with Shift+Tab and with a click on its word", async () => {
  const onMode = vi.fn();
  const { field } = await mount({ modes: ["build", "plan", "ask", "goal"], mode: "plan", onMode });
  fireEvent.keyDown(field, { key: "Tab", shiftKey: true });
  expect(onMode).toHaveBeenLastCalledWith("ask");
  fireEvent.click(screen.getByRole("button", { name: "Plan" }));
  expect(onMode).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".tp-hint")?.textContent).toBe("⏎ to send · ⇧⇥ for mode");
});

it("opens the model list from the status line and picks a model with the keys", async () => {
  const onPickModel = vi.fn();
  const { field } = await mount({ onPickModel });
  fireEvent.click(screen.getByTitle("Choose a model"));
  const list = screen.getByRole("listbox", { name: "Models" });
  const rows = within(list).getAllByRole("option");
  expect(rows.length).toBeGreaterThan(1);
  fireEvent.keyDown(field, { key: "ArrowDown" });
  const chosen = within(list).getByRole("option", { selected: true }).querySelector(".name")!.textContent;
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(onPickModel).toHaveBeenCalledTimes(1);
  expect(onPickModel.mock.calls[0]![0]).toBe("claude");
  expect(chosen).toBeTruthy();
});

it("dictates through the same engine: the status line says it is listening, Escape stops and the words land", async () => {
  let events: DictationEvents | null = null;
  const stop = vi.fn(() => events?.done("fix the flaky test"));
  const port: DictationPort = { open: (e) => { events = e; return { start: async () => {}, stop, cancel: () => {} }; } };
  const { field, store } = await mount({ dictation: port });
  fireEvent.click(screen.getByRole("button", { name: "dictate" }));
  expect(screen.getByRole("button", { name: "● listening" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("esc to stop listening")).toBeTruthy();
  act(() => events!.partial("fix the", 0));
  expect(field.value).toBe("fix the");
  fireEvent.keyDown(field, { key: "Escape" });
  expect(stop).toHaveBeenCalled();
  expect(store.getState().drafts.se1).toBe("fix the flaky test");
  expect(screen.getByRole("button", { name: "dictate" })).toBeTruthy();
});
