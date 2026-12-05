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

  it("writes the exact command, the prefix rule, or the whole tool", () => {
    expect(bashRuleContent("command", " pnpm db:migrate --env staging ")).toBe("pnpm db:migrate --env staging");
    expect(bashRuleContent("prefix", "pnpm db:migrate --env staging")).toBe("pnpm db:*");
    expect(bashRuleContent("tool", "pnpm db:migrate --env staging")).toBeUndefined();
  });
});
