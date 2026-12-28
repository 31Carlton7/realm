import { describe, expect, it } from "vitest";
import { ancestorUrls, fromAppView, viewNavigationAllowed } from "./app-views";

const VIEW = "http://3f9a1c2b4d5e6f70.mcp-view.localhost:51234/v/tok";

describe("a view's frame", () => {
  it("may reload itself, and go nowhere else", () => {
    expect(viewNavigationAllowed(VIEW, VIEW)).toBe(true);
    expect(viewNavigationAllowed(VIEW, "http://3f9a1c2b4d5e6f70.mcp-view.localhost:51234/v/tok?again=1")).toBe(true);
    // THE MUTANT: let a view's frame follow its own navigation, and it can show any site inside the
    // window, a fake Realm sign-in among them, or step onto another of Realm's loopback listeners.
    for (const target of ["https://phish.example/login", "http://127.0.0.1:8809/", "http://aaaaaaaaaaaaaaaa.mcp-view.localhost:51234/v/other",
      "http://3f9a1c2b4d5e6f70.mcp-view.localhost:9/v/tok", "file:///etc/passwd", "not a url"]) {
      expect(viewNavigationAllowed(VIEW, target), target).toBe(false);
    }
  });

  it("is the only frame the rule touches — a guide, a PDF, the frame's first load are left alone", () => {
    expect(viewNavigationAllowed("http://127.0.0.1:50000/p/tok/doc/guide.html", "https://example.com/")).toBe(true);
    expect(viewNavigationAllowed("", VIEW)).toBe(true);
    expect(viewNavigationAllowed("about:blank", VIEW)).toBe(true);
  });

  it("asks for nothing it is given", () => {
    expect(fromAppView(VIEW)).toBe(true);
    expect(fromAppView("http://127.0.0.1:50000/p/tok/doc/guide.html")).toBe(false);
    expect(fromAppView("file:///Applications/Realm.app/Contents/Resources/app/out/renderer/index.html")).toBe(false);
    expect(fromAppView(undefined)).toBe(false);
  });
});

const AGENT = "http://0123456789abcdef.agent-view.localhost:51234/v/tok";

describe("a view the agent wrote (DESIGN rule 3)", () => {
  it("leaves its own frame's navigations to the page's policy and the request guard", () => {
    // THE MUTANT: refuse here again and a view that sets location to a data: and an http address in
    // one tick crashes main (the nav part of agent-views-live.mjs). agent-view-requests.test.ts holds the refusal.
    for (const target of [AGENT, "https://phish.example/", "data:text/html,<p>x", "http://127.0.0.1:1/"]) {
      expect(viewNavigationAllowed(AGENT, target), target).toBe(true);
    }
  });

  // What main answers when Chromium asks. Chromium does not ask for every child: a srcdoc child and a
  // javascript: child of a view loaded live (agent-views-rtc-live.mjs, run 52302786155), so this is
  // not a rule that a view has no children.
  it("answers will-frame-navigate for the frames inside it with about:blank only", () => {
    expect(viewNavigationAllowed("about:blank", "about:blank", [AGENT])).toBe(true);
    for (const target of ["https://x.example/", "data:text/html,x", "blob:null/1", "about:srcdoc", AGENT]) {
      expect(viewNavigationAllowed("about:blank", target, [AGENT]), target).toBe(false);
      expect(viewNavigationAllowed("about:blank", target, ["about:blank", AGENT]), target).toBe(false);
    }
  });

  it("asks for nothing, whether it reports its address or its opaque origin", () => {
    expect(fromAppView(AGENT)).toBe(true);
    expect(fromAppView("null")).toBe(true);
  });

  it("reads a frame's parents nearest first", () => {
    const top = { url: "file:///index.html", parent: null };
    const view = { url: AGENT, parent: top };
    expect(ancestorUrls({ parent: view })).toEqual([AGENT, "file:///index.html"]);
    expect(ancestorUrls(null)).toEqual([]);
  });
});
