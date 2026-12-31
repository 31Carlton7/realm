import { beforeEach, describe, expect, it } from "vitest";
import { forgetScroll, recallScroll, rememberScroll } from "../panes/scroll-memory";
import { giveSession, takeSession } from "./session-handoff";

describe("a session's draft and place go with it to another window", () => {
  beforeEach(() => { localStorage.clear(); forgetScroll("s1"); });

  it("carries the draft, its attachments and the reading place, and is taken once", () => {
    rememberScroll("s1", { top: 420, atEnd: false, from: 3 });
    giveSession(localStorage, "s1", {
      drafts: { s1: "half a thought", s2: "not this one" },
      pendingAttachments: { s1: [{ path: "/tmp/a.png" }] },
    });
    forgetScroll("s1");
    const draft = takeSession(localStorage, "s1");
    expect(draft).toEqual({ drafts: "half a thought", pendingAttachments: [{ path: "/tmp/a.png" }] });
    expect(recallScroll("s1")).toEqual({ top: 420, atEnd: false, from: 3 });
    expect(takeSession(localStorage, "s1")).toBeNull();
  });

  it("hands over nothing for a session that had nothing", () => {
    giveSession(localStorage, "s1", {});
    expect(takeSession(localStorage, "s1")).toEqual({});
    expect(recallScroll("s1")).toBeNull();
    expect(takeSession(localStorage, "s9")).toBeNull();
  });
});
