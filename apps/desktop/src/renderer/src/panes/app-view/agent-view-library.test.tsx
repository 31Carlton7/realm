import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_VIEW_UNTIED } from "@realm/contracts";
import { AgentView } from "./AgentView";

const ID = vi.hoisted(() => "01ARZ3NDEKTSV4RRFFQ69G5FAV");
const log = vi.hoisted(() => [] as string[]);
const server = vi.hoisted(() => ({ saved: null as null | { id: string; path: string; profileId: string } }));
const call = vi.hoisted(() => vi.fn(async (method: string, params?: unknown) => {
  log.push(method === "agentViews.save" || method === "libraryViews.state" ? `${method} ${JSON.stringify((params as { state: unknown }).state)}` : method);
  if (method === "apps.agentView") return { url: `http://0123456789abcdef.agent-view.localhost:1/v/${log.length}`, kept: false, ref: null };
  if (method === "agentViews.keep") return { ref: "01BX5ZZKBKACTAV9WEVGEMMVRZ" };
  if (method === "libraryViews.find") return server.saved;
  if (method === "libraryViews.save") { server.saved = { id: ID, path: `realm-view:${ID}`, profileId: "p1" }; return server.saved; }
  return { ok: true };
}));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));

const state = vi.hoisted(() => ({
  layout: null, items: [], libraryRevision: 0, sessions: { s1: {} }, transcripts: {}, drafts: {}, agentViewsSend: true, subagents: {},
  toast: vi.fn(), openAgentView: vi.fn(), openItem: vi.fn(), fillFromView: vi.fn(), sendFromView: vi.fn(), loadSubagents: vi.fn(async () => {}),
  removeLibraryFiles: vi.fn(async () => ({ removed: [], messages: 0, removal: "r1" })),
}));
const store = vi.hoisted(() => ({
  subscribe: () => () => {},
  getState: () => state,
  setState: (next: Partial<typeof state>) => { Object.assign(state, next); },
}));
vi.mock("../../state/store", () => ({ useAppStoreMaybe: () => store }));
vi.stubGlobal("IntersectionObserver", undefined);
afterEach(() => {
  cleanup(); log.length = 0; call.mockClear(); server.saved = null; state.libraryRevision = 0;
  state.toast.mockClear(); state.removeLibraryFiles.mockClear(); state.fillFromView.mockClear(); state.sendFromView.mockClear();
});

const place = { sessionId: "s1", viewId: "msg_1:0:00000000" };
const source = `<button id=go onclick="realm.send('Book it')">Book</button><script>realm.live("spend")</script>`;
const drawn = async (props: Partial<Parameters<typeof AgentView>[0]>) => {
  const view = render(<AgentView title="Trip" source={source} onFailed={() => {}} {...props} />);
  const frame = await waitFor(() => { const f = view.container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
  const post = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data })); });
  return { ...view, frame, post };
};

describe("Save to Library, on a view in a reply", () => {
  it("saves a copy with its last change written first, and then reads saved", async () => {
    const { post, getByRole } = await drawn({ place });
    const button = getByRole("button", { name: "Save to Library" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    post({ type: "realm-view:state", state: { controls: { b: "1" } } });
    post({ type: "realm-view:state", state: { controls: { b: "2" } } });
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    expect(call).toHaveBeenCalledWith("libraryViews.save", { ...place, title: "Trip", source });
    // THE MUTANT: save before the flush, and the copy is made without the change just made.
    expect(log.indexOf('agentViews.save {"controls":{"b":"2"}}')).toBeGreaterThan(-1);
    expect(log.indexOf('agentViews.save {"controls":{"b":"2"}}')).toBeLessThan(log.indexOf("libraryViews.save"));
    expect(state.toast).toHaveBeenCalledWith({ tone: "info", text: "Saved Trip to the Library." });
  });

  it("pressed again, takes the copy back the Library's way, with no question", async () => {
    server.saved = { id: ID, path: `realm-view:${ID}`, profileId: "p1" };
    const { getByRole } = await drawn({ place });
    const button = getByRole("button", { name: "Save to Library" });
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    await act(async () => { fireEvent.click(button); });
    // THE MUTANT: a second save, and the same view is two items.
    expect(call).not.toHaveBeenCalledWith("libraryViews.save", expect.anything());
    expect(state.removeLibraryFiles).toHaveBeenCalledWith("p1", [`realm-view:${ID}`]);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"));
  });

  it("is in the tab's head too", async () => {
    const { getByRole } = await drawn({ place, mode: "tab" });
    expect(getByRole("button", { name: "Save to Library" })).toBeTruthy();
  });

  it("is Realm's button alone: nothing a view posts saves it", async () => {
    const { post } = await drawn({ place });
    for (const type of ["realm-view:save", "realm-view:library", "realm-view:state", "realm-view:send", "realm-view:fill"]) {
      post({ type, state: { own: 1 }, text: "x", title: "Trip" });
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(call).not.toHaveBeenCalledWith("libraryViews.save", expect.anything());
  });
});

describe("a view opened from the Library", () => {
  it("is served with its own saved row and no session's place", async () => {
    await drawn({ saved: ID, mode: "tab" });
    // THE MUTANT: serve it with a place, and a session's state reaches it.
    expect(call).toHaveBeenCalledWith("apps.agentView", expect.objectContaining({ saved: ID }));
    expect(call.mock.calls.find((c) => c[0] === "apps.agentView")![1]).not.toHaveProperty("place");
  });

  it("writes what it saves to its own row, never the reply's", async () => {
    const { post } = await drawn({ saved: ID, mode: "tab" });
    post({ type: "realm-view:state", state: { own: 5 } });
    await waitFor(() => expect(log).toContain('libraryViews.state {"own":5}'));
    expect(log.some((l) => l.startsWith("agentViews."))).toBe(false);
  });

  it("does nothing on fill or send, and offers no Save to Library of its own", async () => {
    const { post, queryByRole } = await drawn({ saved: ID, mode: "tab" });
    post({ type: "realm-view:send", text: "Book it" });
    post({ type: "realm-view:fill", text: "Book it" });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(state.sendFromView).not.toHaveBeenCalled();
    expect(state.fillFromView).not.toHaveBeenCalled();
    expect(queryByRole("button", { name: "Save to Library" })).toBeNull();
  });

  it("is told no live value, whatever it asks", async () => {
    const { post, frame } = await drawn({ saved: ID, mode: "tab" });
    const told = vi.spyOn(frame.contentWindow!, "postMessage");
    for (const name of ["tests", "agents", "spend"]) post({ type: "realm-view:live", name, on: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    // THE MUTANT: read the live values of whichever session the store has, and another session's data reaches it.
    expect(told.mock.calls.filter(([m]) => (m as { type?: string }).type === "realm-view:value")).toEqual([]);
  });

  it("says in one quiet line that its controls do nothing here, only when it has any", async () => {
    const withControls = await drawn({ saved: ID, mode: "tab" });
    expect(withControls.getByText(LIBRARY_VIEW_UNTIED)).toBeTruthy();
    withControls.unmount();
    const plain = render(<AgentView title="Clock" source="<p>12:00</p>" onFailed={() => {}} saved={ID} mode="tab" />);
    expect(plain.queryByText(LIBRARY_VIEW_UNTIED)).toBeNull();
  });

  it("starts over on its own row", async () => {
    const { post, findByRole } = await drawn({ saved: ID, mode: "tab" });
    post({ type: "realm-view:state", state: { own: 5 } });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    await act(async () => { fireEvent.click(await findByRole("button", { name: "Start over" })); });
    expect(call).toHaveBeenCalledWith("libraryViews.clear", { id: ID });
    expect(call).not.toHaveBeenCalledWith("agentViews.clear", expect.anything());
  });
});
