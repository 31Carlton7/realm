/**
 * Which game a page that did not load offers, and the rules about scores they share. No drawing and
 * no storage of its own: the callers read and write, so the suite can hold the rotation to cases.
 */

/** The games, in the order they take turns. Plain names, each for what it is played as. */
export const GAMES = [
  { id: "runner", name: "Runner" },
  { id: "climber", name: "Climber" },
  { id: "rally", name: "Rally" },
] as const;

export type GameId = (typeof GAMES)[number]["id"];

/** Where the last game shown is kept, so the next page that cannot load offers the next one. */
export const LAST_GAME_KEY = "realm.games.last";

/** The game after `last` in the turn order; the first when nothing (or nothing known) was shown. */
export function nextGame(last: string | null): GameId {
  const i = GAMES.findIndex((g) => g.id === last);
  return GAMES[(i + 1) % GAMES.length]!.id;
}

export const gameName = (id: GameId): string => GAMES.find((g) => g.id === id)!.name;

/** The best score kept, from whatever storage held it; anything unreadable is no score yet. */
export function parseBest(raw: string | null): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Keep the higher of a finished game's score and the best so far. */
export const nextBest = (best: number, finished: number): number => Math.max(best, finished);

/** Score as the readout shows it: five digits, like every arcade cabinet. */
export const formatScore = (n: number) => String(Math.min(99999, n)).padStart(5, "0");

/**
 * Whether a failed load offers a game: only when the network is the thing in the way — a local
 * server that is not up yet, or no connection at all. Never on a certificate or security page, where
 * the page's one job is to say why Realm stopped, and a game beside it would make light of that.
 */
export function offersGame(errorName: string): boolean {
  return errorName === "ERR_CONNECTION_REFUSED" || errorName === "ERR_INTERNET_DISCONNECTED";
}

/** A seeded generator (Mulberry32): the same seed lays the same world. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
