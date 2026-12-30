/**
 * One way for a live check to drive the prompter, whichever box it is.
 *
 * The prompter is a `<textarea class="composer-input">`, or, with Settings ▸ General ▸ Format as you
 * type on, a ProseMirror `contenteditable` with the same class. Every function here returns an
 * expression for the check's own page eval (`evalIn(c, p.draft())`), and the expression finds out
 * which box it has from the element, never from the setting.
 *
 *   const p = prompter(".quick-chat");   // a scope, or none for the first visible prompter
 *   await evalIn(c, p.setDraft("hello")); await evalIn(c, p.send());
 *
 * A check that measures the box (its rect, scroll or fade) takes the element with `p.box()` and keeps
 * its own code; only typing, reading and sending belong here.
 */

/** Finds the scope's visible prompter box, or the first one when none is visible. */
const FIND = (scope) => `
const boxes = [...document.querySelectorAll(${JSON.stringify(scope ? `${scope} .composer-input` : ".composer-input")})];
const box = boxes.find((el) => el.getClientRects().length > 0) ?? boxes[0] ?? null;
const rich = !!box && !(box instanceof HTMLTextAreaElement);`;

const expr = (scope, body) => `(() => {${FIND(scope)}
${body}
})()`;

/** Puts the caret at the end of the rich box, or the textarea's. */
const TO_END = `
if (rich) { const sel = getSelection(); sel.selectAllChildren(box); sel.collapseToEnd(); }
else box.setSelectionRange(box.value.length, box.value.length);`;

/** The textarea's value as the page's own setter writes it, so React sees the input. */
const WRITE_TEXTAREA = (text) => `
const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
set.call(box, ${text}); box.dispatchEvent(new Event("input", { bubbles: true }));`;

export function prompter(scope = "") {
  return {
    /** The box itself, or null: for a check that measures it. */
    box: () => expr(scope, `return box;`),
    /** Whether a prompter is there. */
    present: () => expr(scope, `return !!box;`),
    /** Whether the box is drawn (it has a layout box). */
    shown: () => expr(scope, `return !!box && box.getClientRects().length > 0;`),
    /** Puts the keyboard in the box; the caret stays where it was. */
    focus: () => expr(scope, `box.focus(); return document.activeElement === box;`),
    blur: () => expr(scope, `box.blur(); return document.activeElement !== box;`),
    focused: () => expr(scope, `return !!box && document.activeElement === box;`),
    /** Whether the box is the rich one. */
    isRich: () => expr(scope, `return rich;`),
    /**
     * The draft as markdown, exactly. The textarea's is its value. The rich box's is the `value` its
     * mount was handed, read off the component that owns it: no caret moves and the draft is not touched.
     */
    draft: () => expr(scope, `
if (!box) return null;
if (!rich) return box.value;
const mount = box.closest(".composer-rich-mount") ?? box.parentElement;
const key = Object.keys(mount ?? {}).find((k) => k.startsWith("__reactFiber$"));
for (let f = key ? mount[key] : null; f; f = f.return) {
  const p = f.memoizedProps;
  if (p && typeof p.value === "string" && "placeholder" in p) return p.value;
}
return box.textContent;`),
    /** Replaces the whole draft with \`text\` and leaves the caret after it. */
    setDraft: (text) => expr(scope, `
const text = ${JSON.stringify(text)};
if (!rich) { ${WRITE_TEXTAREA("text")} box.setSelectionRange(text.length, text.length); box.dispatchEvent(new Event("select", { bubbles: true })); return true; }
box.focus();
getSelection().selectAllChildren(box);
if (text === "") return document.execCommand("delete");
const lines = text.split("\\n");
lines.forEach((line, i) => { if (i) document.execCommand("insertParagraph"); if (line) document.execCommand("insertText", false, line); });
return true;`),
    /** Types \`text\` at the caret, or at the end when the box has no caret yet. */
    insert: (text) => expr(scope, `
const text = ${JSON.stringify(text)};
if (!rich) {
  const at = document.activeElement === box ? box.selectionStart : box.value.length, to = document.activeElement === box ? box.selectionEnd : at;
  ${WRITE_TEXTAREA("box.value.slice(0, at) + text + box.value.slice(to)")}
  box.setSelectionRange(at + text.length, at + text.length);
  return true;
}
if (document.activeElement !== box) { box.focus(); ${TO_END} }
return document.execCommand("insertText", false, text);`),
    /** Moves the caret to the end of the draft. */
    caretToEnd: () => expr(scope, `box.focus(); ${TO_END} return true;`),
    /** A key pressed in the box as the page's own handlers see it, \`init\` as KeyboardEvent's. */
    press: (key, init = {}) => expr(scope, `
const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
const e = new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, keyCode: codes[${JSON.stringify(key)}], bubbles: true, cancelable: true, ...${JSON.stringify(init)} });
box.dispatchEvent(e);
return !e.defaultPrevented;`),
    /** Sends the draft: Enter in the box. */
    send: () => prompter(scope).press("Enter"),
    /** What the empty box says, as the box has it. */
    placeholder: () => expr(scope, `
if (!box) return null;
if (!rich) return box.getAttribute("placeholder");
return box.getAttribute("aria-placeholder") ?? box.querySelector("[data-placeholder]")?.getAttribute("data-placeholder") ?? null;`),
  };
}
