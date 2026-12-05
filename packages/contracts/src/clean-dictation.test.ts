import { describe, expect, it } from "vitest";
import { cleanDictation } from "./clean-dictation";

describe("cleanDictation", () => {
  it.each([
    ["Um, so I think we should fix the login test.", "So I think we should fix the login test."],
    ["Uh, can you, um, rename the helper and, uh, update its callers?", "Can you rename the helper and update its callers?"],
    ["I I think the flaky one is the checkpoint test.", "I think the flaky one is the checkpoint test."],
    ["Run the, the build again and then, um.", "Run the build again and then."],
    ["You know, it keeps failing on CI.", "It keeps failing on CI."],
    ["It only fails under load, you know.", "It only fails under load."],
    ["The pane is, you know, a little too wide.", "The pane is a little too wide."],
    ["Er, open session.ts and, erm, find the queue.", "Open session.ts and find the queue."],
    ["Okay. Um, next we should, uh, uh, ship it.", "Okay. Next we should ship it."],
    ["Ah, wait, it's the the cache.", "Wait, it's the cache."],
    ["We   should  merge it , then tag it .", "We should merge it, then tag it."],
    ["um fix the uh login test", "fix the login test"],
    ["Uh.", ""],
  ])("%s", (raw, cleaned) => {
    expect(cleanDictation(raw)).toBe(cleaned);
  });

  it.each([
    ["Uh-huh, that's the one I meant."],
    ["You know what I mean, the second tab."],
    ["Do you know where the logs go?"],
    ["Rewrite the worker in Erlang."],
    ["Grab my umbrella from the hall."],
    ["Errors in the ahead-of-time build."],
    ["I know that that works, and what it is is a race."],
    ["No, no, keep the old one."],
    ["Bump it from 2 2 to 3."],
    ["Name it user_um_count in clean.ts."],
  ])("keeps every real word: %s", (raw) => {
    expect(cleanDictation(raw)).toBe(raw);
  });

  it("keeps the lines it was given", () => {
    expect(cleanDictation("First, um, run the tests.\nThen, uh, the build.")).toBe("First run the tests.\nThen the build.");
  });

  it("is instant on a few minutes of talking", () => {
    const minutes = "Um, so I I think we should, you know, look at the queue, uh, before we ship. ".repeat(60);
    const started = performance.now();
    cleanDictation(minutes);
    expect(performance.now() - started).toBeLessThan(20);
  });
});
