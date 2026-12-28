import { describe, expect, it } from "vitest";
import { agentViewGestures } from "./agent-view-gestures";

const VIEW = "http://k1.agent-view.localhost:8788/v/abc";
const OTHER = "http://k2.agent-view.localhost:8788/v/def";

describe("agent view gestures: one real click allows one action, soon after", () => {
  const book = (at = { t: 0 }) => ({ at, g: agentViewGestures(() => at.t) });

  it("spends nothing with no gesture", () => {
    expect(book().g.spend(1, VIEW)).toBe(false);
  });

  it("spends a gesture once", () => {
    const { g } = book();
    g.record(1, VIEW);
    expect(g.spend(1, VIEW)).toBe(true);
    // THE MUTANT: keep the gesture on spend, and one click sends twice.
    expect(g.spend(1, VIEW)).toBe(false);
  });

  it("does not bank clicks: two gestures still allow one action", () => {
    const { g } = book();
    g.record(1, VIEW);
    g.record(1, VIEW);
    expect(g.spend(1, VIEW)).toBe(true);
    expect(g.spend(1, VIEW)).toBe(false);
  });

  it("refuses a gesture past its second", () => {
    const { at, g } = book();
    g.record(1, VIEW);
    at.t = 1001;
    // THE MUTANT: no age check, and a click banked minutes ago sends on a timer.
    expect(g.spend(1, VIEW)).toBe(false);
    g.record(1, VIEW);
    at.t = 2001;
    expect(g.spend(1, VIEW)).toBe(true);
  });

  it("never spends another view's or another window's gesture", () => {
    const { g } = book();
    g.record(1, OTHER);
    expect(g.spend(1, VIEW)).toBe(false);
    g.record(2, VIEW);
    expect(g.spend(1, VIEW)).toBe(false);
    expect(g.spend(2, VIEW)).toBe(true);
  });

  it("matches the page, not its hash, and takes nothing from a page that is not a view", () => {
    const { g } = book();
    g.record(1, `${VIEW}#moved`);
    expect(g.spend(1, VIEW)).toBe(true);
    expect(g.record(1, "about:srcdoc")).toBe(false);
    expect(g.record(1, "http://x.mcp-view.localhost:8788/v/abc")).toBe(false);
    expect(g.spend(1, "about:srcdoc")).toBe(false);
  });

  it("forgets a window's gestures when it goes", () => {
    const { g } = book();
    g.record(1, VIEW);
    g.forget(1);
    expect(g.spend(1, VIEW)).toBe(false);
  });
});
