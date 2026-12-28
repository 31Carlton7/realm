import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentView } from "./AgentView";

const urls = vi.hoisted(() => ({ n: 0 }));
const call = vi.hoisted(() => vi.fn(async (method: string) =>
  (method === "apps.agentView" ? { url: `http://0123456789abcdef.agent-view.localhost:1/v/${++urls.n}`, kept: false, ref: null } : {})));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));

// The transcript scrolling, played by hand: the view is near the screen or past NEAR.
const seen = vi.hoisted(() => ({ report: null as ((near: boolean) => void) | null }));
vi.stubGlobal("IntersectionObserver", class {
  constructor(private readonly cb: (entries: { isIntersecting: boolean }[]) => void) {}
  observe() { seen.report = (near) => this.cb([{ isIntersecting: near }]); }
  disconnect() { seen.report = null; }
});
afterEach(() => { cleanup(); call.mockClear(); seen.report = null; });

const scroll = (near: boolean) => act(() => { seen.report?.(near); });
const frameOf = (container: HTMLElement) => container.querySelector("iframe");

const drawn = async (height: number) => {
  const view = render(<AgentView title="Packing list" source="<ul></ul>" onFailed={() => {}} />);
  scroll(true);
  const frame = await waitFor(() => { const f = frameOf(view.container); expect(f).not.toBeNull(); return f!; });
  act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "realm-view:height", height, loaded: true } })); });
  fireEvent.load(frame);
  return { ...view, frame };
};

// What the card takes beyond its head: the frame or its placeholder, and the Show all button under it.
const room = (container: HTMLElement) => {
  const body = container.querySelector<HTMLElement>("iframe, .app-view-loading");
  return { height: body?.style.height, more: container.querySelector(".agent-view-more")?.textContent ?? null };
};

describe("an inline view scrolled away and back", () => {
  it("takes the same room drawn or not, for a tall view, compact and after Show all", async () => {
    const { container, getByRole } = await drawn(1200);
    const compact = room(container);
    expect(compact).toEqual({ height: "400px", more: "Show all" });
    // THE MUTANT: give the placeholder the raw height the page asked for, or drop the button with the frame,
    // and the transcript changes height under the reader when the view is drawn again.
    scroll(false);
    expect(frameOf(container)).toBeNull();
    expect(room(container)).toEqual(compact);

    scroll(true);
    await waitFor(() => expect(frameOf(container)).not.toBeNull());
    fireEvent.click(getByRole("button", { name: "Show all" }));
    const expanded = room(container);
    expect(expanded).toEqual({ height: "800px", more: "Show less" });
    scroll(false);
    expect(frameOf(container)).toBeNull();
    expect(room(container)).toEqual(expanded);
  });

  it("keeps Show all when it comes back", async () => {
    const { container, getByRole } = await drawn(1200);
    fireEvent.click(getByRole("button", { name: "Show all" }));
    scroll(false);
    scroll(true);
    await waitFor(() => expect(frameOf(container)).not.toBeNull());
    // THE MUTANT: keep Show all in the frame, and it is lost with the frame: the view comes back compact.
    expect(room(container)).toEqual({ height: "800px", more: "Show less" });
  });

  it("keeps the quiet line of a view that left, and starts no frame for it", async () => {
    const { container, frame, queryByText } = await drawn(80);
    const LINE = "This view tried to open another page, so Realm stopped it.";
    fireEvent.load(frame);
    expect(queryByText(LINE)).not.toBeNull();
    const asked = call.mock.calls.filter(([m]) => m === "apps.agentView").length;
    // THE MUTANT: let the placeholder win over the quiet line, and a view that left grows to a "Drawing" box off screen.
    scroll(false);
    expect(queryByText(LINE)).not.toBeNull();
    expect(container.querySelector(".app-view-loading")).toBeNull();
    scroll(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(queryByText(LINE)).not.toBeNull();
    expect(call.mock.calls.filter(([m]) => m === "apps.agentView").length).toBe(asked);
  });

  it("draws a view that left again on Show it again, after it went away and came back", async () => {
    const { container, frame, getByRole } = await drawn(80);
    fireEvent.load(frame);
    scroll(false);
    scroll(true);
    // The page it left from is no longer served.
    expect(call).toHaveBeenCalledWith("apps.release", { url: frame.src });
    fireEvent.click(getByRole("button", { name: "Show it again" }));
    const again = await waitFor(() => { const f = frameOf(container); expect(f).not.toBeNull(); return f!; });
    expect(again.src).not.toBe(frame.src);
  });
});
