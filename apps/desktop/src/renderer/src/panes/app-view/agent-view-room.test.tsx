import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentView } from "./AgentView";

const urls = vi.hoisted(() => ({ n: 0 }));
const call = vi.hoisted(() => vi.fn(async (method: string) =>
  (method === "apps.agentView" ? { url: `http://0123456789abcdef.agent-view.localhost:1/v/${++urls.n}`, kept: false, ref: null } : {})));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));

// The transcript scrolling, played by hand: the view is near the screen or past NEAR.
// A busy window may hand over several crossings in one call, oldest first.
const seen = vi.hoisted(() => ({ report: null as ((...near: boolean[]) => void) | null }));
vi.stubGlobal("IntersectionObserver", class {
  constructor(private readonly cb: (entries: { isIntersecting: boolean }[]) => void) {}
  observe() { seen.report = (...near) => this.cb(near.map((isIntersecting) => ({ isIntersecting }))); }
  disconnect() { seen.report = null; }
});
afterEach(() => { vi.useRealTimers(); cleanup(); call.mockClear(); seen.report = null; });

const scroll = (...near: boolean[]) => act(() => { seen.report?.(...near); });
const frameOf = (container: HTMLElement) => container.querySelector("iframe");
const nextFrame = (container: HTMLElement, after?: HTMLIFrameElement) =>
  waitFor(() => { const f = frameOf(container); expect(f).not.toBeNull(); expect(f).not.toBe(after); return f!; });
const ask = (frame: HTMLIFrameElement, height: number, loaded?: true) => act(() => {
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "realm-view:height", height, ...(loaded ? { loaded } : {}) } }));
});

const drawn = async (height: number) => {
  const view = render(<AgentView title="Packing list" source="<ul></ul>" onFailed={() => {}} />);
  scroll(true);
  const frame = await nextFrame(view.container);
  ask(frame, height, true);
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

  it("dissolves the ends of a tall view that have more past them, and leaves one that fits alone", async () => {
    const { container, frame } = await drawn(1200);
    expect(frame.hasAttribute("data-dissolve")).toBe(false);
    const say = (more: string) => act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "realm-view:edge", more } }));
    });
    say("end");
    expect(frameOf(container)!.dataset.dissolve).toBe("end");
    say("start");
    expect(frameOf(container)!.dataset.dissolve).toBe("start");
    say("start; x");
    expect(frameOf(container)!.dataset.dissolve).toBe("start");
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

describe("crossings handed over together", () => {
  it("draws the view when the last says near, and takes the frame away when the last says far", async () => {
    const { container } = render(<AgentView title="Packing list" source="<ul></ul>" onFailed={() => {}} />);
    // THE MUTANT: read the first entry, and a view that crossed twice before the call stays undrawn.
    scroll(false, true);
    await nextFrame(container);
    scroll(true, false);
    expect(frameOf(container)).toBeNull();
  });
});

describe("a view drawn again while its page builds itself", () => {
  const height = (container: HTMLElement) => frameOf(container)?.style.height;
  const redrawn = async () => {
    const view = await drawn(300);
    scroll(false);
    scroll(true);
    const frame = await nextFrame(view.container, view.frame);
    vi.useFakeTimers();
    return { ...view, frame };
  };

  it("keeps the room it had while the page grows, and takes taller at once", async () => {
    const { container, frame } = await redrawn();
    // THE MUTANT: follow every height of a fresh page, and the transcript shrinks under the reader.
    ask(frame, 40);
    expect(height(container)).toBe("300px");
    fireEvent.load(frame);
    ask(frame, 120, true);
    for (const h of [180, 240]) {
      act(() => { vi.advanceTimersByTime(300); });
      ask(frame, h);
      expect(height(container)).toBe("300px");
    }
    ask(frame, 360);
    expect(height(container)).toBe("360px");
  });

  it("ends at a shorter height once the loaded page has gone quiet", async () => {
    const { container, frame } = await redrawn();
    fireEvent.load(frame);
    ask(frame, 100, true);
    act(() => { vi.advanceTimersByTime(499); });
    expect(height(container)).toBe("300px");
    act(() => { vi.advanceTimersByTime(1); });
    expect(height(container)).toBe("100px");
    // Settled, it follows the page again.
    ask(frame, 90);
    expect(height(container)).toBe("90px");
  });

  it("ends at the page's height 3 s after its load when it never goes quiet", async () => {
    const { container, frame } = await redrawn();
    fireEvent.load(frame);
    ask(frame, 100, true);
    for (let t = 400; t < 3000; t += 400) {
      act(() => { vi.advanceTimersByTime(400); });
      ask(frame, 100 + t / 100);
    }
    act(() => { vi.advanceTimersByTime(199); });
    expect(height(container)).toBe("300px");
    act(() => { vi.advanceTimersByTime(1); });
    expect(height(container)).toBe("128px");
  });

  it("follows the page on a first draw", async () => {
    const { container, frame } = await drawn(300);
    ask(frame, 120);
    expect(height(container)).toBe("120px");
  });
});

describe("a reply's view drawn again", () => {
  const place = { sessionId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", viewId: "budget" };
  it("starts at the height its page last asked for, not the first height", async () => {
    const first = render(<AgentView title="Trip budget" source="<p></p>" onFailed={() => {}} place={place} />);
    scroll(true);
    const frame = await nextFrame(first.container);
    ask(frame, 300, true);
    first.unmount();
    // THE MUTANT: keep the height only in the view's own state, and a rebuilt reply starts at 160 and grows
    // under a reader who is aiming at its head.
    const again = render(<AgentView title="Trip budget" source="<p></p>" onFailed={() => {}} place={place} />);
    expect(room(again.container).height).toBe("300px");
    again.unmount();
    const other = render(<AgentView title="Trip budget" source="<p></p>" onFailed={() => {}} place={{ ...place, viewId: "other" }} />);
    expect(room(other.container).height).toBe("160px");
  });
});
