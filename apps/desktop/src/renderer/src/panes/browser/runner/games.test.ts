import { describe, expect, it } from "vitest";
import { GAMES, nextBest, nextGame, offersGame, parseBest } from "./games";

describe("which game a page offers", () => {
  it("takes turns through all three, and starts again", () => {
    let last: string | null = null;
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) { last = nextGame(last); seen.push(last); }
    expect(seen).toEqual(["runner", "climber", "rally", "runner", "climber", "rally"]);
    expect(new Set(seen).size).toBe(GAMES.length);
  });

  it("starts with the runner when nothing, or nothing it knows, was shown before", () => {
    expect(nextGame(null)).toBe("runner");
    expect(nextGame("a game from a later version")).toBe("runner");
  });
});

describe("best score", () => {
  it("keeps the higher of the two", () => {
    expect(nextBest(120, 80)).toBe(120);
    expect(nextBest(120, 200)).toBe(200);
  });

  it("reads anything unreadable as no score yet", () => {
    expect(parseBest(null)).toBe(0);
    expect(parseBest("nope")).toBe(0);
    expect(parseBest("-4")).toBe(0);
    expect(parseBest("312.7")).toBe(312);
  });
});

describe("which failed loads offer a game", () => {
  it("offers one when the network is what is in the way", () => {
    expect(offersGame("ERR_CONNECTION_REFUSED")).toBe(true);
    expect(offersGame("ERR_INTERNET_DISCONNECTED")).toBe(true);
  });

  it("never on a certificate or security page, or another failure", () => {
    for (const name of ["ERR_CERT_AUTHORITY_INVALID", "ERR_CERT_DATE_INVALID", "ERR_SSL_PROTOCOL_ERROR", "ERR_NAME_NOT_RESOLVED", "ERR_BLOCKED_BY_CLIENT"]) {
      expect(offersGame(name)).toBe(false);
    }
  });
});
