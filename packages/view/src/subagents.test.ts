import { describe, expect, it } from "vitest";
import { TEAMMATE_CONTEXT_HEAD, writtenGoal } from "./subagents";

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
