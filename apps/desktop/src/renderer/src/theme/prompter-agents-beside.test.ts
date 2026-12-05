import { expect, it } from "vitest";
import { readStyles } from "../test-utils/read-styles";

/** The session pane wears `data-agents-beside` while its side pane shows Sub-agents, and no other tab
 *  sets anything like it. A rule on that attribute that reaches the prompter moves it on every switch
 *  to and from that one tab: the inset and centring it once swapped made the prompter jump 8px
 *  sideways and grow 16px (`scripts/subagents-tab-shift-live.mjs` measures it in the built app). */
it("keeps the prompter's geometry out of every rule keyed on data-agents-beside", () => {
  const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
  const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector, body]) => selector!.includes("[data-agents-beside]") && (/composer/.test(selector!) || /--composer-/.test(body!)))
    .map(([, selector]) => selector!.trim());
  expect(offenders).toEqual([]);
});
