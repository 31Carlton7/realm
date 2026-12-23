import { describe, expect, it } from "vitest";
import { Methods, RpcRequestSchema, parseWireMessage } from "./rpc";
import { DelegationGroupSchema, TEAMMATE_BRIEF_MAX } from "./delegation";

describe("rpc envelope", () => {
  it("rejects garbage", () => {
    expect(() => parseWireMessage("{}")).toThrow();
    expect(RpcRequestSchema.safeParse({ id: 1 }).success).toBe(false);
  });
});

describe("sessions.send params (Plan 14 W5 — attachment-only messages)", () => {
  const schema = Methods["sessions.send"].params;
  const id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  it("accepts text alone and attachments alone", () => {
    expect(schema.safeParse({ id, text: "hi" }).success).toBe(true);
    expect(schema.safeParse({ id, text: "", attachments: [{ path: "/a.png", mime: "image/png" }] }).success).toBe(true);
  });
  it("REFUSES empty text with zero attachments — a message that says nothing at all", () => {
    // The named mutant: relaxing text.min(1) must not open the door to genuinely empty sends.
    expect(schema.safeParse({ id, text: "" }).success).toBe(false);
    expect(schema.safeParse({ id, text: "", attachments: [] }).success).toBe(false);
  });
});

describe("laya.record params", () => {
  const schema = Methods["laya.record"].params;
  const simulatorId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  it("takes apps by the names they call themselves, or none for the app in front", () => {
    expect(schema.parse({ simulatorId })).toEqual({ simulatorId, apps: [] });
    expect(schema.parse({ simulatorId, apps: [" Instagram ", "TikTok"] }).apps).toEqual(["Instagram", "TikTok"]);
  });
  it("refuses a name with no letter or digit in it — it would fold to the home screen's nothing", () => {
    for (const bad of ["…", " - ", "!!"]) expect(schema.safeParse({ simulatorId, apps: [bad] }).success, bad).toBe(false);
  });
});

describe("delegation.addTeammate params", () => {
  const schema = Methods["delegation.addTeammate"].params;
  const sessionId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  it("needs only the session: the harness, the model and the brief are the session's own when left out, and the checkout is its folder", () => {
    expect(schema.parse({ sessionId })).toEqual({ sessionId, newWorktree: false });
    expect(schema.parse({ sessionId, agentKind: "codex", model: " gpt-6-luna ", brief: "  Write the tests ", newWorktree: true }))
      .toEqual({ sessionId, agentKind: "codex", model: "gpt-6-luna", brief: "Write the tests", newWorktree: true });
  });
  it("refuses a brief longer than one line of the picker can hold, and a harness Realm does not have", () => {
    expect(schema.safeParse({ sessionId, brief: "x".repeat(TEAMMATE_BRIEF_MAX) }).success).toBe(true);
    expect(schema.safeParse({ sessionId, brief: "x".repeat(TEAMMATE_BRIEF_MAX + 1) }).success).toBe(false);
    expect(schema.safeParse({ sessionId, agentKind: "notanagent" }).success).toBe(false);
  });
});

describe("delegation groups and reports", () => {
  const id = "01J0000000000000000000000A";
  const member = { sessionId: id, title: "Check", outcome: "done", summary: "Done." };
  const group = { id, status: "delivered", startedAt: 1, completedAt: 2, elapsedMs: 1, members: [member] };
  it("reads a group stored before the card's fields as it was", () => {
    expect(DelegationGroupSchema.parse(group).members[0]).toEqual(member);
  });
  it("carries a takeaway, files, a pull request and a time when the server has them", () => {
    const fields = { takeaway: "It works.", files: ["/a/b.md"], pr: { owner: "acme", repo: "widgets", number: 42 }, elapsedMs: 5 };
    expect(DelegationGroupSchema.parse({ ...group, members: [{ ...member, ...fields }] }).members[0]).toEqual({ ...member, ...fields });
    expect(() => DelegationGroupSchema.parse({ ...group, members: [{ ...member, pr: { owner: "acme", repo: "widgets", number: 0 } }] })).toThrow();
  });
  it("fetches one member's full report, or null", () => {
    expect(Methods["delegation.report"].params.parse({ sessionId: id, groupId: id, childId: id })).toEqual({ sessionId: id, groupId: id, childId: id });
    expect(Methods["delegation.report"].result.parse({ report: null })).toEqual({ report: null });
    expect(Methods["delegation.report"].result.parse({ report: { text: "All.", takeaway: "All.", files: [] } }).report).toEqual({ text: "All.", takeaway: "All.", files: [] });
  });
});

describe("delegation.children result", () => {
  it("reads a server from before dismissal existed as nothing dismissed", () => {
    expect(Methods["delegation.children"].result.parse({ children: [] })).toEqual({ children: [], dismissed: [], nextBefore: null });
  });
  it("pages by a limit and a cursor, either left out, null asking for every one", () => {
    const params = Methods["delegation.children"].params;
    const id = "01J0000000000000000000000A";
    expect(params.parse({ sessionId: id })).toEqual({ sessionId: id });
    expect(params.parse({ sessionId: id, limit: null })).toEqual({ sessionId: id, limit: null });
    expect(params.parse({ sessionId: id, limit: 5, before: { createdAt: 9, id } })).toEqual({ sessionId: id, limit: 5, before: { createdAt: 9, id } });
    expect(() => params.parse({ sessionId: id, limit: 0 })).toThrow();
    expect(() => params.parse({ sessionId: id, before: { createdAt: 9 } })).toThrow();
    expect(Methods["delegation.children"].result.parse({ children: [], nextBefore: { createdAt: 9, id } }).nextBefore).toEqual({ createdAt: 9, id });
    expect(Methods["delegation.children"].result.parse({ children: [], total: 25 }).total).toBe(25);
    expect(() => Methods["delegation.children"].result.parse({ children: [], total: -1 })).toThrow();
  });
});

describe("cli.status result", () => {
  const row = { kind: "claude", installed: true, version: "2.1.355 (Claude Code)", binPath: null, provenance: "npm", latest: null,
    updateAvailable: false, action: "none", command: null, refusal: null };
  const skipped = { binPath: "/Users/ada/.local/bin/claude", version: "2.1.300", command: "claude update" };

  it("keeps the claude Realm passed over, with or without a command, and a row with none", () => {
    expect(Methods["cli.status"].result.parse({ rows: [{ ...row, skipped }] }).rows[0]?.skipped).toEqual(skipped);
    expect(Methods["cli.status"].result.parse({ rows: [{ ...row, skipped: { ...skipped, command: null } }] }).rows[0]?.skipped?.command).toBe(null);
    expect(Methods["cli.status"].result.parse({ rows: [row] }).rows[0]?.skipped).toBeUndefined();
  });

  it("refuses a passed-over claude with no path", () => {
    expect(() => Methods["cli.status"].result.parse({ rows: [{ ...row, skipped: { version: "2.1.300", command: null } }] })).toThrow();
  });
});
