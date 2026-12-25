/** What `team_list`'s `query` looks through: a teammate's handle, its name and its brief. */
export type Findable = { handle: string; name: string; brief: string };

/** A word found in what a teammate is called says more about whose work it is than one in its brief. */
const CALLED = 3;
const BRIEFED = 1;

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How much of the best match's score a teammate needs to be listed with it, so a word everyone's brief
 *  has does not bring in the whole team behind the one that was meant. */
const NEAR_BEST = 0.25;

/** Whether one word stands for the other: "release" finds "releases", and "releases" finds "release".
 *  Short words only find themselves, or "a" would find every word that starts with one. */
const alike = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) > 2 && (a.startsWith(b) || b.startsWith(a)));

/**
 * The teammates a query finds, best match first, ties in the order given. A query is read as words, so
 * "who owns the release notes" finds the brief that has "release" and "notes" in it: each word counts
 * for more the fewer teammates it finds.
 * `line` is the brief's line that matched most, to show in place of its first.
 */
export function findTeammates<T extends Findable>(team: readonly T[], query: string): { teammate: T; line: string }[] {
  const asked = [...new Set(wordsOf(query))];
  const read = team.map((t) => ({
    t, called: wordsOf(`${t.handle} ${t.name}`),
    lines: t.brief.split("\n").filter((l) => l.trim()).map((l) => ({ text: l.trim(), words: wordsOf(l) })),
  }));
  const worth = new Map(asked.map((w) => {
    const found = read.filter((r) => r.called.some((c) => alike(c, w)) || r.lines.some((l) => l.words.some((x) => alike(x, w)))).length;
    return [w, found === 0 ? 0 : 1 / found];
  }));
  const scoreOf = (words: readonly string[]): number => asked.reduce((n, w) => n + (words.some((x) => alike(x, w)) ? worth.get(w)! : 0), 0);
  const scored = read
    .map(({ t, called, lines }) => {
      const best = lines.map((l) => ({ text: l.text, score: scoreOf(l.words) })).reduce((a, b) => (b.score > a.score ? b : a), { text: lines[0]?.text ?? "", score: 0 });
      return { teammate: t, line: best.text, score: CALLED * scoreOf(called) + BRIEFED * scoreOf(lines.flatMap((l) => l.words)) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.filter((r) => r.score >= scored[0]!.score * NEAR_BEST).map(({ teammate, line }) => ({ teammate, line }));
}
