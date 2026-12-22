import { describe, expect, it } from "vitest";
import { renderMarkdown, renderMarkdownWithPaths } from "./Markdown";

const ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const sessionLinks = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>("a[data-session]"));

describe("a bare session address in a message", () => {
  it("is one link to that session, the same as the Markdown link is", () => {
    const bare = parse(renderMarkdownWithPaths(`realm://session/${ID}`));
    const written = parse(renderMarkdownWithPaths(`[Session](realm://session/${ID})`));
    expect(sessionLinks(bare)).toHaveLength(1);
    expect(sessionLinks(bare)[0]!.getAttribute("data-session")).toBe(ID);
    expect(sessionLinks(bare)[0]!.outerHTML).toBe(sessionLinks(written)[0]!.outerHTML);
  });

  it("draws no code chip and leaves no stray `realm:/` text", () => {
    const doc = parse(renderMarkdownWithPaths(`See realm://session/${ID} for the run.`));
    expect(doc.querySelector(".md-path, code")).toBeNull();
    expect(doc.body.textContent).not.toContain("realm:/");
    expect(doc.body.textContent).toContain("See ");
    expect(doc.body.textContent).toContain(" for the run.");
  });

  it.each([")", ".", ",", "!"])("stops before the %s that follows it", (mark) => {
    const doc = parse(renderMarkdownWithPaths(`(the run is realm://session/${ID}${mark} Next.`));
    const [link] = sessionLinks(doc);
    expect(sessionLinks(doc)).toHaveLength(1);
    expect(link!.getAttribute("data-session")).toBe(ID);
    expect(link!.nextSibling?.textContent?.startsWith(mark)).toBe(true);
  });

  it("is also a link when the message is rendered without a checkout to open paths in", () => {
    expect(sessionLinks(parse(renderMarkdown(`Run: realm://session/${ID}`)))).toHaveLength(1);
  });

  it("stays code inside inline code and inside a fence", () => {
    const inline = parse(renderMarkdownWithPaths(`Use \`realm://session/${ID}\` as the address.`));
    expect(sessionLinks(inline)).toHaveLength(0);
    expect(inline.querySelector("code")?.textContent).toBe(`realm://session/${ID}`);
    const fenced = parse(renderMarkdownWithPaths("```\nrealm://session/" + ID + "\n```"));
    expect(sessionLinks(fenced)).toHaveLength(0);
  });

  it("is not linked again inside a link's own label", () => {
    const same = parse(renderMarkdownWithPaths(`[realm://session/${ID}](realm://session/${ID})`));
    expect(sessionLinks(same)).toHaveLength(1);
    expect(same.querySelectorAll("a")).toHaveLength(1);
    const web = parse(renderMarkdownWithPaths(`[see realm://session/${ID} here](https://example.com)`));
    expect(sessionLinks(web)).toHaveLength(0);
    expect(web.querySelectorAll("a")).toHaveLength(1);
    expect(web.querySelector("a")!.textContent).toBe(`see realm://session/${ID} here`);
  });

  it("is left as text when what follows is not a session id", () => {
    expect(parse(renderMarkdown("realm://session/not-an-id")).querySelector("a")).toBeNull();
    expect(parse(renderMarkdown("realm://settings/appearance")).querySelector("a")).toBeNull();
  });
});
