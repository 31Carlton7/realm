import { describe, expect, it } from "vitest";
import { placeInLine, TEAMMATE_CONTEXT_HEAD, writtenGoal } from "./subagents";

describe("a sub-agent's written goal", () => {
  it("is the goal up to the context Realm adds for a teammate", () => {
    // THE MUTANT: the goal as stored, context and all.
    const goal = `Tidy the copy\n\n${TEAMMATE_CONTEXT_HEAD}\nThe person running the Realm session added you.\n\nThe session has no conversation yet.`;
    expect(writtenGoal(goal)).toBe("Tidy the copy");
  });

  it("leaves a goal with no such context, or one that only mentions it mid-line, as it is", () => {
    expect(writtenGoal("Write the tests\n\nRead first: src/a.ts")).toBe("Write the tests\n\nRead first: src/a.ts");
    expect(writtenGoal(`Explain what ${TEAMMATE_CONTEXT_HEAD} means`)).toBe(`Explain what ${TEAMMATE_CONTEXT_HEAD} means`);
  });
});

describe("a place in line", () => {
  it("reads as a person says it", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(placeInLine)).toEqual(["next in line", "2nd in line", "3rd in line", "4th in line",
      "11th in line", "12th in line", "13th in line", "21st in line", "22nd in line", "103rd in line", "111th in line"]);
  });
});
