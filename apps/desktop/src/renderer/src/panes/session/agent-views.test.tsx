import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_SOURCE_MAX } from "@realm/contracts";
import { Markdown, renderMarkdown } from "./Markdown";
import { AGENT_VIEWS_PER_MESSAGE } from "./rich/ui-block-md";
import { loadRichLibs } from "./rich/rich-libs";

const call = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ call }) }));
beforeAll(loadRichLibs);
afterEach(cleanup);

const view = (title: string, body: string) => `\`\`\`realm-view title="${title}"\n${body}\n\`\`\`\n`;
const LIVE = '<img id="live" src="x" onerror="1">';

describe("how many views a message draws, and how big (DESIGN rule 15)", () => {
  it("draws the first eight and leaves the ninth as escaped code", async () => {
    const text = Array.from({ length: 9 }, (_, i) => view(`View ${i + 1}`, `<p>${i + 1}</p>${i === 8 ? LIVE : ""}`)).join("\n");
    const { container } = render(<Markdown text={text} />);
    await waitFor(() => expect(container.querySelectorAll("section.agent-view")).toHaveLength(AGENT_VIEWS_PER_MESSAGE));
    const ninth = container.querySelectorAll(".md-block")[8]!;
    expect(ninth.querySelector("section.agent-view")).toBeNull();
    expect(ninth.querySelector(".md-block-reason")?.textContent).toContain("only the first 8 views");
    expect(ninth.querySelector("pre code")?.textContent).toContain(LIVE);
    expect(container.querySelector("#live")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("leaves a body over the limit as code, whole and escaped", async () => {
    const body = LIVE + "x".repeat(AGENT_VIEW_SOURCE_MAX);
    const { container } = render(<Markdown text={view("Big", body)} />);
    await waitFor(() => expect(container.querySelector(".md-block-reason")?.textContent).toContain("longer than"));
    expect(container.querySelector("section.agent-view")).toBeNull();
    expect(container.querySelector("pre code")?.textContent?.replace(/\n$/, "")).toBe(body);
    expect(container.querySelector("#live")).toBeNull();
    expect(call).not.toHaveBeenCalledWith("apps.agentView", expect.objectContaining({ html: body }));
  });
});

describe("everywhere else a view's markup can surface (DESIGN rule 13)", () => {
  it("is escaped code in the html every other surface is built from", () => {
    // Copy, a notebook's page, a document card's preview and search previews all take renderMarkdown's
    // html; none of them parks a block, so the fence stays its code there.
    const html = renderMarkdown(view("Probe", `${LIVE}<script>parent.x=1</script>`));
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("img, script, iframe")).toBeNull();
    expect(doc.querySelector("pre code")?.textContent).toContain(LIVE);
  });
});
