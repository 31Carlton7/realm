import { describe, expect, it } from "vitest";
import { eased, easedDuration, hoverSelectors, parsedRules, PRESSED, resolveProperty, resolveTransition, restRulesFor, type Parsed } from "./test-utils/hover-rules";

/**
 * Every hover in the stylesheet eases in and out (design.md, Controls and interaction): what the
 * pointer changes is transitioned by the element's resting rules on a non-zero rung, so the way in
 * and the way out both ease. Nothing a hover does changes size or moves, and a control it reveals
 * fades on opacity in place. The live audit could reach about a third of the app's hover selectors;
 * this reads all of them from the stylesheet, with the ones that do not ease named below.
 */

/** What a hover may change without easing, because the change is not a tween: a pointer's shape, what
 *  takes clicks, the stacking order, an underline that is there or not. */
const DISCRETE = new Set([
  "cursor", "pointer-events", "z-index", "content", "user-select", "-webkit-user-select",
  "text-decoration", "text-decoration-line", "text-underline-offset", "overflow", "isolation", "will-change",
  "-webkit-app-region",
]);

/** A hover that changes one of these changes the control's size or position, which no hover may do. */
const LAYOUT = /^(display|width|height|min-|max-|padding|margin|inset$|top$|left$|right$|bottom$|gap$|row-gap|column-gap|font-size|font-weight|line-height|letter-spacing|flex|grid-|position$|transform$|scale$|translate$|rotate$|border-width|border-(top|right|bottom|left)-width|border-radius|corner-shape)/;

/** The property a transition has to name for a hover's declaration to ease. */
const EASED_AS: Record<string, string[]> = {
  background: ["background-color", "background"],
  "background-color": ["background-color", "background"],
  border: ["border-color", "border"],
  "border-color": ["border-color", "border"],
  outline: ["outline-color", "outline"],
  "text-decoration-color": ["text-decoration-color", "text-decoration"],
};

/** Hovers that change something without easing, each with its reason, keyed by the selector as the
 *  stylesheet writes it (an `:is()` list opened). */
const EXCEPTIONS: Record<string, string> = {
  ".resize-handle:hover": "The seam steps a rung under the divider's accent line, which fades in over it on the hover rung (.resize-handle::before).",
  ".resize-handle[data-over-wall]:hover": "The same seam over a wallpaper, a line laid on the canvas as a gradient, under the same fading accent line.",
  ".panel-edge:hover": "The side panel's edge is a .resize-handle: its seam steps under the same fading accent line.",
  '.composer-dock[data-layout="lifted"] .composer-bar .ghost-chip.model-chip:not([data-static]):hover':
    "Says the chip takes no edge under the pointer; it has none at rest either, so nothing changes.",
  ':root[data-surface="quick-chat"] .quick-chat .icon-btn:hover': "Says the button takes no edge under the pointer; it has none at rest either, so nothing changes.",
  ":root:not([data-overlay-scrollbars]) *:hover":
    "A classic scroll bar's thumb, set on every element: a transition there would be one on every element in the window. Overlay bars are the system's.",
  '.scroll-track:hover .track-tick[data-near="0"] .track-line':
    "The transcript map's lens: the tick under the pointer lengthens, eased both ways on the hover rung. A drawn mark placed absolutely, so nothing else moves.",
  ".settings-attribution:hover .settings-signature path": "The signature draws itself once when pointed at: a one-shot animation, not a state.",
  ".sb-section-head:has(> .sb-team-link:hover)": "Feeds the add button's opacity, which eases on the button's own rule.",
};

type Miss = { where: string; selector: string; property: string; why: string };

function check(p: Parsed): Miss[] {
  const where = `${p.rule.file}:${p.rule.line}`;
  const misses: Miss[] = [];
  const subject = p.compounds.at(-1)!;
  // A scroll bar's parts and a range's thumb are drawn by the engine, which transitions none of them.
  if (/::-webkit-(scrollbar|slider|resizer)/.test(subject.pseudoElement)) return [];
  // A press is instant both ways (design.md).
  if (PRESSED.test(p.alt)) return [];
  const restRules = restRulesFor(p);
  const rest = resolveTransition(restRules);
  const restEased = eased(rest);
  const ownTransition = p.rule.decls.some(([name]) => name.startsWith("transition"));
  const hoverEased = ownTransition ? eased(resolveTransition([...restRules, p])) : restEased;
  if (restEased.has("all") || hoverEased.has("all")) misses.push({ where, selector: p.alt, property: "transition", why: "transition: all" });
  const changed = p.rule.decls.filter(([name]) => !name.startsWith("transition") && !DISCRETE.has(name));
  for (const [name, value] of changed) {
    if (LAYOUT.test(name)) { misses.push({ where, selector: p.alt, property: name, why: "changes size or position" }); continue; }
    // Shown again with its opacity, a reveal's visibility is not what the eye follows.
    if (name === "visibility" && (value === "visible" || changed.some(([n]) => n === "opacity"))) continue;
    if (name.startsWith("--")) {
      // A custom property feeds a colour, a painted fill or a mask's number; it eases when the
      // control eases anything at all.
      if (restEased.size === 0 || hoverEased.size === 0) misses.push({ where, selector: p.alt, property: name, why: "nothing eases on the control" });
      continue;
    }
    const names = EASED_AS[name] ?? [name];
    if (!names.some((n) => restEased.has(n))) misses.push({ where, selector: p.alt, property: name, why: "cuts out: nothing at rest transitions it" });
    else if (!names.some((n) => hoverEased.has(n))) misses.push({ where, selector: p.alt, property: name, why: "cuts in: the hover rule's own transition drops it" });
  }
  return misses;
}

describe("every hover eases in and out", () => {
  const all = hoverSelectors();
  const misses = all.flatMap(check);

  it("reads every hover rule in the stylesheet", () => {
    expect(all.length).toBeGreaterThan(400);
  });

  it("eases what each hover changes, both ways, or is named with its reason", () => {
    const unexplained = misses.filter((m) => !(m.selector in EXCEPTIONS));
    expect(unexplained.map((m) => `${m.where} ${m.selector} ${m.property}: ${m.why}`)).toEqual([]);
  });

  it("names no exception that has stopped being one", () => {
    const missed = new Set(misses.map((m) => m.selector));
    expect(Object.keys(EXCEPTIONS).filter((selector) => !missed.has(selector))).toEqual([]);
  });

  it("never writes transition: all", () => {
    const all = parsedRules().filter((p) => p.rule.decls.some(([name, value]) =>
      (name === "transition" && /(^|,)\s*all\b/.test(value)) || (name === "transition-property" && /\ball\b/.test(value))));
    expect(all.map((p) => `${p.rule.file}:${p.rule.line} ${p.alt}`)).toEqual([]);
  });

  /* A control the pointer reveals takes clicks from the frame its row is entered, and none while it is
     hidden: a fade that left `pointer-events` to the opacity would let an invisible button take a
     click at rest (the finished sub-agent card's actions, session.css). */
  it("keeps a revealed control out of reach at rest", () => {
    const revealed = all.filter((p) => p.rule.decls.some(([name, value]) => name === "pointer-events" && value === "auto"));
    expect(revealed.length).toBeGreaterThan(5);
    const reachable = revealed.filter((p) => resolveProperty(restRulesFor(p), "pointer-events") !== "none");
    expect(reachable.map((p) => `${p.rule.file}:${p.rule.line} ${p.alt}`)).toEqual([]);
    const card = revealed.find((p) => p.alt === ".delegation-group-member:hover > .delegation-group-acts");
    expect(card && resolveProperty(restRulesFor(card), "pointer-events")).toBe("none");
  });

  /* Choosing a run is a cut both ways, as choosing a sidebar row is: only the layer the hover lights
     eases. With `.page-row` back in motion.css's list, or its hover painted on the row itself, the run
     no longer selected fades out while the next is already lit. */
  it("eases a run's row under the pointer and never its selected fill", () => {
    const rules = parsedRules();
    expect(eased(resolveTransition(rules.filter((p) => p.alt === ".page-row"))).size).toBe(0);
    const layer = rules.filter((p) => p.alt === ".page-row:not([data-selected])::before");
    expect(easedDuration(resolveTransition(layer), "opacity")).toBe("var(--dur-hover)");
    expect(resolveProperty(layer, "background")).toBe("var(--fill-2)");
    expect(rules.filter((p) => p.alt.startsWith(".page-row:") && p.alt.includes(":hover")).map((p) => p.alt))
      .toEqual([".page-row:not([data-selected]):hover::before"]);
  });

  /* A row in a menu or a list lights under the pointer on the hover ease, and the arrow keys move the
     highlight instantly (nav-keys.ts marks the root while they do). */
  it("eases a menu row under the pointer and moves it instantly under the arrow keys", () => {
    const row = parsedRules().filter((p) => p.alt === ".list-row");
    expect(easedDuration(resolveTransition(row), "background-color")).toBe("var(--dur-hover)");
    // A ⌘K row is `.list-row.palette-opt`, and under the squircle gate its fill is `--sq-fill`.
    // `.list-row` states its transition after `.palette-opt` at the same weight, so its list is the
    // one the row runs: without `--sq-fill` there, the row's fill snapped.
    const palette = parsedRules().filter((p) => p.alt === ".list-row" || p.alt === ".palette-opt");
    expect(easedDuration(resolveTransition(palette), "--sq-fill")).toBe("var(--dur-hover)");
    // A ⌘K row's zero leaves out the row under the pointer: the move that enters a row sets `:hover`
    // before the `pointermove` that clears the mark, and a zero there snapped the pointer's first row.
    const palette0 = parsedRules().filter((p) => p.alt === ":root[data-nav-keys] .palette-opt:not(:hover)");
    expect(palette0.map((p) => p.rule.decls)).toContainEqual([["transition-duration", "var(--dur-instant)"]]);
    // A menu's or a picker's row is lit by focus or `data-active`, not `:hover`, so the hovered one
    // takes the zero too, or it faded out while the next snapped on.
    const keys = parsedRules().filter((p) => p.alt === ":root[data-nav-keys] .list-row:not(.palette-opt)");
    expect(keys.map((p) => p.rule.decls)).toContainEqual([["transition-duration", "var(--dur-instant)"]]);
    // The pointer's ease is never zeroed outside the keys' mark.
    const zeroed = parsedRules().filter((p) => p.alt.endsWith(".list-row") && !p.alt.includes("[data-nav-keys]")
      && p.rule.decls.some(([n, v]) => n === "transition-duration" && /instant|^0/.test(v)));
    expect(zeroed.map((p) => p.alt)).toEqual([]);
  });
});
