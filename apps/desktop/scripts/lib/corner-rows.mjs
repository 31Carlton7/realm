/**
 * The concentric detector's numbers (concentric-live.mjs's <tag>-pairs.json) for the prompter's corner
 * pairs, as live-script rows. The attach button's row covers both prompters, the session's and the
 * first-run one (`.onboarding-first-session`), each listed under its own name: both seat the button
 * 10/10, so a pair passes when the detector does not flag its insets. The radius a 28px box cannot
 * follow is concentric-live.mjs's ALLOWED to judge.
 */
const PAIRS = [
  ["the machine chip in the strip over a picture", /strip-machine$/],
  ["the attach button in the prompter's corner", /composer-attach$/],
];

const prompterOf = (ancestor) => (/onboarding-first-session/.test(ancestor) ? "first-run" : "session");

export function cornerRows(pairs) {
  return PAIRS.map(([name, child]) => {
    const seen = new Map();
    for (const p of pairs.filter((x) => child.test(x.child))) {
      const prompter = prompterOf(p.ancestor);
      seen.set(`${prompter} ${p.mode} ${p.corner} ${p.ix}/${p.iy}`, { prompter, mode: p.mode, corner: p.corner, ix: p.ix, iy: p.iy, spread: p.spread, reasons: p.reasons, allowed: p.allowed ?? null });
    }
    const observed = [...seen.values()];
    return { name: `detector: ${name}`, pass: observed.every((v) => !v.reasons.includes("insets")), observed };
  });
}
