import { describe, expect, it } from "vitest";
import { readTokens } from "../test-utils/read-styles";

/** The window's frame (the rim round the sidebar, the panes and the side panel) wears exactly the
 *  prompter's lift, in both faces (the owner, 12-04): a stronger lift of its own was asked for and then
 *  taken back. THE MUTANTS: a value of its own back on `--shadow-frame`, in either face. */
const tokens = readTokens();

describe("the frame's lift", () => {
  it("is the prompter's lift, with no value of its own in either face", () => {
    const frames = [...tokens.matchAll(/--shadow-frame:\s*([^;]+);/g)].map((match) => match[1]!.trim());
    expect(frames).toEqual(["var(--shadow-raised)"]);
  });
});
