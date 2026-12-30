import { beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { AskAnswers, AskCard, SessionEvent } from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { openDatabase } from "../db/database";
import { BrowserPermissionBroker } from "../browsers/permissions";
import { McpServersStore } from "../store/mcp";
import { SettingsStore } from "../store/settings";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import { McpService } from "./service";
import { createConnectionTools } from "./connection-tools";

/**
 * The five connection tools over the real `McpService`, its real stores and the real permission broker.
 * Testing a connection is a stand-in that records what it was asked: nothing here starts a server or
 * calls an address.
 *
 * The named mutants:
 *
 *   - a value or address left in connection_list / connection_tools → "never says a secret"
 *   - the space check dropped                   → "reads another space's connection as one that does not exist"
 *   - the off-in-this-space check dropped        → "tests only a connection that is on in this space"
 *   - the person's-turn check dropped            → "refuses in a turn the person did not start"
 *   - the card dropped                           → "asks before switching, unless the session is on Full access"
 *   - Always kept per tool, or per command alone → "remembers Always for that exact command line only" / "address only"
 *   - a key taken from the arguments             → "takes no key in its arguments"
 *   - the key card's answers sent back           → "asks for keys on Realm's own card and never hands them back"
 */

const WORK = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SCHOOL = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
/** Never a real key: every assertion about it is that it is NOT somewhere. */
const KEY = "pat-do-not-leak-me-0123456789";

let mcp: McpService;
let tools: WorkspaceToolGroup;
let personTurn: boolean;
let mode: string;
let answer: "allow" | "allow_always" | "deny";
let keyAnswers: AskAnswers | null;
let cards: { toolName: string; title: string; ask?: AskCard }[];
let events: SessionEvent[];
let tested: string[];
let relisted: string[];
let broadcasts: string[];

beforeEach(() => {
  const db = openDatabase(join(tempDir("realm-conn-tools-"), "realm.db"));
  const spaces = [WORK, SCHOOL];
  mcp = new McpService({ servers: new McpServersStore(db), settings: new SettingsStore(db),
    scopes: { profileIdOf: (id) => (spaces.includes(id) ? "P" : null), spaceIdsOf: () => spaces, allSpaceIds: () => spaces } });
  personTurn = true;
  mode = "default";
  answer = "allow";
  keyAnswers = null;
  cards = [];
  events = [];
  tested = [];
  relisted = [];
  broadcasts = [];
  const broker: BrowserPermissionBroker = new BrowserPermissionBroker({
    permissionMode: () => mode,
    emit: (_id: string, ev: SessionEvent) => {
      events.push(ev);
      if (ev.type !== "permission_request") return;
      const p = ev.payload as { requestId: string; toolName: string; title: string; ask?: AskCard };
      cards.push({ toolName: p.toolName, title: p.title, ...(p.ask ? { ask: p.ask } : {}) });
      queueMicrotask(() => {
        if (p.ask) broker.resolve(p.requestId, keyAnswers ? "allow" : "deny", keyAnswers ?? undefined);
        else broker.resolve(p.requestId, answer);
      });
    },
  });
  tools = createConnectionTools({
    mcp: Object.assign(Object.create(mcp) as McpService, {
      test: async (id: string) => { tested.push(id); return { reached: true, detail: "reached: Airtable 1.2" }; },
    }),
    broker,
    sessions: { personStartedTurn: () => personTurn, turnHasFyis: () => false },
    turnOrigin: () => "a message from @polish",
    policyChanged: (spaceId) => { relisted.push(spaceId); },
    rpc: { broadcast: (event: string) => { broadcasts.push(event); } },
  });
});

const call = (tool: string, args: unknown, space = WORK) => tools.handlers[tool]!({ sessionId: "sess-1", spaceId: space }, args);
const text = (r: CallToolResult) => (r.content[0] as { text: string }).text;
const airtable = () => mcp.add({ name: "airtable", transport: "stdio", command: "/usr/bin/node", args: ["/abs/s.mjs", `--token=${KEY}`], env: { AIRTABLE_API_KEY: KEY } }, WORK);
const vercel = () => mcp.add({ name: "vercel", transport: "http", url: `https://mcp.vercel.com/${KEY}`, headers: { Authorization: `Bearer ${KEY}` } }, WORK);

describe("connection_list and connection_tools", () => {
  it("lists this space's connections by name and state, with the names of their keys", async () => {
    const a = airtable();
    const res = await call("connection_list", {});
    expect(res.isError).toBe(false);
    expect(text(res)).toContain(`airtable — id ${a.id}, stdio, on in this space`);
    expect(text(res)).toContain("keys set: AIRTABLE_API_KEY");
  });

  it("never says a secret, an address or a command line", async () => {
    const a = airtable();
    const v = vercel();
    mcp["d"].servers.setTools(a.id, [{ name: "list_bases", description: "Lists every base." }]);
    mcp["d"].servers.setTools(v.id, [{ name: "deploy", description: "Deploys a project." }]);
    const listed = text(await call("connection_list", {}));
    const toolsOf = text(await call("connection_tools", {}));
    const one = text(await call("connection_tools", { connection: v.id }));
    for (const out of [listed, toolsOf, one]) {
      expect(out).not.toContain(KEY);
      expect(out).not.toContain("mcp.vercel.com");
      expect(out).not.toContain("/abs/s.mjs");
      expect(out).not.toContain("Bearer");
    }
    expect(toolsOf).toContain("list_bases — Lists every base.");
  });

  it("reads another space's connection as one that does not exist", async () => {
    const a = airtable();
    expect(text(await call("connection_list", {}, SCHOOL))).not.toContain("airtable");
    const other = mcp.add({ name: "school_only", transport: "http", url: "https://mcp.example.com/mcp" }, SCHOOL);
    for (const [tool, args] of [["connection_tools", { connection: other.id }], ["connection_test", { connection: other.id }],
      ["connection_set_enabled", { connection: other.id, enabled: true }]] as const) {
      const res = await call(tool, args);
      expect(res.isError).toBe(true);
      expect(text(res)).toContain(`no connection ${other.id} in this space`);
    }
    expect(text(await call("connection_list", {}))).not.toContain("school_only");
    expect(tested).toEqual([]);
    expect(cards).toEqual([]);
    expect(mcp.isEnabled(SCHOOL, other.id)).toBe(true);
    expect(mcp.isEnabled(WORK, a.id)).toBe(true);
  });
});

describe("connection_test", () => {
  it("tests a connection by name and says what happened", async () => {
    const a = airtable();
    const res = await call("connection_test", { connection: "airtable" });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain("reached: Airtable 1.2");
    expect(tested).toEqual([a.id]);
  });

  it("tests only a connection that is on in this space", async () => {
    const a = airtable();
    mcp.setEnabled(WORK, a.id, false);
    const res = await call("connection_test", { connection: a.id });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("off in this space");
    expect(tested).toEqual([]);
  });
});

describe("connection_set_enabled", () => {
  it("switches a connection in this space after the card, and re-lists this space's sessions", async () => {
    const a = airtable();
    const res = await call("connection_set_enabled", { connection: "airtable", enabled: false });
    expect(res.isError).toBe(false);
    expect(cards.map((c) => [c.toolName, c.title])).toEqual([["connection_set_enabled", "Turn off the connection airtable in this space"]]);
    expect(mcp.isEnabled(WORK, a.id)).toBe(false);
    expect(mcp.isEnabled(SCHOOL, a.id)).toBe(false);
    expect(relisted).toEqual([WORK]);
    expect(broadcasts).toEqual(["mcp.changed"]);
  });

  it("refuses in a turn the person did not start, before any card", async () => {
    const a = airtable();
    personTurn = false;
    const res = await call("connection_set_enabled", { connection: a.id, enabled: false });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("this turn was started by a message from @polish");
    expect(cards).toEqual([]);
    expect(mcp.isEnabled(WORK, a.id)).toBe(true);
  });

  it("asks before switching, unless the session is on Full access, and changes nothing when told no", async () => {
    const a = airtable();
    answer = "deny";
    const denied = await call("connection_set_enabled", { connection: a.id, enabled: false });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toContain("the user denied this action");
    expect(mcp.isEnabled(WORK, a.id)).toBe(true);
    expect(relisted).toEqual([]);
    mode = "bypassPermissions";
    expect((await call("connection_set_enabled", { connection: a.id, enabled: false })).isError).toBe(false);
    expect(cards).toHaveLength(1);
    expect(mcp.isEnabled(WORK, a.id)).toBe(false);
  });
});

describe("connection_add", () => {
  const linear = { name: "linear", transport: "http", url: "https://mcp.linear.app/mcp" };

  it("adds a connection in this space, on here, after the card", async () => {
    const res = await call("connection_add", linear);
    expect(res.isError).toBe(false);
    const added = mcp.list(WORK).servers.find((s) => s.name === "linear")!;
    expect(added.enabled).toBe(true);
    expect(added.url).toBe("https://mcp.linear.app/mcp");
    expect(text(res)).toContain(`id ${added.id}`);
    expect(cards.map((c) => c.toolName)).toEqual(["connection_add"]);
    expect(relisted).toEqual([WORK]);
    expect(broadcasts).toEqual(["mcp.changed"]);
  });

  it("refuses in a turn the person did not start, before any card", async () => {
    personTurn = false;
    const res = await call("connection_add", linear);
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("this turn was started by a message from @polish");
    expect(cards).toEqual([]);
    expect(mcp.list(WORK).servers).toEqual([]);
  });

  it("asks before adding, unless the session is on Full access, and adds nothing when told no", async () => {
    answer = "deny";
    const denied = await call("connection_add", linear);
    expect(denied.isError).toBe(true);
    expect(mcp.list(WORK).servers).toEqual([]);
    mode = "bypassPermissions";
    expect((await call("connection_add", linear)).isError).toBe(false);
    expect(cards).toHaveLength(1);
    expect(mcp.list(WORK).servers.map((s) => s.name)).toEqual(["linear"]);
  });

  it("remembers Always for that exact command line only", async () => {
    answer = "allow_always";
    const stdio = (name: string, command: string, args: string[]) => call("connection_add", { name, transport: "stdio", command, args });
    expect((await stdio("a", "npx", ["-y", "server-a"])).isError).toBe(false);
    expect(cards).toHaveLength(1);
    expect((await stdio("b", "npx", ["-y", "server-b"])).isError).toBe(false);
    expect(cards).toHaveLength(2);
    expect((await stdio("c", "uvx", ["-y", "server-a"])).isError).toBe(false);
    expect(cards).toHaveLength(3);
    expect((await stdio("a2", "npx", ["-y", "server-a"])).isError).toBe(false);
    expect(cards).toHaveLength(3);
    expect(cards.map((c) => c.toolName)).toEqual(["connection_add", "connection_add", "connection_add"]);
  });

  it("remembers Always for that exact address only", async () => {
    answer = "allow_always";
    const http = (name: string, url: string) => call("connection_add", { name, transport: "http", url });
    expect((await http("a", "https://mcp.linear.app/mcp")).isError).toBe(false);
    expect((await http("b", "https://mcp.example.com/mcp")).isError).toBe(false);
    expect(cards).toHaveLength(2);
    expect((await http("a2", "https://mcp.linear.app/mcp")).isError).toBe(false);
    expect(cards).toHaveLength(2);
  });

  it("takes no key in its arguments", async () => {
    for (const args of [
      { ...linear, headers: { Authorization: `Bearer ${KEY}` } },
      { name: "airtable", transport: "stdio", command: "npx", args: ["-y", "airtable-mcp"], env: { AIRTABLE_API_KEY: KEY } },
      { name: "airtable", transport: "stdio", command: "npx", args: ["-y", "airtable-mcp", `--token=${KEY}`] },
      { name: "exa", transport: "http", url: `https://mcp.exa.ai/mcp?exaApiKey=${KEY}` },
    ]) {
      const res = await call("connection_add", args);
      expect(res.isError, JSON.stringify(args)).toBe(true);
      expect(text(res)).not.toContain(KEY);
    }
    expect(cards).toEqual([]);
    expect(mcp.list(WORK).servers).toEqual([]);
  });

  it("asks for keys on Realm's own card, stores them, and never hands them back", async () => {
    keyAnswers = { AIRTABLE_API_KEY: KEY };
    const res = await call("connection_add", { name: "airtable", transport: "stdio", command: "npx", args: ["-y", "airtable-mcp"], keys: ["AIRTABLE_API_KEY"] });
    expect(res.isError).toBe(false);
    const ask = cards.find((c) => c.ask)!.ask!;
    expect(ask.questions).toEqual([expect.objectContaining({ id: "AIRTABLE_API_KEY", kind: "text", secret: true, required: true })]);
    const added = mcp.list(WORK).servers.find((s) => s.name === "airtable")!;
    expect(added.envKeys).toEqual(["AIRTABLE_API_KEY"]);
    expect(mcp["d"].servers.get(added.id)!.secrets).toEqual({ AIRTABLE_API_KEY: KEY });
    expect(JSON.stringify(res)).not.toContain(KEY);
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it("adds nothing when the person does not fill the keys in", async () => {
    keyAnswers = null;
    const res = await call("connection_add", { ...linear, keys: ["Authorization"] });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Connections page");
    expect(mcp.list(WORK).servers).toEqual([]);
  });

  it("says so when the name is taken, and adds nothing", async () => {
    airtable();
    const res = await call("connection_add", { name: "airtable", transport: "http", url: "https://mcp.example.com/mcp" });
    expect(res.isError).toBe(true);
    expect(mcp.list(WORK).servers).toHaveLength(1);
  });
});
