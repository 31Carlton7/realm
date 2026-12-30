import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { connectorById, connectorServerName, type McpServer } from "@realm/contracts";
import { tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import { openDatabase } from "../db/database";
import { McpServersStore } from "../store/mcp";
import { McpHub } from "../mcp/hub";
import { makeStubServer, type StubServerOptions } from "../mcp/fixtures/stub-server";
import { FRAME_TOOLS, readDesignFrame } from "./design-frame";

const PNG = Buffer.from("not really a png").toString("base64");
const TOOLS: Tool[] = FRAME_TOOLS.map((name) => ({ name, inputSchema: { type: "object" } }));
const text = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }] });
const refusal = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }], isError: true });
/** What Figma's desktop server answers for frame 12:408 of the open file. */
const FIGMA: Record<string, CallToolResult> = {
  get_metadata: text('<frame id="12:408" name="Hero / Desktop" x="0" y="0" width="1440" height="812"><text id="12:409" name="Title" /></frame>'),
  get_screenshot: { content: [{ type: "image", data: PNG, mimeType: "image/png" }] },
  get_design_context: text("export function Hero() { return <section className=\"rounded-2xl\" /> }"),
};

let servers: McpServersStore;
let home: string;
beforeEach(() => {
  servers = new McpServersStore(openDatabase(join(tempDir("realm-design-frame-"), "realm.db")));
  home = tempDir("realm-design-frame-home-");
});

/** The space's Figma desktop server, answered by a stub, called through a real hub. */
function figma(opts: StubServerOptions = {}, row: Partial<McpServer> = {}) {
  const calls: { tool: string; args: unknown }[] = [];
  const stub = makeStubServer({ tools: TOOLS, results: FIGMA, onCall: (tool, args) => calls.push({ tool, args }), ...opts });
  const name = connectorServerName(connectorById("figma-desktop")!);
  // One row per test; each call gets its own hub, so its own stub answers.
  const r = servers.list().find((s) => s.name === name) ?? servers.create({ name, transport: "http", command: "", args: [], url: "http://127.0.0.1:3845/mcp", secrets: {} });
  const hub = new McpHub({ servers, onStatus: () => {}, authHeaders: async () => ({}), makeTransport: async () => stub.connectInMemory() });
  const listed = { id: r.id, name: r.name, enabled: true, allowedTools: null, ...row } as McpServer;
  return { calls, stub, deps: { servers: [listed], call: (id: string, tool: string, args: unknown) => hub.call(id, tool, args), home } };
}

const LINK = "https://www.figma.com/design/abc123/Fieldnote?node-id=12-408&t=k";

describe("a Figma frame brought in", () => {
  it("by link: the node's outline, screenshot and design context, through the space's Figma desktop server", async () => {
    const { calls, deps } = figma();
    const frame = await readDesignFrame(deps, { link: LINK });
    expect(frame).toMatchObject({ link: LINK, name: "Hero / Desktop", file: "Fieldnote", nodeId: "12:408", width: 1440, context: expect.stringContaining("rounded-2xl") });
    expect(calls.map((c) => c.tool).sort()).toEqual([...FRAME_TOOLS].sort());
    for (const c of calls) expect(c.args).toEqual({ nodeId: "12:408" });
    // The screenshot is written where an ask can attach it, and is the row's thumbnail.
    expect(dirname(frame.image!.path)).toBe(tempAttachmentDir(home));
    expect(readFileSync(frame.image!.path).toString("base64")).toBe(PNG);
    expect(frame.image!.mime).toBe("image/png");
    expect(frame.thumbnail).toBe(`data:image/png;base64,${PNG}`);
  });

  it("from the selection: no node is named, and the outline says which one it was", async () => {
    const { calls, deps } = figma();
    const frame = await readDesignFrame(deps, { selection: true });
    expect(frame).toMatchObject({ link: null, name: "Hero / Desktop", file: null, nodeId: "12:408" });
    for (const c of calls) expect(c.args).toEqual({});
  });

  it("says plainly when nothing is selected, the link is to another file, or the app is not there", async () => {
    const none = figma({ results: { ...FIGMA, get_metadata: refusal("Nothing is selected. Select a layer in Figma.") } });
    await expect(readDesignFrame(none.deps, { selection: true })).rejects.toThrow("Nothing is selected in Figma. Select a frame and try again.");
    const other = figma({ results: { ...FIGMA, get_metadata: refusal("No node could be found for the provided nodeId: 12:408") } });
    await expect(readDesignFrame(other.deps, { link: LINK })).rejects.toThrow("That frame isn't in the file open in Figma. Open its file in the Figma app and try again.");
    const gone = figma();
    gone.stub.throwNext(1);
    await expect(readDesignFrame(gone.deps, { link: LINK })).rejects.toThrow(/get_metadata failed/);
  });

  it("refuses before calling anything when Figma desktop is not connected, off here, or the link names no frame", async () => {
    const off = figma({}, { enabled: false });
    await expect(readDesignFrame(off.deps, { link: LINK })).rejects.toThrow("Connect Figma desktop to bring a frame in.");
    await expect(readDesignFrame({ ...off.deps, servers: [] }, { link: LINK })).rejects.toThrow("Connect Figma desktop to bring a frame in.");
    const policy = figma({}, { allowedTools: ["get_metadata", "get_design_context"] });
    await expect(readDesignFrame(policy.deps, { link: LINK })).rejects.toThrow("Figma desktop's get_screenshot is turned off in this space's tools.");
    const ok = figma();
    await expect(readDesignFrame(ok.deps, { link: "https://figma.com/design/abc123/Fieldnote" })).rejects.toThrow(/whole file/);
    await expect(readDesignFrame(ok.deps, { link: "https://example.com/x" })).rejects.toThrow(/isn't a Figma link/);
    for (const d of [off, policy, ok]) expect(d.calls).toEqual([]);
  });
});
