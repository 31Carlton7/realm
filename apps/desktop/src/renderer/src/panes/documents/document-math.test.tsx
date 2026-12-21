import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { docSchema, parseMarkdown, serializeMarkdown } from "./markdown-model";
import { RichTextEditor } from "./RichTextEditor";
import { loadRichLibs } from "../session/rich/rich-libs";

afterEach(cleanup);

const FIXTURE = [
  "# Secant method",
  "",
  "Given $x_0$ and $x_1$, iterate \\(x_{n+1}\\) until it settles.",
  "",
  "$$x_{n+1} = x_n - f(x_n)\\frac{x_n - x_{n-1}}{f(x_n) - f(x_{n-1})}$$",
  "",
  "$$",
  "e_{n+1} \\approx C e_n e_{n-1}",
  "$$",
  "",
  "\\[",
  "\\lim_{n\\to\\infty} \\frac{|e_{n+1}|}{|e_n|^{\\varphi}} = C",
  "\\]",
  "",
  "| Step | Estimate |",
  "| --- | --- |",
  "| 1 | $x_1 = 2$ |",
  "| 2 | $x_2 \\approx 1.5$ |",
  "",
  "Written \\$x$ is two dollar signs, and $5 and $10 are prices.",
  "",
].join("\n");

function mathNodes(doc: ProseNode): { type: string; tex: string }[] {
  const found: { type: string; tex: string }[] = [];
  doc.descendants((node) => {
    if (node.type.name === "mathInline" || node.type.name === "mathBlock") found.push({ type: node.type.name, tex: node.attrs.tex as string });
  });
  return found;
}

describe("TeX in a Markdown document", () => {
  it("reads inline, display, multi-line display and table-cell formulas as math", () => {
    expect(mathNodes(parseMarkdown(FIXTURE))).toEqual([
      { type: "mathInline", tex: "x_0" },
      { type: "mathInline", tex: "x_1" },
      { type: "mathInline", tex: "x_{n+1}" },
      { type: "mathBlock", tex: "x_{n+1} = x_n - f(x_n)\\frac{x_n - x_{n-1}}{f(x_n) - f(x_{n-1})}" },
      { type: "mathBlock", tex: "e_{n+1} \\approx C e_n e_{n-1}" },
      { type: "mathBlock", tex: "\\lim_{n\\to\\infty} \\frac{|e_{n+1}|}{|e_n|^{\\varphi}} = C" },
      { type: "mathInline", tex: "x_1 = 2" },
      { type: "mathInline", tex: "x_2 \\approx 1.5" },
    ]);
  });

  it("reads a formula that interrupts a paragraph", () => {
    expect(mathNodes(parseMarkdown("The update is\n$$x = y$$\n"))).toEqual([{ type: "mathBlock", tex: "x = y" }]);
  });

  it("reads display math inside a sentence, a bare environment and a math fence, and writes each back as it was", () => {
    const text = "Sum $$x^2$$ and \\[y_1\\] here.\n\n\\begin{align}\na &= b\n\\end{align}\n\n```math\n\\int x\\,dx\n```\n";
    const doc = parseMarkdown(text);
    expect(mathNodes(doc)).toEqual([
      { type: "mathInline", tex: "x^2" },
      { type: "mathInline", tex: "y_1" },
      { type: "mathBlock", tex: "\\begin{align}\na &= b\n\\end{align}" },
      { type: "mathBlock", tex: "\\int x\\,dx" },
    ]);
    expect(serializeMarkdown(doc)).toBe(text);
  });

  it("leaves bracketed text with no TeX in it, a mismatched environment and a latex fence alone", () => {
    const doc = parseMarkdown("See \\[1\\] and \\[sic\\].\n\n\\begin{align}\na\n\\end{equation}\n\n```latex\n\\int x\n```\n");
    expect(mathNodes(doc)).toEqual([]);
    expect(doc.firstChild?.textContent).toBe("See [1] and [sic].");
    expect(mathNodes(parseMarkdown("Open with $$a+b\nand close on the next line: c$$ later\n"))).toEqual([]);
  });

  it("leaves an escaped dollar and prices as text", () => {
    const doc = parseMarkdown("It costs \\$4, or $5 and $10 later.\n");
    expect(mathNodes(doc)).toEqual([]);
    expect(doc.textContent).toBe("It costs $4, or $5 and $10 later.");
  });

  it("writes every formula back byte for byte when each block is rebuilt by an edit", () => {
    const parsed = parseMarkdown(FIXTURE);
    const rebuilt: ProseNode[] = [];
    parsed.forEach((child) => rebuilt.push(child.type.create(child.attrs, child.content, child.marks)));
    expect(serializeMarkdown(docSchema.topNodeType.create(null, rebuilt))).toBe(FIXTURE);
  });

  it("escapes a dollar sign typed as text only where it would read back as a formula", () => {
    const paragraph = docSchema.nodes.paragraph!.create(null, docSchema.text("Type $x$ for math, $5 for a price."));
    const out = serializeMarkdown(docSchema.topNodeType.create(null, [paragraph]));
    expect(out).toBe("Type \\$x$ for math, $5 for a price.\n");
    expect(mathNodes(parseMarkdown(out))).toEqual([]);
  });

  it("draws the formulas with KaTeX in the rich view", async () => {
    await loadRichLibs();
    render(<RichTextEditor text={"Inline $x^2$ here.\n\n$$\\int_0^1 x\\,dx$$\n"} onChange={() => {}} />);
    const surface = await screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
    await waitFor(() => expect(surface.querySelectorAll(".katex")).toHaveLength(2));
    expect(surface.querySelector(".math-display .katex-display")).not.toBeNull();
  });

  it("sets display math written inside a sentence on a row of its own in the rich view", async () => {
    await loadRichLibs();
    render(<RichTextEditor text={"The total is $$x^2+1$$ here.\n"} onChange={() => {}} />);
    const surface = await screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
    await waitFor(() => expect(surface.querySelector("p .math-display .katex-display")).not.toBeNull());
  });
});
