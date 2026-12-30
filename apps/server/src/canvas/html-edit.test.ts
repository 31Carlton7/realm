import { describe, expect, it } from "vitest";
import { ELEMENT_BY_SCRIPT, MADE_BY_SCRIPT, MORE_THAN_TEXT, NOT_A_STYLE, findOne, parseSelector, partOf, setStyles, setText, textOf } from "./html-edit";

const CARD = `<!doctype html>
<html>
  <body>
    <header id="top"><h1>Settings</h1></header>
    <div class="row">
      <p>First</p>
    </div>
    <div class="row">
      <p style="margin:0;color: blue">Second</p>
      <button data-testid="save">
        Save
      </button>
      <img src="a.png"/>
    </div>
    <p id="1x">Numbered</p>
    <p id="filled"></p>
    <script>filled.textContent = "From script"; document.body.append(document.createElement("aside"));</script>
  </body>
</html>
`;

/** The edit, and that every byte outside it is the card's own. */
function changed(before: string, after: string): string {
  let a = 0;
  while (a < before.length && before[a] === after[a]) a++;
  let b = 0;
  while (b < before.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
  return `${before.slice(a, before.length - b)} -> ${after.slice(a, after.length - b)}`;
}

function edited(r: ReturnType<typeof setStyles>): string {
  if (!r.ok) throw new Error(r.reason);
  return r.html;
}

describe("a style edit in a screen card's source", () => {
  it("adds a style attribute to an element that had none, and nothing else", () => {
    const out = edited(setStyles(CARD, "html > body > div:nth-of-type(1) > p", [{ prop: "color", value: "red" }]));
    expect(changed(CARD, out)).toBe(` ->  style="color: red"`);
    expect(out).toContain(`<p style="color: red">First</p>`);
  });

  it("changes a property in place and keeps the others as written", () => {
    const out = edited(setStyles(CARD, "html > body > div:nth-of-type(2) > p", [{ prop: "color", value: "#d00" }, { prop: "font-size", value: "15px" }]));
    expect(out).toContain(`<p style="margin:0; color: #d00; font-size: 15px">Second</p>`);
  });

  it("takes a property out on an empty value, and the attribute with its space when it was the last", () => {
    const one = edited(setStyles(CARD, "html > body > div:nth-of-type(2) > p", [{ prop: "color", value: "" }]));
    expect(one).toContain(`<p style="margin:0">Second</p>`);
    const plain = edited(setStyles(CARD, "html > body > div:nth-of-type(1) > p", [{ prop: "color", value: "red" }]));
    expect(edited(setStyles(plain, "html > body > div:nth-of-type(1) > p", [{ prop: "color", value: "" }]))).toBe(CARD);
  });

  it("writes into a void element before its slash", () => {
    const out = edited(setStyles(CARD, "html > body > div:nth-of-type(2) > img", [{ prop: "opacity", value: "0.5" }]));
    expect(out).toContain(`<img src="a.png" style="opacity: 0.5"/>`);
  });

  it("finds elements by test hook and by an escaped id", () => {
    expect(edited(setStyles(CARD, `[data-testid="save"]`, [{ prop: "border-radius", value: "8px" }]))).toContain(`<button data-testid="save" style="border-radius: 8px">`);
    expect(edited(setStyles(CARD, "#\\31 x", [{ prop: "color", value: "red" }]))).toContain(`<p id="1x" style="color: red">Numbered</p>`);
    expect(edited(setStyles(CARD, "#top > h1", [{ prop: "font-weight", value: "600" }]))).toContain(`<h1 style="font-weight: 600">Settings</h1>`);
  });

  it("is refused for an element the source does not have, or has more than once", () => {
    expect(setStyles(CARD, "html > body > aside", [{ prop: "color", value: "red" }])).toEqual({ ok: false, reason: ELEMENT_BY_SCRIPT });
    expect(setStyles(CARD, "div > p", [{ prop: "color", value: "red" }])).toEqual({ ok: false, reason: ELEMENT_BY_SCRIPT });
    expect(setStyles(CARD, "p:hover", [{ prop: "color", value: "red" }])).toEqual({ ok: false, reason: ELEMENT_BY_SCRIPT });
  });

  it("is refused for a property the inspector does not edit, or a value that would add another", () => {
    expect(setStyles(CARD, "#top", [{ prop: "position" as never, value: "fixed" }])).toEqual({ ok: false, reason: NOT_A_STYLE });
    expect(setStyles(CARD, "#top", [{ prop: "color", value: "red; position: fixed" }])).toEqual({ ok: false, reason: NOT_A_STYLE });
  });

  it("writes a quote in a value as an entity, so the attribute stays whole", () => {
    expect(edited(setStyles(CARD, "#top", [{ prop: "font-family", value: `"Inter", sans-serif` }]))).toContain(`<header id="top" style="font-family: &quot;Inter&quot;, sans-serif">`);
  });
});

describe("a text edit in a screen card's source", () => {
  it("replaces only the text run, keeping the source's own indent", () => {
    const out = edited(setText(CARD, `[data-testid="save"]`, " Save ", "Save changes"));
    expect(changed(CARD, out)).toBe(` ->  changes`);
    expect(out).toContain(`<button data-testid="save">\n        Save changes\n      </button>`);
  });

  it("writes markup typed as text as text", () => {
    expect(edited(setText(CARD, "#top > h1", "Settings", "<b>Me & you</b>"))).toContain(`<h1>&lt;b&gt;Me &amp; you&lt;/b&gt;</h1>`);
  });

  it("is refused, with the plain line, for text the page's script wrote", () => {
    expect(setText(CARD, "#filled", "From script", "Mine")).toEqual({ ok: false, reason: MADE_BY_SCRIPT });
    expect(setText(CARD, "html > body > aside", "", "Mine")).toEqual({ ok: false, reason: MADE_BY_SCRIPT });
    expect(MADE_BY_SCRIPT).toBe("This text is made by the page's script; ask the agent to change it.");
  });

  it("writes into an element the source leaves empty, when the page shows it empty too", () => {
    expect(edited(setText(CARD, "#filled", "", "Now"))).toContain(`<p id="filled">Now</p>`);
  });

  it("is refused for an element with more than text in it", () => {
    expect(setText(CARD, "#top", "Settings", "x")).toEqual({ ok: false, reason: MORE_THAN_TEXT });
    expect(setText("<p>a<!-- c -->b</p>", "p", "ab", "x")).toEqual({ ok: false, reason: MORE_THAN_TEXT });
  });
});

describe("the picker's selectors, read", () => {
  it("in the forms the picker writes", () => {
    expect(parseSelector("html > body > div:nth-of-type(2) > p")).toEqual([
      { tag: "html", nth: null }, { tag: "body", nth: null }, { tag: "div", nth: 2 }, { tag: "p", nth: null },
    ]);
    expect(parseSelector(`[data-testid="a \\"b\\""] > span`)).toEqual([{ attr: "data-testid", value: `a "b"` }, { tag: "span", nth: null }]);
    expect(parseSelector("#\\31 x > p")).toEqual([{ id: "1x" }, { tag: "p", nth: null }]);
    expect(parseSelector("#\\31  > p")).toEqual([{ id: "1" }, { tag: "p", nth: null }]);
  });

  it("and nothing else", () => {
    for (const s of ["", "div p", ".row", "div ~ p", "p:hover", "*", "div >", "[onclick]"]) expect(parseSelector(s), s).toBeNull();
  });

  it("against the source and never the live page", () => {
    expect(findOne(CARD, "html > body > p:nth-of-type(2)")?.attrs).toEqual([{ name: "id", value: "filled" }]);
  });
});

describe("partOf", () => {
  it("finds an element's start tag and its content in the source", () => {
    const html = `<div><b id="x" class="y">Hi</b></div>`;
    const tag = partOf(html, "#x", "tag")!, inner = partOf(html, "#x", "inner")!;
    expect(html.slice(tag.from, tag.to)).toBe(`<b id="x" class="y">`);
    expect(html.slice(inner.from, inner.to)).toBe("Hi");
    expect(partOf(html, "#nope", "tag")).toBeNull();
  });
});

describe("an element's text as the source has it", () => {
  it("is its one run of text, its spaces collapsed, and null for anything else", () => {
    expect(textOf(CARD, "[data-testid=\"save\"]")).toBe("Save");
    expect(textOf(CARD, "#filled")).toBe("");
    expect(textOf(CARD, "#top")).toBeNull();
    expect(textOf(CARD, "body > aside")).toBeNull();
  });
});
