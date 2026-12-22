import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { COMPUTER_ACCESSIBILITY_CARD, COMPUTER_ACCESSIBILITY_TITLE, sessionEvent } from "@realm/contracts";
import { spaceColor } from "@realm/ui";
import { ApprovalStack } from "./ApprovalStack";
import { appCommands } from "../keys/commands";
import { PendingRequest } from "../panes/session/PendingRequest";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, iconAsset, item, profile, session, space } from "../state/store.test-fakes";

/**
 * The approval popups: what Needs you lists, as a stack in the window's corner, minus every request
 * whose own card is already in view. Every test names the one-line change that would make it fail.
 */

/** Every observed element reports itself in view, as a card scrolled into a visible pane does. */
class SeenObserver {
  constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
  observe() { this.cb([{ isIntersecting: true }]); }
  disconnect() {}
  unobserve() {}
}

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const permit = (sessionId: string, requestId: string, command: string) =>
  ({ seq: 1, sessionId, event: sessionEvent("permission_request", { requestId, toolName: "Bash", input: { command }, title: "Allow Bash?", suggestions: [] }) });
const asks = (sessionId: string, requestId: string) =>
  ({ seq: 1, sessionId, event: sessionEvent("permission_request", { requestId, toolName: "AskUserQuestion", title: "Which database?", suggestions: [],
    input: { questions: [{ question: "Which database?", header: "DB", multiSelect: false, options: [{ label: "Postgres" }, { label: "SQLite" }] }] } }) });

const grant = (sessionId: string, requestId: string) =>
  ({ seq: 1, sessionId, event: sessionEvent("permission_request", { requestId, toolName: COMPUTER_ACCESSIBILITY_CARD, input: {}, title: COMPUTER_ACCESSIBILITY_TITLE, suggestions: [] }) });

/** Versed's "Build" waits on a command (the newer wait); Homework's "Schema" on a question. */
async function mount(over: { popups?: boolean; events?: Record<string, { seq: number; sessionId: string; event: ReturnType<typeof sessionEvent> }[]>; kid?: boolean } = {}) {
  // "Polish", a sub-agent Lead started (a teammate's task session), with a row of its own in Versed.
  const kid = over.kid ? { item: [item("i-polish", "s1", { kind: "session", refId: "polish", title: "Polish" })],
    session: [session("polish", "s1", { title: "Polish", status: "waiting_permission", updatedAt: 20, agentKind: "claude", dispatchedBy: { kind: "agent_run", sessionId: "lead" } })] }
    : { item: [], session: [] };
  const api = fakeApi({
    profiles: [profile("p1", "Work")],
    spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework")],
    items: {
      s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Lead" }), item("i-build", "s1", { kind: "session", refId: "build", title: "Build" }), ...kid.item],
      s2: [item("i-schema", "s2", { kind: "session", refId: "schema", title: "Schema" })],
    },
    sessions: [
      session("lead", "s1", { title: "Lead" }),
      session("build", "s1", { title: "Build", status: "waiting_permission", updatedAt: 10, agentKind: "claude" }),
      session("schema", "s2", { title: "Schema", status: "waiting_permission", updatedAt: 5 }),
      ...kid.session,
    ],
    sessionEvents: over.events ?? { build: [permit("build", "r1", "pnpm db:migrate --env staging")], schema: [asks("schema", "q1")] },
    settings: over.popups === false ? { "notifications.approvalPopups": false } : {},
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshAllItems();
  await store.getState().openItem("i-lead");
  const view = render(<StoreContext.Provider value={store}><ApprovalStack /></StoreContext.Provider>);
  return { api, store, view };
}
/** A colour as the DOM writes it back once set on a style. */
const colourOf = (value: string) => { const el = document.createElement("span"); el.style.backgroundColor = value; return el.style.backgroundColor; };
const stack = () => screen.getByRole("region", { name: "Waiting on you" });

describe("Approval popups", () => {
  it("puts the newest request in front, its command in the well, and counts the rest", async () => {
    // THE MUTANT: the oldest in front, or a count that leaves the front card out.
    await mount();
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    expect(front).toHaveTextContent("pnpm db:migrate --env staging");
    expect(front).toHaveTextContent("2 waiting");
    expect(front).toHaveTextContent("Versed");
    expect(within(front).getAllByRole("button").map((b) => b.textContent)).toEqual(["Deny", "Allow always", "Allow"]);
  });

  it("answers on the card through the same respond call as the transcript", async () => {
    // THE MUTANT: answer the session's first request, or the session on screen.
    const { api } = await mount();
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    fireEvent.click(within(front).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:allow"));
  });

  it("leaves out a request whose own card is in view", async () => {
    // THE MUTANT: drop the on-screen check, and Build's request is drawn twice — in its transcript and
    // in the corner — with Schema's question hidden behind it.
    vi.stubGlobal("IntersectionObserver", SeenObserver);
    const { store, view } = await mount();
    await screen.findByRole("group", { name: /Run a command/ });
    const r1 = store.getState().transcripts.build!.t.pendingPermissions[0]!;
    view.rerender(
      <StoreContext.Provider value={store}>
        <ApprovalStack />
        <PendingRequest permission={r1} onDecide={() => {}} />
      </StoreContext.Provider>,
    );
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Which database\?/ });
    expect(within(stack()).queryByRole("group", { name: /Run a command/ })).toBeNull();
    // A question is opened, not answered from a button.
    expect(within(front).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open"]);
    fireEvent.click(within(front).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(store.getState().activeSpaceId).toBe("s2"));
  });

  it("shows a sub-agent's request while its lead is the session on screen", async () => {
    // THE MUTANT: build the stack from Needs you's rows alone, which fold a sub-agent's wait into a
    // count on its lead's row — and the request has no card anywhere until its lead's Agents tab opens.
    const { api } = await mount({ kid: true, events: { polish: [permit("polish", "p1", "git push origin HEAD")], build: [], schema: [] } });
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    expect(front).toHaveTextContent("git push origin HEAD");
    fireEvent.click(within(front).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:polish:p1:allow"));
  });

  it("opens a sub-agent's question in its lead's Agents tab", async () => {
    // THE MUTANT: Open revealing the sub-agent itself, which has no pane of its own to land on.
    const { store } = await mount({ kid: true, events: { polish: [asks("polish", "q2")], build: [], schema: [] } });
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Which database\?/ });
    fireEvent.click(within(front).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(store.getState().agentsShown.lead).toBe("polish"));
  });

  it("lets go on Escape and answers nothing", async () => {
    // THE MUTANT: Escape on the card as Deny, the transcript card's meaning, sent from a popup someone
    // only meant to put aside.
    const { api } = await mount();
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    const allow = within(front).getByRole("button", { name: "Allow" });
    allow.focus();
    fireEvent.keyDown(allow, { key: "Escape" });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(api.calls.filter((c) => c.startsWith("respondPermission"))).toEqual([]);
    expect(document.activeElement).not.toBe(allow);
  });

  it("allows the front card on ⌥⌘↵", async () => {
    // THE MUTANT: a command that reads nothing the stack wrote, or answers the oldest request.
    const { api, store } = await mount();
    await screen.findByRole("group", { name: /Run a command/ });
    await waitFor(() => expect(store.getState().approvalFront?.requestId).toBe("r1"));
    appCommands(store)["approvals.allowFront"]!();
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:allow"));
  });

  it("says an ACP agent's command once, in the well, and answers its Allow always with no scope", async () => {
    // The owner, 12-21: Antigravity's command was the card's title and its well. THE MUTANTS: the
    // command left as the title, or a scope line offering "Any command" for an agent Realm keeps no
    // scoped rules for.
    const CMD = "ls -la && find . -maxdepth 3";
    const { api } = await mount({ events: { build: [
      { seq: 1, sessionId: "build", event: sessionEvent("tool_call", { toolUseId: "c1", name: CMD, input: {}, parentToolUseId: null, kind: "execute" }) },
      { seq: 2, sessionId: "build", event: sessionEvent("permission_request", { requestId: "r1", toolName: CMD, input: {}, title: CMD, suggestions: [] }) },
    ] } });
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    expect(front.querySelector(".ap-what")).toHaveTextContent(/^Run a command$/);
    expect(front.querySelector(".ap-well")).toHaveTextContent(CMD);
    fireEvent.click(within(front).getByRole("button", { name: "Allow always" }));
    expect(within(front).queryAllByRole("radio")).toEqual([]);
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:allow_always"));
  });

  it("opens Allow always's scope line on the narrowest scope, and sends the one picked", async () => {
    // THE MUTANTS: Allow always answering at once with no scope, or the line opening on a wider scope
    // than the command asked about.
    const { api } = await mount();
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    fireEvent.click(within(front).getByRole("button", { name: "Allow always" }));
    expect(api.calls.filter((c) => c.startsWith("respondPermission"))).toEqual([]);
    const scopes = within(front).getAllByRole("radio");
    expect(scopes.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([["This command", "true"], ["pnpm db:*", "false"], ["Any command", "false"]]);
    fireEvent.click(scopes[1]!);
    expect(within(front).getAllByRole("button").filter((b) => !b.getAttribute("role")).map((b) => b.textContent)).toEqual(["Cancel", "Allow always"]);
    fireEvent.click(within(front).getByRole("button", { name: "Allow always" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:r1:allow_always:prefix"));
  });

  it("lays the prefix on one line beside the other two, its whole rule shown when it is cut short", async () => {
    // THE MUTANTS: the prefix's words straight in its button, so the hover has nothing to show and the
    // rule wraps; or the prefix not marked as the segment that takes what is left.
    const long = "/Users/ada/Realm/work/a-rather-long-project-folder-name/node_modules/.bin/vitest run --project server";
    await mount({ events: { build: [permit("build", "r1", long)], schema: [] } });
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    fireEvent.click(within(front).getByRole("button", { name: "Allow always" }));
    const track = within(front).getByRole("radiogroup", { name: "Allow always for" });
    expect(track).toHaveAttribute("data-prefix");
    const [command, prefix, tool] = within(track).getAllByRole("radio");
    expect([command, prefix, tool].map((b) => b!.getAttribute("data-scope"))).toEqual(["command", "prefix", "tool"]);
    expect(prefix).toHaveAttribute("data-tip", "clipped");
    expect(prefix!.querySelector("code[data-tip-text]")).toHaveTextContent("/Users/ada/Realm/work/a-rather-long-project-folder-name/node_modules/.bin/vitest run:*");
    expect(command).not.toHaveAttribute("data-tip");
  });

  it("draws the space's tile in its colour as the face carries it, and a picture edge to edge with no colour", async () => {
    // THE MUTANTS: the stored colour straight on the tile; or the picture shrunk onto the colour tile,
    // the colour a ring round it (design.md, a space's icon).
    const { store } = await mount({ events: { build: [permit("build", "r1", "pnpm test")], schema: [] } });
    const tileOf = async () => (await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ })).querySelector<HTMLElement>(".ap-head .space-tile")!;
    // A navy too dark for either face: the clamp lifts it in dark and in light.
    act(() => store.setState({ spaces: store.getState().spaces.map((sp) => ({ ...sp, color: "#102040" })) }));
    const glyph = await tileOf();
    await waitFor(() => expect([colourOf(spaceColor("#102040", "dark")), colourOf(spaceColor("#102040", "light"))]).toContain(glyph.style.backgroundColor));
    expect(glyph.style.backgroundColor).not.toBe(colourOf("#102040"));
    expect(glyph.querySelector("img")).toBeNull();
    act(() => store.setState({
      spaces: store.getState().spaces.map((sp) => ({ ...sp, icon: "asset:pic" })),
      iconAssets: { p1: [iconAsset("pic", "p1", { kind: "image", mime: "image/png", dataText: "data:image/png;base64,ZmFrZQ==" })] },
    }));
    await waitFor(async () => expect((await tileOf()).querySelector("img.space-picture")).toHaveAttribute("src", "data:image/png;base64,ZmFrZQ=="));
    const picture = await tileOf();
    expect(picture.style.backgroundColor).toBe("");
    expect(picture).toHaveAttribute("data-picture");
  });

  it("where browser views cover the whole foot, has the one under the corner give it up while a request waits", async () => {
    // THE MUTANTS: the stack never asking for the corner, so the view paints over it; or the toasts
    // letting go of the corner taking it from the stack too.
    const { store } = await mount();
    act(() => { store.setState({ browserRects: [{ itemId: "b", x: 76, y: 40, width: window.innerWidth - 76, height: window.innerHeight - 40 }] }); });
    await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Run a command/ });
    const reserve = store.getState().toastReserve!;
    expect(reserve).not.toBeNull();
    expect(reserve.x + reserve.width).toBe(window.innerWidth);
    expect(reserve.y + reserve.height).toBe(window.innerHeight);
    act(() => { store.getState().setToastReserve({ x: 0, y: 0, width: 10, height: 10 }); store.getState().setToastReserve(null); });
    expect(store.getState().toastReserve).toEqual(reserve);
  });

  it("gives a grant only Settings can give Not now, Open Settings and Try again", async () => {
    // THE MUTANTS: the grant drawn as a permission, whose Allow would retry with nothing granted and
    // no way to Settings; or Open Settings that answers the request.
    const { api, store } = await mount({ events: { build: [grant("build", "g1")], schema: [] } });
    const front = await within(await screen.findByRole("region", { name: "Waiting on you" })).findByRole("group", { name: /Realm needs Accessibility/ });
    expect(within(front).getAllByRole("button").map((b) => b.textContent)).toEqual(["Not now", "Open Settings", "Try again"]);
    fireEvent.click(within(front).getByRole("button", { name: "Open Settings" }));
    expect(store.getState().settingsPageTab).toBe("computer-use");
    expect(api.calls.filter((c) => c.startsWith("respondPermission"))).toEqual([]);
    fireEvent.click(within(front).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.calls).toContain("respondPermission:build:g1:allow"));
  });

  it("draws nothing with the setting off", async () => {
    // THE MUTANT: a setting that is read and then ignored.
    const { store } = await mount({ popups: false });
    expect(store.getState().approvalPopups).toBe(false);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("region", { name: "Waiting on you" })).toBeNull();
  });
});
