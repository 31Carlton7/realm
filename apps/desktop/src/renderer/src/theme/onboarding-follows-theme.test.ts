import { describe, expect, it } from "vitest";
import { THEME_VARS } from "@realm/ui/src/themes";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** A theme is written as inline properties on the root (`applyTheme`). A rule that states one of
 *  those properties again on a setup surface wins over the root for everything under it, so the
 *  setup screens would draw Realm's own palette under Rosé Pine or One. */
describe("the setup screens follow the chosen theme", () => {
  const rules = [...`${readTokens()}\n${readStyles()}`.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }))
    .filter((r) => /onboarding/.test(r.selector));

  it("restates none of the theme's colours on an onboarding surface", () => {
    expect(rules.length).toBeGreaterThan(0);
    const restated = rules.flatMap((r) => THEME_VARS
      .filter((name) => new RegExp(`(?:^|[;\\s])${name}\\s*:`).test(r.body))
      .map((name) => `${r.selector} ${name}`));
    expect(restated).toEqual([]);
  });

  it("fills its primary button with the theme's accent, and writes on it in the theme's ink for it", () => {
    const primary = rules.filter((r) => r.selector.endsWith(".ob-btn.primary")).map((r) => r.body).join(";");
    expect(primary).toMatch(/background:\s*var\(--accent-fill\)/);
    // A light accent (Rosé Pine's lavender) needs dark ink; white on it is unreadable.
    expect(primary).toMatch(/(?:^|;)\s*color:\s*var\(--on-accent\)/);
  });
});
