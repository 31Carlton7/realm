import { describe, expect, it } from "vitest";
import { readStyles } from "../test-utils/read-styles";

/**
 * One row, under: the row under the card stands on the pane's ground or the picture with nothing
 * behind it, in every state (the owner, 12-28: "no background on the bottom at all, no matter the
 * state"). The row is `.composer-settings[data-place="ground"]`, and onboarding's line under the card
 * wears the same `data-place` in that layout. So no rule whose subject can be that element may paint
 * a fill or a blur, whatever the pane's state above it (a new session's picture, a chat, a turn
 * running, onboarding). Its chips keep their own hover fill, which this leaves alone.
 */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));

/** Splits at commas outside parentheses. */
const parts = (selector: string) => {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) { out.push(selector.slice(start, i)); start = i + 1; }
  }
  return [...out, selector.slice(start)].map((s) => s.replace(/\s+/g, " ").trim());
};

/** The compound a selector styles: what follows its last combinator outside parentheses. */
const subject = (selector: string) => {
  let depth = 0, cut = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && (c === " " || c === ">" || c === "+" || c === "~")) cut = i + 1;
  }
  return selector.slice(cut);
};

/** Whether a compound can match the row under the card. */
const canBeTheRow = (compound: string) =>
  /\.composer-(understrip|settings)(?![\w-])/.test(compound)
  && !compound.includes('[data-place="card"]')
  && !compound.includes(':not([data-place="ground"])');

const PAINTS = /(?:^|;)\s*(background(?:-color|-image)?|-webkit-backdrop-filter|backdrop-filter)\s*:\s*([^;]+)/g;
const CLEAR = /^(none|transparent|initial|unset)$/;

describe("the row under the card (One row, under)", () => {
  const onRow = rules.flatMap((r) => parts(r.selector).filter((s) => !s.startsWith("@") && canBeTheRow(subject(s))).map((s) => ({ s, body: r.body })));

  it("finds the rules that style it", () => {
    // A parser that matched nothing would pass the check below by default.
    expect(onRow.some((r) => r.s.includes('[data-prompter="one-row-below"]'))).toBe(true);
    expect(onRow.some((r) => r.s.includes('[data-composer="hero"]'))).toBe(true);
  });

  it("is painted by no rule: no fill and no blur over the picture, in a chat, while a turn runs or in onboarding", () => {
    const painted = onRow.flatMap((r) => [...r.body.matchAll(PAINTS)]
      .filter((m) => !CLEAR.test(m[2]!.trim()))
      .map((m) => `${r.s} { ${m[1]}: ${m[2]!.trim()} }`));
    expect(painted).toEqual([]);
  });

  it("holds its words over a picture by body ink, at rest and under the pointer", () => {
    // THE mutant: the row back on the quiet ink, which read 3.1:1 on average over One light's sky.
    const over = rules.filter((r) => parts(r.selector).some((s) => s.startsWith(".session-pane:has(> .hero-backdrop)") && s.includes('[data-prompter="one-row-below"]') && subject(s) === ".composer-settings"));
    expect(over.some((r) => /--understrip-ink: var\(--ink\)/.test(r.body) && /--understrip-icon: var\(--ink\)/.test(r.body))).toBe(true);
    const chips = rules.filter((r) => parts(r.selector).some((s) => /\.composer-understrip \.ghost-chip(?![\w-]|\s*>)/.test(s)) && /(?:^|;)\s*color:/.test(r.body));
    expect(chips.length).toBeGreaterThan(0);
    for (const r of chips) expect(r.body).toMatch(/color: var\(--understrip-ink, var\(--ink-2\)\)/);
  });

  it("keeps Classic's capsule over a new session's picture", () => {
    const classic = rules.filter((r) => parts(r.selector).some((s) => s.includes('[data-composer="hero"]') && subject(s).startsWith(".composer-understrip:not([data-place=\"ground\"])")));
    expect(classic.some((r) => /background: var\(--composer-picture-fill\)/.test(r.body) && /backdrop-filter: var\(--composer-picture-blur\)/.test(r.body))).toBe(true);
  });
});
