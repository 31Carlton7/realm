import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { openDatabase } from "../db/database";
import { McpServersStore } from "../store/mcp";
import { SettingsStore } from "../store/settings";
import { McpService } from "../mcp/service";
import { findMcpServers, previewArgs } from "./mcp-servers";
import type { ImportRoots } from "./sources";

/** Never real keys: every assertion about them is that they are NOT somewhere. `KEY` is in env and
 *  headers, `ARG_KEY` in a command line and an address. */
const KEY = "sk-do-not-leak-me";
const ARG_KEY = "sk-arg-do-not-leak-me";
/** A key some vendors put in the address's path instead. */
const PATH_KEY = "a1b2c3d4e5f6a7b8c9d0e1f2";
const SPACE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/** A fixture home with every tool's config written in its own format, and one project folder. */
function fixture(files: Record<string, string>): { roots: ImportRoots; project: string } {
  const root = tempDir("realm-mcp-import-");
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const at = (rel: string) => join(root, rel);
  return {
    project: at("proj"),
    roots: {
      claude: at(".claude"), codex: at(".codex"), cursor: at(".cursor"), extraSkillDirs: [],
      mcpConfigs: [
        { tool: "claude-code", path: at(".claude.json") },
        { tool: "claude-desktop", path: at("Claude/claude_desktop_config.json") },
        { tool: "codex", path: at(".codex/config.toml") },
        { tool: "cursor", path: at(".cursor/mcp.json") },
        { tool: "gemini", path: at(".gemini/settings.json") },
        { tool: "antigravity", path: at(".gemini/config/mcp_config.json") },
        { tool: "vscode", path: at("Code/User/mcp.json") },
        { tool: "windsurf", path: at(".codeium/windsurf/mcp_config.json") },
      ],
    },
  };
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

describe("reading each tool's MCP config", () => {
  const { roots, project } = fixture({
    "Claude/claude_desktop_config.json": json({ mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp"], env: {} } }, preferences: {} }),
    ".codex/config.toml": [
      "model = \"gpt-5\"",
      "[mcp_servers.browserbase]", "command = \"npx\"", "args = [\"@browserbasehq/mcp\"]",
      "[mcp_servers.browserbase.env]", `BROWSERBASE_API_KEY = "${KEY}"`,
      "[mcp_servers.hud]", "url = \"https://api.hud.ai/v3/mcp\"",
      "[mcp_servers.hud.http_headers]", `Authorization = "Bearer ${KEY}"`,
      "[mcp_servers.old]", "command = \"old-server\"", "enabled = false",
      "[mcp_servers.shell]", "command = \"needs-shell\"", "env_vars = [\"HOME_TOKEN\"]",
    ].join("\n"),
    ".cursor/mcp.json": json({ mcpServers: {
      // The same command line Claude Desktop has: one server, two sources.
      playwright: { command: "npx", args: ["@playwright/mcp"] },
      events: { url: "https://events.example.com/sse" },
      memory: { command: "npx", args: ["memory-mcp"], disabled: true },
    } }),
    ".gemini/settings.json": json({ mcpServers: {
      legacy: { url: "https://legacy.example.com/events" },
      streaming: { httpUrl: "https://streaming.example.com/mcp", headers: { Authorization: `Bearer ${KEY}` } },
    } }),
    ".gemini/config/mcp_config.json": json({ mcpServers: { deepwiki: { serverUrl: "https://mcp.deepwiki.com/mcp" } } }),
    // VS Code's file takes comments and trailing commas, and keeps its servers under `servers`.
    "Code/User/mcp.json": `{
      // a comment
      "inputs": [{ "type": "promptString", "id": "token", "password": true }],
      "servers": {
        "vsremote": { "type": "sse", "url": "https://vs.example.com/mcp", "headers": { "Authorization": "Bearer \${input:token}" } },
      },
    }`,
    ".codeium/windsurf/mcp_config.json": json({ mcpServers: {
      // A catalog connector: added as Linear, never with this tool's token.
      linear: { serverUrl: "https://mcp.linear.app/sse", headers: { Authorization: `Bearer ${KEY}` } },
      // The same connector behind mcp-remote: one Linear, two sources.
      "linear-remote": { command: "npx", args: ["-y", "mcp-remote", "https://mcp.linear.app/mcp"] },
    } }),
    "proj/.mcp.json": json({ mcpServers: { local: { type: "stdio", command: "./bin/server" } } }),
    "proj/.cursor/mcp.json": json({ mcpServers: { "proj tool": { command: "node", args: ["tool.js"] } } }),
    "proj/.vscode/mcp.json": json({ servers: { vsproj: { type: "http", url: "https://vsproj.example.com/mcp" } } }),
    "proj/.codex/config.toml": "[mcp_servers.codexproj]\nurl = \"https://codexproj.example.com/mcp\"\n",
    "proj/.agents/mcp_config.json": json({ mcpServers: { agproj: { serverUrl: "https://agproj.example.com/mcp" } } }),
  });
  // Claude Code's local-scope servers for this folder, which sit in ~/.claude.json under its path.
  writeFileSync(roots.mcpConfigs[0]!.path, json({
    mcpServers: {
      airtable: { type: "stdio", command: "npx", args: ["-y", "airtable-mcp"], env: { AIRTABLE_API_KEY: KEY } },
      exa: { type: "http", url: "https://mcp.exa.ai/mcp", headers: { "x-api-key": KEY } },
      // Claude Code skips an address with no type, so the import does too.
      typeless: { url: "https://typeless.example.com/mcp" },
    },
    projects: { [project]: { mcpServers: { scoped: { type: "sse", url: "https://scoped.example.com/sse" } } } },
  }));
  const found = findMcpServers(roots, [project]);
  const by = (name: string) => found.find((f) => f.name === name);

  it("finds every tool's servers, user-level and in the project", () => {
    expect(found.map((f) => f.name).sort()).toEqual([
      "agproj", "airtable", "browserbase", "codexproj", "deepwiki", "events", "exa", "hud", "legacy", "local", "memory", "old",
      "playwright", "proj-tool", "realm-linear", "scoped", "shell", "streaming", "vsproj", "vsremote",
    ]);
    expect(by("scoped")?.sources).toEqual([{ tool: "claude-code", project }]);
    expect(by("local")?.sources).toEqual([{ tool: "claude-code", project }]);
    expect(by("agproj")?.sources).toEqual([{ tool: "antigravity", project }]);
  });

  it("reads stdio and remote servers in each tool's spelling", () => {
    expect(by("airtable")).toMatchObject({ transport: "stdio", command: "npx", args: ["-y", "airtable-mcp"], env: { AIRTABLE_API_KEY: KEY } });
    expect(by("browserbase")).toMatchObject({ transport: "stdio", env: { BROWSERBASE_API_KEY: KEY } });
    expect(by("hud")).toMatchObject({ transport: "http", url: "https://api.hud.ai/v3/mcp", headers: { Authorization: `Bearer ${KEY}` } });
    expect(by("exa")).toMatchObject({ transport: "http", headers: { "x-api-key": KEY } });
    // Gemini CLI: `url` is SSE and `httpUrl` streamable HTTP.
    expect(by("legacy")).toMatchObject({ transport: "sse", url: "https://legacy.example.com/events" });
    expect(by("streaming")).toMatchObject({ transport: "http", url: "https://streaming.example.com/mcp" });
    expect(by("deepwiki")).toMatchObject({ transport: "http", url: "https://mcp.deepwiki.com/mcp" });
    expect(by("vsremote")).toMatchObject({ transport: "sse" });
    // Cursor writes no type: an address ending in /sse is SSE.
    expect(by("events")).toMatchObject({ transport: "sse" });
  });

  it("lists a server several tools share once, with every source", () => {
    expect(by("playwright")?.sources.map((s) => s.tool)).toEqual(["claude-desktop", "cursor"]);
  });

  it("maps a catalog server onto its connector and leaves the other tool's token behind", () => {
    const linear = by("realm-linear")!;
    expect(linear).toMatchObject({ connectorId: "linear", url: "https://mcp.linear.app/mcp", headers: {}, env: {}, command: "" });
    expect(linear.sources).toEqual([{ tool: "windsurf", project: null }]);
    expect(found.filter((f) => f.connectorId === "linear")).toHaveLength(1);
  });

  it("marks what it cannot carry over", () => {
    expect(by("old")?.disabled).toBe(true);
    expect(by("memory")?.disabled).toBe(true);
    expect(by("airtable")?.disabled).toBe(false);
    expect(by("vsremote")?.notes.join(" ")).toContain("${input:token}");
    expect(by("shell")?.notes.join(" ")).toContain("Codex passes it variables from your shell");
  });
});

describe("secrets in the import", () => {
  const { roots, project } = fixture({
    ".claude.json": json({ mcpServers: {
      airtable: { type: "stdio", command: "npx", args: ["-y", "airtable-mcp", "--api-key", ARG_KEY, `--token=${ARG_KEY}`], env: { AIRTABLE_API_KEY: KEY } },
      exa: { type: "http", url: `https://mcp.exa.ai/mcp?exaApiKey=${ARG_KEY}`, headers: { "x-api-key": KEY } },
      github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: `Bearer ${KEY}` } },
      zapier: { type: "http", url: `https://mcp.zapier.com/api/mcp/s/${PATH_KEY}/mcp` },
    } }),
    ".cursor/mcp.json": json({ mcpServers: { airtable: { command: "other-airtable" } } }),
  });
  let store: McpServersStore;
  const service = () => {
    const db = openDatabase(join(tempDir("realm-mcp-import-db-"), "realm.db"));
    store = new McpServersStore(db);
    return new McpService({ servers: store, settings: new SettingsStore(db) });
  };

  it("never puts a value in the preview, only the keys' names", () => {
    const preview = service().importPreview(findMcpServers(roots, [project]));
    expect(JSON.stringify(preview)).not.toContain(KEY);
    expect(JSON.stringify(preview)).not.toContain(ARG_KEY);
    expect(JSON.stringify(preview)).not.toContain(PATH_KEY);
    expect(preview.find((p) => p.name === "airtable")).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], args: ["-y", "airtable-mcp", "--api-key", "[redacted]", "--token=[redacted]"] });
    expect(preview.find((p) => p.name === "exa")).toMatchObject({ headerKeys: ["x-api-key"], url: "https://mcp.exa.ai/mcp" });
    expect(preview.find((p) => p.name === "zapier")?.url).toBe("https://mcp.zapier.com/api/mcp/s/[redacted]/mcp");
  });

  it("stores the values on the server, renames a clash, and skips what Realm already has", () => {
    const mcp = service();
    const found = findMcpServers(roots, [project]);
    const first = mcp.importServers(found, SPACE, null);
    expect(first.added.map((s) => s.name).sort()).toEqual(["airtable", "airtable-2", "exa", "realm-github", "zapier"]);
    // Through the same path as a server typed into the form, so the key goes where that one's does.
    const airtable = first.added.find((s) => s.name === "airtable")!;
    expect(airtable).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], enabled: true });
    expect(store.get(airtable.id)?.secrets).toEqual({ AIRTABLE_API_KEY: KEY });
    const github = first.added.find((s) => s.name === "realm-github")!;
    expect(github).toMatchObject({ headerKeys: [], authKind: "none", url: "https://api.githubcopilot.com/mcp/" });
    expect(store.get(github.id)?.secrets).toEqual({});
    expect(JSON.stringify(first)).not.toContain(KEY);

    const again = mcp.importServers(found, SPACE, null);
    expect(again.added).toEqual([]);
    expect(again.skipped).toHaveLength(5);
    expect(mcp.importPreview(found).every((p) => p.existingId !== null)).toBe(true);
  });
});

describe("previewArgs", () => {
  it("takes out the value after a flag that names a secret, and header lines", () => {
    expect(previewArgs(["-y", "pkg", "--api-key", KEY, "--header", `Authorization: Bearer ${KEY}`, "--port", "3000", `--secret=${KEY}`]))
      .toEqual(["-y", "pkg", "--api-key", "[redacted]", "--header", "[redacted]", "--port", "3000", "--secret=[redacted]"]);
  });
});
