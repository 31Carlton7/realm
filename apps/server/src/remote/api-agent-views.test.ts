import { describe, expect, it } from "vitest";
import { AGENT_VIEW_SOURCE_MAX, AGENT_VIEW_STATE_MAX, AGENT_VIEW_TITLE_MAX, type MethodName, type Session } from "@realm/contracts";
import { MobileCalls } from "@realm/remote";
import { MobileApi, MobileError } from "./api";
import { channel, fakeRpc, item, session, space } from "./api.test-fakes";

/**
 * A view the agent wrote, on the phone: mobile.v1 hands the page and its policy back rather than serving
 * it, and keeps what the view saves in the desktop's own row for it.
 */

const api = () => new MobileApi({ macName: () => "Test Mac", reportsDir: "/nonexistent", realmHome: "/nonexistent", dev: false });
const S = "01JSESSION00000000000000000";
const place = { sessionId: S, viewId: "m-1:0:0a1b2c3d" };
const theme = { mode: "dark" as const, variables: { "--bg": "#111111" } };

function rig(more: Partial<Record<MethodName, (p: never) => unknown>>) {
  const asked: [string, unknown][] = [];
  const wrapped = Object.fromEntries(Object.entries(more).map(([m, fn]) => [m, (p: never) => { asked.push([m, p]); return fn(p); }]));
  const sessions: Session[] = [session(S, "s1")];
  const rpc = fakeRpc({ spaces: [space("s1")], sessions, items: sessions.map((s) => item(s.id, s.spaceId, "title")) }, wrapped);
  const call = (method: string, params: unknown) => api().handle(channel(rpc), method, params);
  return { call, asked };
}

describe("session.agentView", () => {
  it("is the Mac's page for the view in that session, with its policy and whether it kept a state", async () => {
    const r = rig({ "agentViews.page": () => ({ html: "<p>page</p>", csp: "default-src 'none'", kept: true }) });
    expect(await r.call("session.agentView", { id: S, viewId: place.viewId, source: "<p>v</p>", theme })).toEqual({ html: "<p>page</p>", csp: "default-src 'none'", kept: true });
    expect(r.asked).toEqual([["agentViews.page", { html: "<p>v</p>", theme, place }]]);
  });

  it("is refused for a session the Mac does not have, before any view is read", async () => {
    const r = rig({ "agentViews.page": () => ({ html: "", csp: "", kept: false }) });
    await expect(r.call("session.agentView", { id: "01JNOSUCHSESSION0000000000", viewId: place.viewId, source: "<p>v</p>", theme })).rejects.toBeInstanceOf(MobileError);
    expect(r.asked).toEqual([]);
  });
});

describe("session.agentViewSave", () => {
  it("saves into the kept row, making it first only where there is none", async () => {
    let kept = false;
    const r = rig({
      "agentViews.save": () => ({ ok: kept }),
      "agentViews.keep": () => { kept = true; return { ref: "01JAGENTVIEW00000000000000" }; },
    });
    const params = { id: S, viewId: place.viewId, title: "Budget", source: "<p>v</p>", state: { own: { n: 1 } } };
    expect(await r.call("session.agentViewSave", params)).toEqual({ ok: true });
    expect(r.asked.map(([m]) => m)).toEqual(["agentViews.save", "agentViews.keep", "agentViews.save"]);
    expect(r.asked[1]![1]).toEqual({ ...place, title: "Budget", source: "<p>v</p>" });
    r.asked.length = 0;
    expect(await r.call("session.agentViewSave", params)).toEqual({ ok: true });
    expect(r.asked.map(([m]) => m)).toEqual(["agentViews.save"]);
  });

  it("clears the state of that view in that session", async () => {
    const r = rig({ "agentViews.clear": () => ({ ok: true }) });
    expect(await r.call("session.agentViewClear", { id: S, viewId: place.viewId })).toEqual({ ok: true });
    expect(r.asked).toEqual([["agentViews.clear", place]]);
  });
});

describe("mobile.v1 holds a view to the desktop's limits", () => {
  const view = MobileCalls["session.agentView"].params;
  const save = MobileCalls["session.agentViewSave"].params;
  const base = { id: S, viewId: place.viewId, theme };

  it("takes a source up to the desktop's length, and no longer", () => {
    expect(view.safeParse({ ...base, source: "x".repeat(AGENT_VIEW_SOURCE_MAX) }).success).toBe(true);
    expect(view.safeParse({ ...base, source: "x".repeat(AGENT_VIEW_SOURCE_MAX + 1) }).success).toBe(false);
  });

  it("takes a title and a control's value up to the desktop's lengths, and nothing besides own and controls", () => {
    const ok = { id: S, viewId: place.viewId, source: "<p>v</p>", title: "t".repeat(AGENT_VIEW_TITLE_MAX), state: { controls: { a: "x".repeat(AGENT_VIEW_STATE_MAX) } } };
    expect(save.safeParse(ok).success).toBe(true);
    expect(save.safeParse({ ...ok, title: "t".repeat(AGENT_VIEW_TITLE_MAX + 1) }).success).toBe(false);
    expect(save.safeParse({ ...ok, state: { controls: { a: "x".repeat(AGENT_VIEW_STATE_MAX + 1) } } }).success).toBe(false);
    expect(save.safeParse({ ...ok, state: { own: 1, more: 2 } }).success).toBe(false);
  });
});
