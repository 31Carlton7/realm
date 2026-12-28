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
