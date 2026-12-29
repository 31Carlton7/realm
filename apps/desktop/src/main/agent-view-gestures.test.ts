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

describe("agent view gestures: Enter and Space count only in a view the person put focus in", () => {
  const g = () => agentViewGestures(() => 0);

  it("drops a key press in a view nobody armed, the one a view that focuses itself would catch", () => {
    const b = g();
    // THE MUTANT: record keys unarmed, and a view that steals focus sends on the person's Space.
    expect(b.record(1, VIEW, "key")).toBe(false);
    expect(b.spend(1, VIEW)).toBe(false);
  });

  it("keeps a key press once armed, and a pointer press always", () => {
    const b = g();
    expect(b.record(1, VIEW, "pointer")).toBe(true);
    expect(b.spend(1, VIEW)).toBe(true);
    b.arm(1, VIEW, true);
    expect(b.armed(1, VIEW)).toBe(true);
    expect(b.record(1, VIEW, "key")).toBe(true);
    expect(b.spend(1, VIEW)).toBe(true);
  });

  it("disarms, per window and per view, and forgets a window's arming when it goes", () => {
    const b = g();
    b.arm(1, VIEW, true);
    expect(b.armed(1, OTHER)).toBe(false);
    expect(b.armed(2, VIEW)).toBe(false);
    b.arm(1, `${VIEW}#x`, false);
    // THE MUTANT: ignore a disarm, and a view stays armed after the person left it.
    expect(b.record(1, VIEW, "key")).toBe(false);
    b.arm(1, VIEW, true);
    b.arm(1, OTHER, true);
    b.arm(2, VIEW, true);
    b.disarmAll(1);
    // THE MUTANT: disarm only one view, and another stays armed after the person typed in Realm's page.
    expect(b.armed(1, VIEW) || b.armed(1, OTHER)).toBe(false);
    expect(b.armed(2, VIEW)).toBe(true);
    b.arm(1, VIEW, true);
    b.forget(1);
    expect(b.armed(1, VIEW)).toBe(false);
    expect(b.arm(1, "about:srcdoc", true)).toBe(false);
  });
});
