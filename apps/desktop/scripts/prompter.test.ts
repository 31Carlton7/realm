import { afterEach, describe, expect, it } from "vitest";
import { prompter } from "./lib/prompter.mjs";

/** Runs a helper's expression in this document, as a live check's page eval does. */
const run = (expression: string) => (0, eval)(expression);

const mount = (html: string) => { document.body.innerHTML = html; };

describe("the prompter helper on the textarea", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("finds the box in its scope and reads what was written", () => {
    mount(`<div class="quick-chat"><textarea class="composer-input" placeholder="Ask"></textarea></div><textarea class="composer-input"></textarea>`);
    const p = prompter(".quick-chat");
    expect(run(p.present())).toBe(true);
    expect(run(p.isRich())).toBe(false);
    expect(run(p.setDraft("hello there"))).toBe(true);
    expect(run(p.draft())).toBe("hello there");
    expect(document.querySelectorAll("textarea")[1]!.value).toBe("");
    expect(run(p.placeholder())).toBe("Ask");
  });

  it("types at the caret and focus follows the box", () => {
    mount(`<textarea class="composer-input"></textarea>`);
    const p = prompter();
    run(p.setDraft("ac"));
    document.querySelector("textarea")!.setSelectionRange(1, 1);
    run(p.focus());
    run(p.insert("b"));
    expect(run(p.draft())).toBe("abc");
    expect(run(p.focused())).toBe(true);
    run(p.blur());
    expect(run(p.focused())).toBe(false);
  });

  it("a press reaches the box's own key handler, and send is Enter", () => {
    mount(`<textarea class="composer-input"></textarea>`);
    const keys: string[] = [];
    document.querySelector("textarea")!.addEventListener("keydown", (e) => { keys.push(`${e.key}:${e.keyCode}`); e.preventDefault(); });
    expect(run(prompter().send())).toBe(false);
    run(prompter().press("a", { metaKey: true }));
    expect(keys).toEqual(["Enter:13", "a:0"]);
  });

  it("with no prompter it says so rather than throwing on present", () => {
    mount(`<div></div>`);
    expect(run(prompter(".media-viewer").present())).toBe(false);
    expect(run(prompter().draft())).toBe(null);
  });
});

describe("the prompter helper on the rich box", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  const rich = (value: string) => {
    mount(`<div class="composer-rich-mount"><div class="composer-input ProseMirror" contenteditable="true" aria-placeholder="Ask anything"><p>shown text</p></div></div>`);
    const holder = document.querySelector(".composer-rich-mount") as unknown as Record<string, unknown>;
    holder["__reactFiber$x"] = { memoizedProps: {}, return: { memoizedProps: { value, placeholder: ["Ask anything"] }, return: null } };
  };

  it("knows the box by the element and reads the markdown the component holds, not the painted text", () => {
    rich("run `x` and **bold**");
    const p = prompter();
    expect(run(p.isRich())).toBe(true);
    expect(run(p.draft())).toBe("run `x` and **bold**");
    expect(run(p.placeholder())).toBe("Ask anything");
  });

  it("reading does not move the selection", () => {
    rich("x");
    const before = getSelection()!.rangeCount;
    run(prompter().draft());
    expect(getSelection()!.rangeCount).toBe(before);
  });
});
