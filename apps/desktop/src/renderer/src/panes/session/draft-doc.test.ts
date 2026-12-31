import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "@tiptap/pm/model";
import { DraftMap, fenceLanguage, parseDraft, serializeDraft } from "./draft-doc";

/** mulberry32: the same strings on every run, so a failure names its seed and case. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "`", "``", "```", "````", "~~~", "*", "**", "***", "_", "__", ">", "> ", ">>", " > ", " ", "  ", "\t", "\n", "\n", "\n",
  "\r\n", "a", "b", "word", "x y", "😀", "-", "- ", "1. ", "# ", "|", "[link](u)", "\\", "```ts", "~~~py", "é",
];

function markdownish(next: () => number): string {
  let s = "";
  const n = Math.floor(next() * 40);
  for (let i = 0; i < n; i++) s += PIECES[Math.floor(next() * PIECES.length)];
  return s;
}

const SAMPLES = (() => {
  const next = random(20261229);
  return Array.from({ length: 3000 }, () => markdownish(next));
})();

/** Every position a caret can stand at: inside a line or a code block. */
function caretPlaces(doc: PMNode): number[] {
  const out: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) for (let p = pos + 1; p <= pos + 1 + node.content.size; p++) out.push(p);
    return !node.isTextblock;
  });
  return out;
}

const HARD = [
  "",
  "\n",
  "\n\n",
  "plain",
  "```ts\nconst a = 1;\n```",
  "````\n```\nstill code\n````",
  "```\nnever closed",
  "```js\n",
  "```\n```",
  "```\n\n```",
  "~~~\ncode\n~~~",
  "~~~\n```\n~~~",
  "  ```\n  indented\n  ```",
  "``` not a fence because ` here",
  ">no space",
  ">",
  "> ",
  "> quote\n> two",
  "> one\n>\n> three",
  ">> nested",
  "> > nested\n> outer",
  " > indented quote",
  "> ```\n> code in a quote\n> ```",
  "> ```\n> never closed in the quote\nafter",
  "`",
  "a ` lone",
  "``a ` b``",
  "`code` and `more`",
  "`a``b`",
  "**bold**",
  "__bold__",
  "*it*",
  "_it_",
  "snake_case_name",
  "**a****b**",
  "`a`**`b`**",
  "**a *b* c**",
  "_**a** b_",
  "**_a_**",
  "_**a**_",
  "***a***",
  "**a `b` c**",
  "line\r\nwith\r\ncrlf\r\n",
  "trailing spaces   \nnext",
  "\ttabbed\t",
  "emoji 😀 and **😀**",
  "- list\n- items\n  - nested",
  "1. one\n2. two",
  "# heading",
  "| a | b |\n|---|---|",
  "[a link](https://example.com)",
  "\\*escaped\\*",
  "* not italic *",
  "2 * 3 * 4",
  "> quote\n```\ncode\n```\nplain",
];

describe("the draft's markdown", () => {
  it.each(HARD.map((s) => [JSON.stringify(s), s]))("comes back exactly: %s", (_name, text) => {
    expect(serializeDraft(parseDraft(text))).toBe(text);
  });

  it("comes back exactly for thousands of markdown-like strings", () => {
    const started = performance.now();
    for (const text of SAMPLES) expect(serializeDraft(parseDraft(text)), JSON.stringify(text)).toBe(text);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("makes nodes and marks of what it understands, and leaves the rest typed", () => {
    const blocks = (text: string) => { const out: string[] = []; parseDraft(text).forEach((n) => out.push(n.type.name)); return out; };
    expect(blocks("> hi\nafter")).toEqual(["quote", "line"]);
    expect(blocks("```ts\nx\n```\n- list")).toEqual(["code_block", "line"]);
    expect(blocks(">no space")).toEqual(["line"]);
    const code = parseDraft("```ts title\nx\n```").firstChild!;
    expect(code.textContent).toBe("x");
    expect(fenceLanguage(code.attrs.open as string)).toBe("ts");
    const marks = (text: string) => {
      const out: string[] = [];
      parseDraft(text).descendants((n) => { if (n.isText) out.push(`${n.text}:${n.marks.map((m) => m.type.name).join("+")}`); });
      return out;
    };
    expect(marks("say `hi` **now** *please*")).toEqual(["say :", "hi:code", " :", "now:bold", " :", "please:italic"]);
    expect(marks("**a `b` c**")).toEqual(["a :bold", "b:bold+code", " c:bold"]);
    expect(marks("``a ` b``")).toEqual(["a ` b:code"]);
    expect(marks("**_a_**")).toEqual(["_a_:bold"]);
    expect(marks("snake_case_name")).toEqual(["snake_case_name:"]);
    expect(marks("a ` lone")).toEqual(["a ` lone:"]);
    const quote = parseDraft("> > nested\n> outer").firstChild!;
    expect(quote.attrs.prefixes).toEqual(["> ", "> "]);
    expect(quote.firstChild!.type.name).toBe("quote");
  });
});

describe("a pasted line no person would type", () => {
  it("keeps thousands of quote markers, drawing the outer ones and leaving the rest as characters", () => {
    const text = `${"> ".repeat(20_000)}deep`;
    const doc = parseDraft(text);
    expect(serializeDraft(doc)).toBe(text);
    let depth = 0;
    doc.descendants((node) => { if (node.type.name === "quote") depth++; });
    expect(depth).toBe(16);
  });

  it("reads a long line of markers that never close once, not once each", () => {
    const text = "(_name *x ".repeat(20_000);
    const started = performance.now();
    expect(serializeDraft(parseDraft(text))).toBe(text);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("offsets between the markdown and the document", () => {
  it("map a caret place to the markdown and back to the same place", () => {
    for (const text of SAMPLES) {
      const doc = parseDraft(text);
      const map = new DraftMap(doc);
      expect(map.text).toBe(text);
      for (const pos of caretPlaces(doc)) expect(map.posAt(map.offsetAt(pos)), `${JSON.stringify(text)} @${pos}`).toBe(pos);
    }
  });

  it("put each visible character at its own offset in the markdown", () => {
    for (const text of SAMPLES) {
      const doc = parseDraft(text);
      const map = new DraftMap(doc);
      doc.descendants((node, pos) => {
        if (!node.isText) return;
        for (let i = 1; i < node.text!.length; i++) {
          expect(text[map.offsetAt(pos + i)], `${JSON.stringify(text)} @${pos + i}`).toBe(node.text![i]);
        }
      });
    }
  });

  it("send an offset inside a hidden marker to a caret place, and an offset of a caret place to itself", () => {
    for (const text of SAMPLES) {
      const doc = parseDraft(text);
      const map = new DraftMap(doc);
      const places = new Set(caretPlaces(doc));
      for (let k = 0; k <= text.length; k++) {
        const pos = map.posAt(k);
        expect(places.has(pos), `${JSON.stringify(text)} offset ${k}`).toBe(true);
        expect(map.posAt(map.offsetAt(pos))).toBe(pos);
      }
    }
  });

  it("read a fence, a quote marker and a mark's markers as hidden", () => {
    const text = "> **hi**\n```ts\nab\n```";
    const map = new DraftMap(parseDraft(text));
    const at = (k: number) => map.offsetAt(map.posAt(k));
    // Inside "> " or "**", and at "h" itself: one caret place, the line's start, and its offset is
    // before the opening "**", because a letter typed there is not bold.
    for (const k of [1, 3, 4]) expect(at(k)).toBe(2);
    expect(at(text.indexOf("hi") + 1)).toBe(text.indexOf("hi") + 1);
    // Past the closing "**", a letter is written after it.
    expect(map.offsetAt(map.posAt(text.indexOf("hi") + 2))).toBe(text.indexOf("**\n") + 2);
    // Inside the code: one place per character, including the one after the fence's newline.
    const b = text.indexOf("ab");
    expect(text[map.offsetAt(map.posAt(b) + 1)]).toBe("b");
    expect(map.offsetAt(map.posAt(b + 2))).toBe(b + 2);
  });
});
