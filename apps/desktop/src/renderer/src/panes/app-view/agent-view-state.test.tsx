import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_STATE_MAX } from "@realm/contracts";
import { AgentView } from "./AgentView";
import { agentViewReceiver, agentViewSaver } from "./agent-bridge";

const log = vi.hoisted(() => [] as string[]);
const server = vi.hoisted(() => ({ refuse: false, clearing: null as Promise<void> | null, clearFails: false, kept: false }));
const REF = vi.hoisted(() => "01ARZ3NDEKTSV4RRFFQ69G5FAV");
const call = vi.hoisted(() => vi.fn(async (method: string, params?: unknown) => {
  log.push(method === "agentViews.save" ? `save ${JSON.stringify((params as { state: unknown }).state)}` : method);
  if (method === "apps.agentView") return { url: `http://0123456789abcdef.agent-view.localhost:1/v/${log.length}`, kept: server.kept, ref: null };
  if (method === "agentViews.keep") return { ref: REF };
  if (method === "agentViews.save") { if (!server.refuse) server.kept = true; return { ok: !server.refuse }; }
  if (method === "agentViews.clear") {
    if (server.clearing) await server.clearing;
    if (server.clearFails) throw new Error("the server refused the clear");
    server.kept = false;
  }
  return { ok: true };
}));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));
const openAgentView = vi.hoisted(() => vi.fn(async () => { log.push("openAgentView"); }));
vi.mock("../../state/store", () => ({
  useAppStoreMaybe: () => ({ subscribe: () => () => {}, getState: () => ({ layout: null, items: [], openAgentView, openItem: vi.fn() }) }),
}));
vi.stubGlobal("IntersectionObserver", undefined);
afterEach(() => { cleanup(); vi.useRealTimers(); log.length = 0; call.mockClear(); server.refuse = false; server.clearing = null; server.clearFails = false; server.kept = false; });

describe("the state a view hands Realm (bridge)", () => {
  const frame = {} as Window;
  const other = {} as Window;
  const state = { type: "realm-view:state", state: { controls: { b: "12" } } };

  it("is heard from the view's own frame only", () => {
    const onState = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight: vi.fn(), onState });
    // THE MUTANT: take the state from any window, and one view writes another's.
    receive({ source: other, data: state });
    expect(onState).not.toHaveBeenCalled();
    receive({ source: frame, data: state });
    expect(onState).toHaveBeenCalledWith(state);
  });

  it("is handed on unread, however often it comes", () => {
    const reads = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight: vi.fn(), onState: vi.fn() });
    // THE MUTANT: hold each message to the schema on arrival, and a flood of 10 MB states is read in full each time.
    for (let i = 0; i < 100; i++) receive({ source: frame, data: { type: "realm-view:state", get state() { reads(); return { own: i }; } } });
    expect(reads).not.toHaveBeenCalled();
  });
});

const msg = (state: unknown) => ({ type: "realm-view:state", state });

describe("saving a view's state", () => {
  it("drops a state over the limit, or with anything more in it, and keeps the last good one", async () => {
    const send = vi.fn(async () => true);
    const saver = agentViewSaver(send, undefined, 500);
    for (const bad of [msg({ own: "x".repeat(AGENT_VIEW_STATE_MAX) }), { ...msg({ controls: { b: "12" } }), to: "the agent" },
      msg({ controls: { b: "1" }, token: "t" }), msg({ controls: { b: { deep: 1 } } })]) {
      saver.push(bad);
      await saver.flush();
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("holds only the newest message, and reads it when it writes", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => true);
    const saver = agentViewSaver(send, undefined, 500);
    saver.push(msg({ own: 0 }));
    const reads = vi.fn();
    // THE MUTANT: read every message on arrival, and a view posting large states keeps Realm's window busy.
    for (let i = 1; i < 1000; i++) saver.push({ type: "realm-view:state", get state() { reads(); return { own: i }; } });
    expect(reads).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith({ own: 999 });
  });

  it("writes at most twice a second, and always the last", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => true);
    const saver = agentViewSaver(send, undefined, 500);
    for (let i = 0; i < 1000; i++) saver.push(msg({ own: i }));
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ own: 999 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("writes what is waiting at once on a flush", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => true);
    const saver = agentViewSaver(send, undefined, 500);
    saver.push(msg({ own: 1 }));
    saver.push(msg({ own: 2 }));
    await saver.flush();
    expect(send).toHaveBeenLastCalledWith({ own: 2 });
  });

  it("sends the last change at once when the window goes, not behind a write under way", async () => {
    let answer: (ok: boolean) => void = () => {};
    const send = vi.fn((_state: unknown) => new Promise<boolean>((res) => { answer = res; }));
    const saver = agentViewSaver(send, undefined, 500);
    saver.push(msg({ own: 1 }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    saver.push(msg({ own: 2 }));
    // THE MUTANT: flush(true) queued behind the first write, which never answers before the page is gone.
    void saver.flush(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ own: 2 });
    answer(true);
  });
});

const place = { sessionId: "s1", viewId: "msg_1:0:00000000" };
const drawn = async () => {
  const view = render(<AgentView title="Tip" source="<input id=b>" onFailed={() => {}} place={place} />);
  const frame = await waitFor(() => { const f = view.container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
  const post = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data })); });
  return { ...view, frame, post };
};

describe("a view in a reply of a session", () => {
  it("writes its last change before its tab is asked for", async () => {
    const { post, getByRole } = await drawn();
    post({ type: "realm-view:state", state: { controls: { b: "1" } } });
    post({ type: "realm-view:state", state: { controls: { b: "2" } } });
    post({ type: "realm-view:state", state: { controls: { b: "3" } } });
    await act(async () => { fireEvent.click(getByRole("button", { name: "Open in a tab" })); });
    await waitFor(() => expect(openAgentView).toHaveBeenCalledWith(place.sessionId, REF, "Tip"));
    // THE MUTANT: open the tab without the flush, and the tab draws the view without its last change.
    expect(log.indexOf('save {"controls":{"b":"3"}}')).toBeGreaterThan(-1);
    expect(log.indexOf('save {"controls":{"b":"3"}}')).toBeLessThan(log.indexOf("openAgentView"));
  });

  it("is asked for with its place, so Realm serves its own state into it", async () => {
    await drawn();
    expect(call).toHaveBeenCalledWith("apps.agentView", expect.objectContaining({ place }));
  });

  it("offers Start over once it has state, which clears it and draws the view anew", async () => {
    const { post, findByRole, queryByRole, container } = await drawn();
    expect(queryByRole("button", { name: "Start over" })).toBeNull();
    post({ type: "realm-view:state", state: { controls: { b: "9" } } });
    const first = container.querySelector("iframe");
    const again = await findByRole("button", { name: "Start over" });
    await act(async () => { fireEvent.click(again); });
    await waitFor(() => expect(container.querySelector("iframe")).not.toBe(first));
    expect(call).toHaveBeenCalledWith("agentViews.clear", place);
    expect(log.lastIndexOf("agentViews.clear")).toBeLessThan(log.lastIndexOf("apps.agentView"));
    expect(queryByRole("button", { name: "Start over" })).toBeNull();
  });

  it("shows no Start over for a save the server refused", async () => {
    server.refuse = true;
    const { post, queryByRole } = await drawn();
    post({ type: "realm-view:state", state: { controls: { b: "9" } } });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(log).toContain('save {"controls":{"b":"9"}}');
    // THE MUTANT: count a state as kept when it is posted, and Start over offers to clear nothing.
    expect(queryByRole("button", { name: "Start over" })).toBeNull();
  });

  it("draws the view again when the server refuses the clear, and keeps Start over", async () => {
    const { post, findByRole, container } = await drawn();
    post({ type: "realm-view:state", state: { controls: { b: "9" } } });
    const first = container.querySelector("iframe");
    const again = await findByRole("button", { name: "Start over" });
    server.clearFails = true;
    await act(async () => { fireEvent.click(again); });
    // THE MUTANT: await the clear before drawing again, and a refused clear leaves "Drawing..." for good.
    await waitFor(() => expect(container.querySelector("iframe")).not.toBe(first));
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(await findByRole("button", { name: "Start over" })).toBeTruthy();
  });

  it("lets no save of the old frame land after Start over clears", async () => {
    const { post, findByRole } = await drawn();
    post({ type: "realm-view:state", state: { controls: { b: "9" } } });
    let release = () => {};
    server.clearing = new Promise<void>((r) => { release = r; });
    const again = await findByRole("button", { name: "Start over" });
    await act(async () => { fireEvent.click(again); });
    // The old frame posts again while the clear is on its way.
    post({ type: "realm-view:state", state: { controls: { b: "10" } } });
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    // THE MUTANT: clear while the old frame still runs, and its next save puts the state back.
    expect(log.slice(log.lastIndexOf("agentViews.clear")).some((l) => l.startsWith("save"))).toBe(false);
  });

  it("writes what is waiting when the window goes", async () => {
    const { post } = await drawn();
    post({ type: "realm-view:state", state: { controls: { b: "1" } } });
    // Within the half second, so this one waits.
    post({ type: "realm-view:state", state: { controls: { b: "2" } } });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(log).not.toContain('save {"controls":{"b":"2"}}');
    // THE MUTANT: write only when the frame unmounts, and a change just before quitting is lost.
    await act(async () => { window.dispatchEvent(new Event("pagehide")); await new Promise((r) => setTimeout(r, 20)); });
    expect(log).toContain('save {"controls":{"b":"2"}}');
  });
});
