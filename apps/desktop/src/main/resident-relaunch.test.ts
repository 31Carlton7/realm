import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { clearResidentRelaunch, markResidentRelaunch, RESIDENT_RELAUNCH_FILE, RESIDENT_RELAUNCH_MAX_AGE_MS, takeResidentRelaunch } from "./resident-relaunch";

describe("the relaunch after a ⌘Q install", () => {
  it("starts in the menu bar once, and the launch after that opens a window", () => {
    const dir = tempDir("realm-relaunch-");
    markResidentRelaunch(dir, 1_000);
    expect(takeResidentRelaunch(dir, 1_000 + 30_000)).toBe(true);
    // MUTANT: keep the note, and every launch from then on has no window.
    expect(takeResidentRelaunch(dir, 1_000 + 31_000)).toBe(false);
  });

  it("opens a window when the note is stale, and deletes it", () => {
    // An install that never relaunched: the next launch is someone opening Realm by hand.
    const dir = tempDir("realm-relaunch-");
    markResidentRelaunch(dir, 1_000);
    expect(takeResidentRelaunch(dir, 1_000 + RESIDENT_RELAUNCH_MAX_AGE_MS)).toBe(false);
    expect(existsSync(join(dir, RESIDENT_RELAUNCH_FILE))).toBe(false);
  });

  it("opens a window with no note, a cleared one, or one it cannot read", () => {
    const dir = tempDir("realm-relaunch-");
    expect(takeResidentRelaunch(dir, 1_000)).toBe(false);
    markResidentRelaunch(dir, 1_000);
    clearResidentRelaunch(dir);
    expect(takeResidentRelaunch(dir, 1_000)).toBe(false);
    writeFileSync(join(dir, RESIDENT_RELAUNCH_FILE), "soon");
    expect(takeResidentRelaunch(dir, 1_000)).toBe(false);
  });
});
