import { beforeAll, describe, expect, it } from "vitest";
import { renderMarkdown } from "./Markdown";
import { loadRichLibs } from "./rich/rich-libs";

// KaTeX and highlight.js load after boot in the app; these cases are about what they draw.
beforeAll(loadRichLibs);

/** Plan 24 W1: what assistant prose renders as beyond paragraphs — highlighted code, TeX, GitHub
 *  admonitions, task lists. Every one of these is markup the model produced, so each case also has
 *  to still come out the far side of DOMPurify. */

const html = (md: string) => renderMarkdown(md);
const paragraph = (md: string): HTMLParagraphElement => {
  const host = document.createElement("div");
  host.innerHTML = html(md);
  const p = host.querySelector("p");
  if (!p) throw new Error(`no paragraph in ${host.innerHTML}`);
  return p;
};

describe("syntax highlighting", () => {
  it("tokenises a fence whose language it knows", () => {
    const out = html("```ts\nconst a = 1;\n```");
    expect(out).toContain('class="hljs-keyword"');
    expect(out).toContain("const");
  });

  it("maps the labels agents actually write onto the grammar that handles them", () => {
    expect(html("```tsx\nconst a = <div />;\n```")).toContain("hljs-");
    expect(html("```sh\nls -la\n```")).toContain("hljs-");
    expect(html("```py\nimport os\n```")).toContain("hljs-");
  });

  it("leaves an unlabelled or unknown fence alone rather than guessing at its language", () => {
    // A wrong guess reads as a different language and the reader cannot tell it was a guess.
    expect(html("```\nplain text\n```")).not.toContain("hljs-");
    expect(html("```wat\nplain text\n```")).not.toContain("hljs-");
  });

  it("still escapes what it highlights", () => {
    const out = html("```ts\nconst a = '<img src=x onerror=alert(1)>';\n```");
    // The head's logo is the block's one picture; the code's own tag stays text.
    const pre = new DOMParser().parseFromString(out, "text/html").querySelector("pre")!;
    expect(pre.querySelector("img")).toBeNull();
    expect(out).not.toContain("onerror=alert(1)>");
    expect(out).toContain("&lt;img");
  });

});

describe("math", () => {
  it("sets display TeX in its own scrolling row", () => {
    const out = html("$$\\int_0^1 x^2\\,dx$$");
    expect(out).toContain('class="math-display"');
    expect(out).toContain("katex");
  });

  it("sets inline TeX in the flow of the sentence", () => {
    const out = html("the value of $x^2$ here");
    expect(out).toContain("katex");
    expect(out).not.toContain("math-display");
  });

  it("accepts the LaTeX bracket delimiters too", () => {
    expect(html("\\(a+b\\)")).toContain("katex");
    expect(html("\\[a+b\\]")).toContain("math-display");
  });

  it("keeps KaTeX's MathML through the sanitizer, so the expression stays selectable and readable", () => {
    // The html profile alone strips <math>, which takes the accessible half of every formula with it.
    expect(html("$x^2$")).toContain("<math");
  });

  it("leaves ordinary dollar signs alone", () => {
    // Prices and shell variables are far more common in a transcript than inline TeX, and one
    // greedy `$…$` match swallows the sentence between them.
    expect(html("it costs $5 and sells for $9")).not.toContain("katex");
    expect(html("echo $HOME and $PATH")).not.toContain("katex");
    expect(html("a $ b $ c")).not.toContain("katex");
    expect(html("a range of $5-$10")).not.toContain("katex");
  });

  it("never reads inside a code span or a fence as math", () => {
    expect(html("`$x^2$`")).not.toContain("katex");
    expect(html("```sh\necho $A $B\n```")).not.toContain("katex");
  });

  it("sets `$$…$$` and `\\[…\\]` written inside a sentence as display math, keeping the sentence", () => {
    for (const md of ["The total is $$x^2+1$$ here.", "so \\[x^2+1\\] holds here."]) {
      const p = paragraph(md);
      expect(p.querySelector(".math-display .katex-display")).not.toBeNull();
      expect(p.textContent).toContain("here.");
      expect(p.textContent).not.toContain("[x^2+1]");
    }
  });

  it("sets a formula that opens a line with text after it as display math, then the text", () => {
    for (const md of ["$$x$$ and more", "\\[x^2\\] and more", "Before it\n$$x$$ and more"]) {
      const p = paragraph(md);
      expect(p.querySelector(".math-display .katex-display")).not.toBeNull();
      expect(p.textContent).toContain("and more");
    }
  });

  it("leaves bracketed text that is not TeX as the brackets it was written as", () => {
    // Escaped brackets mark a citation or an editor's note far more often than a formula.
    for (const [md, text] of [["see \\[1\\] and \\[sic\\]", "see [1] and [sic]"], ["\\[1\\] first", "[1] first"]]) {
      const out = html(md!);
      expect(out).not.toContain("katex");
      expect(paragraph(md!).textContent).toBe(text);
    }
  });

  it("leaves a `$$` with no closer on its line, and the shell's `$$`, as text", () => {
    expect(html("costs $$5 to start\nand $$ more")).not.toContain("katex");
    expect(html("Open with $$a+b\nand close on the next line: c$$ later")).not.toContain("katex");
    expect(html("kill $$ or wait $$ later")).not.toContain("katex");
    expect(html("from $$5 to $$10")).not.toContain("katex");
  });

  it("sets a bare display environment as math, closed only by its own name", () => {
    for (const env of ["align", "align*", "equation", "gather*", "multline"]) {
      const out = html(`Then\n\\begin{${env}}\na = b \\\\\nc = d\n\\end{${env}}\nso on.`);
      expect(out, env).toContain('class="math-display"');
      expect(out, env).not.toContain("math-raw");
    }
    // Closed by another name it is not a formula at all, not one KaTeX fails on.
    expect(html("\\begin{align}\na &= b\n\\end{equation}")).not.toMatch(/katex|math-/);
  });

  it("never reads a bare environment inside a code span or a fence as math", () => {
    expect(html("`\\begin{align}a\\end{align}`")).not.toContain("katex");
    expect(html("```\n\\begin{align}\na &= b\n\\end{align}\n```")).not.toContain("katex");
  });

  it("sets a ```math fence as display math, and keeps ```latex and ```tex as code", () => {
    const out = html("```math\n\\int_0^1 x\\,dx\n```");
    expect(out).toContain('class="math-display"');
    expect(out).not.toContain("<pre");
    for (const lang of ["latex", "tex"]) {
      const code = html(`\`\`\`${lang}\n\\int_0^1 x\\,dx\n\`\`\``);
      expect(code, lang).toContain("<pre");
      expect(code, lang).not.toContain("katex");
    }
  });

  it("shows TeX it cannot parse as the source the agent wrote, not as a red error", () => {
    const out = html("$\\notarealmacro{x}$");
    expect(out).toContain("math-raw");
    expect(out).not.toContain("ParseError");
  });
});

describe("callouts", () => {
  it("gives a GitHub admonition its own kind and a header", () => {
    const out = html("> [!WARNING]\n> Do not do that.");
    expect(out).toContain('data-kind="warning"');
    expect(out).toContain('class="md-callout-head">Warning<');
    expect(out).toContain("Do not do that.");
  });

  it("keeps text written on the marker's own line as the body's first paragraph", () => {
    const out = html("> [!NOTE] worth knowing\n> and more");
    expect(out).toContain("worth knowing");
    expect(out).toContain("and more");
  });

  it("leaves an ordinary blockquote — and an unknown marker — as a blockquote", () => {
    expect(html("> just a quote")).not.toContain("md-callout");
    expect(html("> [!SOMETHING]\n> body")).not.toContain("md-callout");
  });
});

describe("task lists", () => {
  it("keeps GFM's checkboxes through the sanitizer", () => {
    const out = html("- [x] done\n- [ ] not done");
    expect(out.match(/<input[^>]*type="checkbox"/g)).toHaveLength(2);
    expect(out).toContain("checked");
  });
});

describe("links to apps the agent can reach", () => {
  it("are drawn as tokens — the app's mark and a name — with the URL on the title, still an anchor", () => {
    /* The user's message shows a pasted Slack link as a token; the assistant's answer citing the same
       thread must not show it as ninety characters of URL. The mutant: leave the anchor as written. */
    const out = html("See https://github.com/acme/realm/pull/42 and [the thread](https://acme.slack.com/archives/C01/p1712345678123456).");
    expect(out).toContain('class="msg-token" data-kind="link" data-service="github"');
    expect(out).toContain('title="https://github.com/acme/realm/pull/42"');
    expect(out).toContain('<span class="msg-token-name">acme/realm#42</span></a>');
    expect(out).toContain('data-service="slack"');
    expect(out).toContain(">the thread</span></a>"); // the agent's own words for it win
    expect(out).toContain('<svg class="msg-token-mark"');
  });

  it("leaves a link to anywhere else as the agent wrote it", () => {
    const out = html("Read https://example.com/docs first.");
    expect(out).not.toContain("msg-token");
    expect(out).toContain('href="https://example.com/docs"');
  });
});
