import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_THEME_MESSAGE } from "@realm/contracts";
import { AgentView } from "./AgentView";

const call = vi.hoisted(() => vi.fn(async (method: string) => (method === "apps.agentView" ? { url: "http://0123456789abcdef.agent-view.localhost:1/v/x" } : {})));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));
const fonts = vi.hoisted(() => ({ key: "Inter", list: [{ family: "Inter", weight: "100 900", style: "normal", data: new ArrayBuffer(4) }] }));
vi.mock("./agent-view-fonts", () => ({ agentViewFontsKey: () => fonts.key, agentViewFonts: async () => fonts.list }));
// Without an IntersectionObserver the view counts as near the screen and starts at once.
vi.stubGlobal("IntersectionObserver", undefined);
afterEach(() => { cleanup(); vi.useRealTimers(); document.documentElement.removeAttribute("data-mode"); });

describe("an agent view's theme", () => {
  it("is told the theme as it stands when its page loads, so a change before then is not lost", async () => {
    document.documentElement.setAttribute("data-mode", "dark");
    const { container } = render(<AgentView title="Budget" source="<p>hi</p>" onFailed={() => {}} />);
    const frame = await waitFor(() => { const f = container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    expect(call).toHaveBeenCalledWith("apps.agentView", expect.objectContaining({ theme: expect.objectContaining({ mode: "dark" }) }));
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    // The face changes while the page is still on its way, then the page loads.
    document.documentElement.setAttribute("data-mode", "light");
    post.mockClear();
    fireEvent.load(frame);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: AGENT_VIEW_THEME_MESSAGE, mode: "light" }), "*");
  });
});

describe("an agent view's fonts", () => {
  it("are handed to the page when it first speaks, once, and again when the person picks another family", async () => {
    const { container } = render(<AgentView title="Budget" source="<p>hi</p>" onFailed={() => {}} />);
    const frame = await waitFor(() => { const f = container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    const withFonts = () => post.mock.calls.filter(([m]) => (m as { fonts?: unknown }).fonts);
    // Its first height comes before its load: the faces go then, so it is never drawn in the fallback.
    window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "realm-view:height", height: 80 } }));
    await waitFor(() => expect(withFonts()).toHaveLength(1));
    expect(withFonts()[0]![0]).toEqual(expect.objectContaining({ type: AGENT_VIEW_THEME_MESSAGE, fonts: fonts.list }));
    fireEvent.load(frame);
    window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "realm-view:height", height: 90 } }));
    await new Promise((r) => setTimeout(r, 0));
    // THE MUTANT: send the faces with every theme message and each resize copies a megabyte into every view.
    expect(withFonts()).toHaveLength(1);
    fonts.key = "Lora";
    document.documentElement.setAttribute("data-mode", "light");
    await waitFor(() => expect(withFonts()).toHaveLength(2));
    fonts.key = "Inter";
  });
});

describe("an agent view that leaves its page", () => {
  it("is taken away on the frame's second load, with a quiet line, and Show it again draws it anew", async () => {
    const { container, getByRole, queryByText } = render(<AgentView title="Budget" source="<p>hi</p>" onFailed={() => {}} />);
    const first = await waitFor(() => { const f = container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    fireEvent.load(first);
    expect(container.querySelector("iframe")).toBe(first);
    // THE MUTANT: count no loads and the refused navigation's error page stays in the card as a white box.
    fireEvent.load(first);
    expect(container.querySelector("iframe")).toBeNull();
    expect(queryByText("This view tried to open another page, so Realm stopped it.")).not.toBeNull();
    fireEvent.click(getByRole("button", { name: "Show it again" }));
    const again = await waitFor(() => { const f = container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    expect(again).not.toBe(first);
    // A fresh frame counts its own loads: its first is the view's document again, not a second leave.
    fireEvent.load(again);
    expect(container.querySelector("iframe")).toBe(again);
  });
});

describe("an agent view that leaves before its own page has loaded", () => {
  const LINE = "This view tried to open another page, so Realm stopped it.";
  const drawn = async () => {
    const view = render(<AgentView title="Fares" source="<p>hi</p>" onFailed={() => {}} />);
    const frame = await waitFor(() => { const f = view.container.querySelector("iframe"); expect(f).not.toBeNull(); return f!; });
    vi.useFakeTimers();
    const post = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data })); });
    return { ...view, frame, post };
  };

  it("is taken away when the frame's first load comes with no mark from the page, height or not", async () => {
    // The page committed and sent its height, then left before its load: the frame's first load is the error page's.
    const { container, frame, post, queryByText } = await drawn();
    post({ type: "realm-view:height", height: 80 });
    fireEvent.load(frame);
    act(() => { vi.advanceTimersByTime(999); });
    expect(container.querySelector("iframe")).toBe(frame);
    // THE MUTANT: count loads alone, or take any height as the mark, and the error page stays as a white box.
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelector("iframe")).toBeNull();
    expect(queryByText(LINE)).not.toBeNull();
  });

  it("stays when the page marks its own load, before or just after the frame's", async () => {
    for (const markFirst of [true, false]) {
      const { container, frame, post, unmount } = await drawn();
      if (markFirst) post({ type: "realm-view:height", height: 80, loaded: true });
      fireEvent.load(frame);
      if (!markFirst) { act(() => { vi.advanceTimersByTime(500); }); post({ type: "realm-view:height", height: 80, loaded: true }); }
      act(() => { vi.advanceTimersByTime(5000); });
      expect(container.querySelector("iframe"), `mark first: ${markFirst}`).toBe(frame);
      unmount();
      vi.useRealTimers();
    }
  });

  it("does not take the mark from another window", async () => {
    const { container, frame } = await drawn();
    act(() => { window.dispatchEvent(new MessageEvent("message", { source: window, data: { type: "realm-view:height", height: 80, loaded: true } })); });
    fireEvent.load(frame);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(container.querySelector("iframe")).toBeNull();
  });
});
