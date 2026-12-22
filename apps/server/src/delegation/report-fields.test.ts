import { homedir } from "node:os";
import { join } from "node:path";
import { fenceAgentOutput } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { reportFiles, reportPr, reportTakeaway, reportText } from "./report-fields";

describe("reportText", () => {
  it("takes the agent's words out of the stored section's fence", () => {
    const words = "Line one.\n\n<<<not-a-fence\nLine two.";
    expect(reportText(`## Agent X — finished\n\n${fenceAgentOutput(words, "a report")}\n\nFiles changed: none.`)).toBe(words);
  });

  it("is null for a section with no fenced output", () => {
    expect(reportText("## Agent X — finished\n\n(the agent produced no output)")).toBeNull();
  });
});

describe("reportTakeaway", () => {
  it("is the first line a delegated agent was asked to open with, after its verdict", () => {
    expect(reportTakeaway("**2 to fix**\nThe parser fails two fixtures. Both are date edge cases.\n\nDetails.")).toBe("The parser fails two fixtures.");
  });

  it.each([
    ["**Short answer:** yes, it ships today. The rest is polish.", "yes, it ships today."],
    ["Context first.\n\nShort answer: no. It needs a migration.", "no."],
    ["Intro.\n\n## Short answer\n\nThe cache is stale. Clear it.", "The cache is stale."],
    ["I read every hover. Short answer: three rows darken. The list is below.", "three rows darken."],
  ])("reads the sentence after a Short answer label in an older report: %j", (text, takeaway) => {
    expect(reportTakeaway(text)).toBe(takeaway);
  });

  it.each([
    ["## Short answers\n\n1. Yes, the cache is stale.", "Yes, the cache is stale."],
    ["It works. Short answers to your questions follow.", "It works."],
  ])("reads no label inside a longer word: %j", (text, takeaway) => {
    expect(reportTakeaway(text)).toBe(takeaway);
  });

  it("falls back to an older report's first sentence, past headings, rules, code and list markers", () => {
    expect(reportTakeaway("## Summary\n\n---\n```ts\nconst a = 1.\n```\n- I renamed the flag in config.ts. Tests pass.")).toBe("I renamed the flag in config.ts.");
  });

  it("ends a sentence inside its own emphasis", () => {
    expect(reportTakeaway("**1 to fix**\n\n**One missing check.** The rest passed.")).toBe("**One missing check.**");
  });

  it("keeps a line with no sentence end whole, and clips a long one", () => {
    expect(reportTakeaway("All green")).toBe("All green");
    expect(reportTakeaway("x".repeat(400))).toHaveLength(300);
  });

  it("is null when the report says nothing", () => {
    expect(reportTakeaway("**Done**\n\n")).toBeNull();
  });
});

describe("reportFiles", () => {
  it("resolves the realm-file block's paths against the agent's folder", () => {
    const text = "Done.\n\n```realm-file\n- `out/notes.md`\n~/shots/a.png\n/abs/b.pdf\nout/notes.md\n```\n";
    expect(reportFiles(text, "/work/tree")).toEqual(["/work/tree/out/notes.md", join(homedir(), "shots/a.png"), "/abs/b.pdf"]);
  });

  it("is empty for a report with no block", () => {
    expect(reportFiles("Changed out/notes.md.", "/work/tree")).toEqual([]);
  });
});

describe("reportPr", () => {
  it("is the first pull request the report links to", () => {
    expect(reportPr("Opened [the PR](https://github.com/acme/widgets/pull/42/files). Also https://github.com/acme/widgets/pull/7."))
      .toEqual({ owner: "acme", repo: "widgets", number: 42 });
  });

  it("is null without a pull request link", () => {
    expect(reportPr("See https://github.com/acme/widgets/issues/42 and acme/widgets#42.")).toBeNull();
  });
});
