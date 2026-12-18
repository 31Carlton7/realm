import { describe, expect, it } from "vitest";
import { bashRuleContent, commandPrefix } from "./always-scope";

describe("Allow always scopes", () => {
  it("takes the program and its first word, cut at a colon, as the prefix", () => {
    // THE MUTANT: the whole first word, and `pnpm db:*` becomes `pnpm db:migrate:*`.
    expect(commandPrefix("pnpm db:migrate --env staging")).toBe("pnpm db");
    expect(commandPrefix("  git push origin main")).toBe("git push");
    expect(commandPrefix("ls")).toBe("ls");
    expect(commandPrefix("   ")).toBeNull();
  });

  it("skips leading assignments and cd preambles to reach the first real program", () => {
    // THE MUTANT: take the first statement as written, and the card offers `A=1; B=$A/x;:*`.
    expect(commandPrefix("A=1; B=$A/x; git status")).toBe("git status");
    expect(commandPrefix('W=~/work/proj; L=$W/ledger;  git -C "$L" status')).toBe("git -C");
    expect(commandPrefix("cd ~/work/proj && pnpm vitest run")).toBe("pnpm vitest");
    expect(commandPrefix("cd ~/work/proj; NODE_ENV=test pnpm vitest run")).toBe("pnpm vitest");
    expect(commandPrefix("FOO=1 BAR=2 make build")).toBe("make build");
  });

  it("keeps a plain command's prefix as it was", () => {
    expect(commandPrefix("git log --oneline")).toBe("git log");
    expect(commandPrefix("git log | head -5")).toBe("git log");
    expect(commandPrefix("cd ~/work/proj")).toBe("cd ~/work/proj");
  });

  it("offers no prefix where none is safe", () => {
    expect(commandPrefix("A=1; B=$A/x")).toBeNull();
    expect(commandPrefix("(cd ~/work/proj && make)")).toBeNull();
    expect(commandPrefix('eval "$CMD"')).toBeNull();
    expect(commandPrefix("$(which node) script.js")).toBeNull();
    expect(commandPrefix('bash -c "rm -rf build"')).toBeNull();
  });

  it("keeps only the program when its first word is not plain text", () => {
    expect(commandPrefix('git "$SUB" --help')).toBe("git");
  });

  it("writes the exact command, the prefix rule, or the whole tool", () => {
    expect(bashRuleContent("command", " pnpm db:migrate --env staging ")).toBe("pnpm db:migrate --env staging");
    expect(bashRuleContent("prefix", "pnpm db:migrate --env staging")).toBe("pnpm db:*");
    expect(bashRuleContent("prefix", "cd ~/work/proj && pnpm vitest run")).toBe("pnpm vitest:*");
    expect(bashRuleContent("tool", "pnpm db:migrate --env staging")).toBeUndefined();
  });
});
