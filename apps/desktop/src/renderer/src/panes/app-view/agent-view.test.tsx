import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_THEME_MESSAGE } from "@realm/contracts";
import { AgentView } from "./AgentView";

const call = vi.hoisted(() => vi.fn(async (method: string) => (method === "apps.agentView" ? { url: "http://0123456789abcdef.agent-view.localhost:1/v/x" } : {})));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));
// Without an IntersectionObserver the view counts as near the screen and starts at once.
vi.stubGlobal("IntersectionObserver", undefined);
afterEach(() => { cleanup(); document.documentElement.removeAttribute("data-mode"); });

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
    const again = container.querySelector("iframe");
    expect(again).not.toBeNull();
    expect(again).not.toBe(first);
    // A fresh frame counts its own loads: its first is the view's document again, not a second leave.
    fireEvent.load(again!);
    expect(container.querySelector("iframe")).toBe(again);
  });
});
