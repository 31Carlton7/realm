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

describe("an agent card", () => {
  it("keeps its action at its own width, so a long status wraps under the name instead of pushing it out", () => {
    expect(declarations(".agent-card-end")).toMatch(/(?:^|;)\s*flex:\s*none/);
    expect(declarations(":is(.onboarding-shell, .onboarding-ready-shell, .onboarding-sheet) .row-copy")).toMatch(/(?:^|;)\s*min-width:\s*0/);
  });

  it("cannot widen the step past the sheet with a line that never wraps", () => {
    expect(declarations(":is(.onboarding-shell, .onboarding-ready-shell, .onboarding-sheet) .agent-card")).toMatch(/(?:^|;)\s*min-width:\s*0\s*(?:;|$)/);
  });
});
