import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rendererDir } from "../test-utils/read-styles";

/* jsdom has no layout, so the rule is read from the sheet; setup-node-notice-live.mjs measures the
   boxes in the built app. */

const sheet = readFileSync(join(rendererDir(), "styles", "onboarding.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const declarations = (selector: string) => [...sheet.matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.split(/,(?![^()]*\))/).some((s) => s.replace(/\s+/g, " ").trim() === selector))
  .map((m) => m[2]!).join(";");

describe("an agent card's foot", () => {
  it("is laid out on a line of its own under the head", () => {
    expect(declarations(".agent-card-signin")).toMatch(/(?:^|;)\s*width:\s*100%/);
    expect(declarations(".agent-card:has(> .agent-card-signin)")).toMatch(/(?:^|;)\s*flex-wrap:\s*wrap/);
  });
});
