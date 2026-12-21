import { describe, expect, it } from "vitest";
import { CATEGORY_COPY } from "./settings-index";

describe("Settings ▸ Notifications names the pull request categories", () => {
  it("labels a merge and failing checks, each in words of its own", () => {
    expect(CATEGORY_COPY.pr_merged.label).toBe("Pull requests merging");
    expect(CATEGORY_COPY.pr_checks_failed.label).toBe("Failing checks");
    expect(CATEGORY_COPY.pr_merged.desc).not.toBe(CATEGORY_COPY.pr_checks_failed.desc);
  });
});
