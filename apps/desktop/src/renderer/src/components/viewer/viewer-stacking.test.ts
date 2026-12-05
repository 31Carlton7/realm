import { describe, expect, it } from "vitest";
import { readStyles, readTokens, zIndexOf } from "../../test-utils/read-styles";

const styles = readStyles();
const tokens = readTokens();
const layer = (selector: string): number => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bodies = [...styles.matchAll(new RegExp(`(?:^|\\}|\\*/)\\s*${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]!);
  expect(bodies.length, selector).toBeGreaterThan(0);
  return zIndexOf(bodies.join(" "), tokens);
};

describe("the media viewer's Send to list", () => {
  it("opens over the prompter it rises from", () => {
    expect(layer(".media-viewer-pick")).toBeGreaterThan(layer(".composer-dock"));
  });
});
