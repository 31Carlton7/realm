import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_STATE_MAX } from "@realm/contracts";
import { AgentView } from "./AgentView";
import { agentViewReceiver, agentViewSaver } from "./agent-bridge";

const log = vi.hoisted(() => [] as string[]);
const REF = vi.hoisted(() => "01ARZ3NDEKTSV4RRFFQ69G5FAV");
const call = vi.hoisted(() => vi.fn(async (method: string, params?: unknown) => {
  log.push(method === "agentViews.save" ? `save ${JSON.stringify((params as { state: unknown }).state)}` : method);
  if (method === "apps.agentView") return { url: `http://0123456789abcdef.agent-view.localhost:1/v/${log.length}`, kept: false, ref: null };
  if (method === "agentViews.keep") return { ref: REF };
  return { ok: true };
}));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));
const openAgentView = vi.hoisted(() => vi.fn(async () => { log.push("openAgentView"); }));
vi.mock("../../state/store", () => ({
  useAppStoreMaybe: () => ({ subscribe: () => () => {}, getState: () => ({ layout: null, items: [], openAgentView, openItem: vi.fn() }) }),
}));
vi.stubGlobal("IntersectionObserver", undefined);
afterEach(() => { cleanup(); vi.useRealTimers(); log.length = 0; call.mockClear(); });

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
    expect(onState).toHaveBeenCalledWith({ controls: { b: "12" } });
  });

  it("is dropped over the limit, or with anything more in it", () => {
    const onState = vi.fn();
    const receive = agentViewReceiver({ target: () => frame, onHeight: vi.fn(), onState });
    receive({ source: frame, data: { type: "realm-view:state", state: { own: "x".repeat(AGENT_VIEW_STATE_MAX) } } });
    receive({ source: frame, data: { ...state, to: "the agent" } });
    receive({ source: frame, data: { type: "realm-view:state", state: { controls: { b: "1" }, token: "t" } } });
    receive({ source: frame, data: { type: "realm-view:state", state: { controls: { b: { deep: 1 } } } } });
    expect(onState).not.toHaveBeenCalled();
  });
});

describe("saving a view's state", () => {
  it("writes at most twice a second, and always the last", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = agentViewSaver(send, 500);
    for (let i = 0; i < 1000; i++) saver.push({ own: i });
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ own: 999 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("writes what is waiting at once on a flush", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = agentViewSaver(send, 500);
    saver.push({ own: 1 });
    saver.push({ own: 2 });
    await saver.flush();
    expect(send).toHaveBeenLastCalledWith({ own: 2 });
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
    const { post, getByRole, queryByRole, container } = await drawn();
    expect(queryByRole("button", { name: "Start over" })).toBeNull();
    post({ type: "realm-view:state", state: { controls: { b: "9" } } });
    const first = container.querySelector("iframe");
    await act(async () => { fireEvent.click(getByRole("button", { name: "Start over" })); });
    await waitFor(() => expect(container.querySelector("iframe")).not.toBe(first));
    expect(call).toHaveBeenCalledWith("agentViews.clear", place);
    expect(log.lastIndexOf("agentViews.clear")).toBeLessThan(log.lastIndexOf("apps.agentView"));
    expect(queryByRole("button", { name: "Start over" })).toBeNull();
  });
});
