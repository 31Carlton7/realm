import { describe, expect, it } from "vitest";
import { newId, IdSchema } from "./ids";
import { SpaceSchema, ItemKindSchema, PAGE_REF_IDS, FAVICON_MAX_BYTES, QueuedPromptSchema, SessionListRowSchema, SessionSchema, isFaviconDataUrl, sessionListRow, type Session } from "./entities";
import { Methods } from "./rpc";

describe("entities", () => {
  it("IdSchema accepts ULIDs and rejects non-Crockford 26-char strings", () => {
    expect(IdSchema.safeParse(newId()).success).toBe(true);
    expect(IdSchema.safeParse("a".repeat(26)).success).toBe(false);
    expect(IdSchema.safeParse("I".repeat(26)).success).toBe(false);
    expect(IdSchema.safeParse("0".repeat(25)).success).toBe(false);
  });
  it("SpaceSchema requires a #rrggbb color", () => {
    const base = { id: newId(), profileId: newId(), name: "V", icon: "folder", sortOrder: 0, folderPath: "/tmp/x", layout: null, activeItemId: null, createdAt: 1, updatedAt: 1 };
    expect(SpaceSchema.safeParse({ ...base, color: "#ABCDEF" }).success).toBe(true);
    expect(SpaceSchema.safeParse({ ...base, color: "#abc" }).success).toBe(false);
    expect(SpaceSchema.safeParse({ ...base, color: "red" }).success).toBe(false);
  });
});

describe("isFaviconDataUrl — what a browser row may keep as its icon", () => {
  const b64 = (n: number) => Buffer.alloc(n, 7).toString("base64");

  it("takes the picture itself, base64, in one of the formats main recognises", () => {
    expect(isFaviconDataUrl(`data:image/png;base64,${b64(64)}`)).toBe(true);
    expect(isFaviconDataUrl(`data:image/x-icon;base64,${b64(64)}`)).toBe(true);
    expect(isFaviconDataUrl(`data:image/svg+xml;base64,${b64(64)}`)).toBe(true);
  });

  it("never an address: the window would have to fetch it, and its CSP admits no remote image", () => {
    // THE MUTANT: accept anything that names an image. A row holding a URL would have every tab ask
    // the site for it from the app's own session, days later, from a list the reader is scanning.
    expect(isFaviconDataUrl("https://www.google.com/favicon.ico")).toBe(false);
    expect(isFaviconDataUrl("data:image/svg+xml,%3Csvg%3E%3C/svg%3E")).toBe(false); // not base64
  });

  it("nothing that is not a picture, and nothing past the bound", () => {
    expect(isFaviconDataUrl(`data:text/html;base64,${b64(64)}`)).toBe(false);
    expect(isFaviconDataUrl("data:image/png;base64,")).toBe(false);
    expect(isFaviconDataUrl(`data:image/png;base64,${b64(FAVICON_MAX_BYTES)}`)).toBe(true);
    // THE MUTANT: no bound. The icon rides on every item list the sidebar fetches.
    expect(isFaviconDataUrl(`data:image/png;base64,${b64(FAVICON_MAX_BYTES + 3)}`)).toBe(false);
  });
});

describe("destination-page sentinels (Plan 12 W4)", () => {
  it("every page kind in PAGE_REF_IDS is a real item kind", () => {
    for (const kind of Object.keys(PAGE_REF_IDS)) expect(ItemKindSchema.safeParse(kind).success).toBe(true);
  });

  it("each sentinel passes IdSchema — items.create must accept it as a refId", () => {
    for (const id of Object.values(PAGE_REF_IDS)) expect(IdSchema.safeParse(id).success).toBe(true);
  });

  it("profile-page (Plan 14 W2) took the next free sentinel — …005 — without colliding with an existing one", () => {
    expect(PAGE_REF_IDS["profile-page"]).toBe("00000000000000000000000005");
    expect(Object.entries(PAGE_REF_IDS).filter(([k]) => k !== "profile-page").map(([, v]) => v)).not.toContain("00000000000000000000000005");
  });

  it("sentinels are distinct, and unmintable: their timestamp component is the 1970 epoch", () => {
    const ids = Object.values(PAGE_REF_IDS);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith("0000000000")).toBe(true); // newId()'s first 10 chars encode NOW
    expect(newId().startsWith("0000000000")).toBe(false);
  });
});

describe("a queued message", () => {
  it("reads as not held when the payload predates the field", () => {
    // THE MUTANT: `held` required — a queue broadcast by a server from before holds no longer parses.
    expect(QueuedPromptSchema.parse({ id: "q1", text: "hi", attachments: [], ts: 1 }).held).toBe(false);
  });

  it("moves to the end on a null anchor, and needs the anchor said either way", () => {
    const move = Methods["sessions.moveQueued"].params;
    expect(move.safeParse({ id: newId(), queuedId: "q1", before: null }).success).toBe(true);
    expect(move.safeParse({ id: newId(), queuedId: "q1", before: "q2" }).success).toBe(true);
    expect(move.safeParse({ id: newId(), queuedId: "q1" }).success).toBe(false);
  });

  it("refuses an edit to nothing at all on the wire", () => {
    const edit = Methods["sessions.editQueued"].params;
    expect(edit.safeParse({ id: newId(), queuedId: "q1", text: "", attachments: [] }).success).toBe(false);
    expect(edit.safeParse({ id: newId(), queuedId: "q1", text: "fixed" }).success).toBe(true);
  });

  it("a session's list row carries what the home's lists route and draw by, and none of its options or checkout", () => {
    expect(Object.keys(SessionListRowSchema.shape).sort()).toEqual(["activityAt", "agentKind", "createdAt", "dispatchedBy", "host", "id", "lastEventSeq", "progress", "seenSeq",
      "spaceId", "status", "teammateHome", "teammateId", "title", "updatedAt"]);
    const session: Session = SessionSchema.parse({ id: newId(), spaceId: newId(), projectId: newId(), agentKind: "fake", model: "fake-xl", effort: "high",
      permissionMode: "plan", fastMode: true, environmentId: newId(), cwd: "/work/repo", status: "idle", providerSessionId: "p-1", title: "Fix it",
      lastEventSeq: 9, seenSeq: 4, terminalItemId: newId(), dispatchedBy: { sessionId: newId(), kind: "agent_run" }, teammateId: newId(), teammateHome: false,
      activityAt: 3, accountId: "acct", createdAt: 1, updatedAt: 2 });
    const row = sessionListRow(session);
    // The checklist count is the server's to add, for a running session only (`SessionService.listRows`).
    expect(Object.keys(row).sort()).toEqual(Object.keys(SessionListRowSchema.shape).filter((k) => k !== "progress").sort());
    expect(SessionListRowSchema.strict().parse(row)).toEqual(row);
    expect(Methods["sessions.listAll"].result.element).toBe(SessionListRowSchema);
    expect(Methods["sessions.listAllFull"].result.element).toBe(SessionSchema);
  });
});
