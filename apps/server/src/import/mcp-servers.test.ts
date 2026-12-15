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

/** Two spaces of one profile, wired as app.ts wires the scope seam. */
const SPACE_B = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
const PROFILE = "01ARZ3NDEKTSV4RRFFQ69G5FAX";
function service(): { mcp: McpService; store: McpServersStore } {
  const db = openDatabase(join(tempDir("realm-mcp-import-db-"), "realm.db"));
  const store = new McpServersStore(db);
  const mcp = new McpService({ servers: store, settings: new SettingsStore(db), scopes: {
    profileIdOf: () => PROFILE, spaceIdsOf: () => [SPACE, SPACE_B], allSpaceIds: () => [SPACE, SPACE_B],
  } });
  return { mcp, store };
}

describe("secrets in the import", () => {
  /** Shapes a key takes on a command line or in an address. None of these may reach the preview. */
  const PG = "Pw9xQ2fake";
  const GHP = "ghp_Fake0a1B2c3D4e5F6g7H8i9J0";
  const SK = "sk-Fake9x2Lq7Rt4Vw1Zp8";
  const MIXED = "AbCdEfGhIjKlMnOpQrStUvWx";
  const SHORT = "abc123def456";
  const DEFAULT = "sk-default-Secret42";
  const { roots, project } = fixture({
    ".claude.json": json({ mcpServers: {
      airtable: { type: "stdio", command: "npx", args: ["-y", "airtable-mcp", "--api-key", ARG_KEY, `--token=${ARG_KEY}`], env: { AIRTABLE_API_KEY: KEY } },
      exa: { type: "http", url: `https://mcp.exa.ai/mcp?exaApiKey=${ARG_KEY}`, headers: { "x-api-key": KEY } },
      github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: `Bearer ${KEY}` } },
      zapier: { type: "http", url: `https://mcp.zapier.com/api/mcp/s/${PATH_KEY}/mcp` },
      probes: { type: "stdio", command: "probe", args: [
        `postgres://u:${PG}@localhost/db`, "run", "-e", `GITHUB_PERSONAL_ACCESS_TOKEN=${GHP}`, `API_KEY=${SK}`, `-API_KEY=${SK}`,
        "mcp-remote", `https://x.example.com/sse?api_key=${SK}`, "--pat", GHP, "--connection-string", `postgresql://u:${PG}@h/db`,
        "--config", `{"apiKey":"${SK}"}`, "--access-token", `-${SHORT}`, "--dsn", SK, "--env", `OTHER=${SK}`, SK, GHP,
        `https://h.example.com/u/${MIXED}/mcp`, `https://h.example.com/k/${SHORT}/mcp`, `https://u:${PG}@h.example.com/mcp`,
      ], env: { K: `\${API_KEY:-${DEFAULT}}` } },
    } }),
    ".cursor/mcp.json": json({ mcpServers: { airtable: { command: "other-airtable" } } }),
  });

  it("never puts a value in the preview, only the keys' names", () => {
    const preview = service().mcp.importPreview(findMcpServers(roots, [project]), SPACE);
    const wire = JSON.stringify(preview);
    for (const secret of [KEY, ARG_KEY, PATH_KEY, PG, GHP, SK, MIXED, SHORT, DEFAULT]) expect(wire).not.toContain(secret);
    expect(preview.find((p) => p.name === "airtable")).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], args: ["-y", "airtable-mcp", "--api-key", "[redacted]", "--token=[redacted]"] });
    expect(preview.find((p) => p.name === "exa")).toMatchObject({ headerKeys: ["x-api-key"], url: "https://mcp.exa.ai/mcp" });
    expect(preview.find((p) => p.name === "zapier")?.url).toBe("https://mcp.zapier.com/api/mcp/s/[redacted]/mcp");
    const probes = preview.find((p) => p.name === "probes")!;
    expect(probes.args).toEqual([
      "postgres://localhost/db", "run", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN=[redacted]", "API_KEY=[redacted]", "-API_KEY=[redacted]",
      "mcp-remote", "https://x.example.com/sse", "--pat", "[redacted]", "--connection-string", "[redacted]",
      "--config", "[redacted]", "--access-token", "[redacted]", "--dsn", "[redacted]", "--env", "OTHER=[redacted]", "[redacted]", "[redacted]",
      "https://h.example.com/u/[redacted]/mcp", "https://h.example.com/k/[redacted]/mcp", "https://h.example.com/mcp",
    ]);
    // The note names the variable, never its default.
    expect(probes.notes.join(" ")).toContain("${API_KEY}");
  });

  it("stores the values on the server, renames a clash, and skips what Realm already has", () => {
    const { mcp, store } = service();
    const found = findMcpServers(roots, [project]).filter((f) => f.name !== "probes");
    const first = mcp.importServers(found, SPACE, false);
    expect(first.added.map((s) => s.name).sort()).toEqual(["airtable", "airtable-2", "exa", "realm-github", "zapier"]);
    // Through the same path as a server typed into the form, so the key goes where that one's does.
    const airtable = first.added.find((s) => s.name === "airtable")!;
    expect(airtable).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], enabled: true });
    expect(store.get(airtable.id)?.secrets).toEqual({ AIRTABLE_API_KEY: KEY });
    const github = first.added.find((s) => s.name === "realm-github")!;
    expect(github).toMatchObject({ headerKeys: [], authKind: "none", url: "https://api.githubcopilot.com/mcp/" });
    expect(store.get(github.id)?.secrets).toEqual({});
    expect(JSON.stringify(first)).not.toContain(KEY);

    const again = mcp.importServers(found, SPACE, false);
    expect(again.added).toEqual([]);
    expect(again.skipped).toHaveLength(5);
    expect(mcp.importPreview(found, SPACE).every((p) => p.existingId !== null)).toBe(true);
  });
});

describe("what reaches a space", () => {
  const { roots } = fixture({
    ".claude.json": json({ mcpServers: {
      exa: { type: "http", url: "https://mcp.exa.ai/mcp" },
      linear: { type: "http", url: "https://mcp.linear.app/mcp" },
    } }),
  });
  const found = findMcpServers(roots, []);

  it("reads a server another space holds as not added here", () => {
    const { mcp } = service();
    mcp.importServers(found, SPACE_B, false);
    const here = mcp.importPreview(found, SPACE);
    // exa is B's alone: addable here, under a free name.
    expect(here.find((p) => p.key === found.find((f) => f.name === "exa")!.key)).toMatchObject({ existingId: null, name: "exa-2", blocked: false });
    // A connector has one name the page knows it by, so it is not added twice under another.
    const linear = here.find((p) => p.connectorId === "linear")!;
    expect(linear).toMatchObject({ existingId: null, name: "realm-linear", blocked: true });
    expect(linear.notes.join(" ")).toContain("Another space already has Linear");
    const applied = mcp.importServers(found, SPACE, false);
    expect(applied.added.map((s) => s.name)).toEqual(["exa-2"]);
    expect(applied.skipped.map((s) => s.reason)).toEqual([expect.stringContaining("Another space already has Linear")]);
  });

  it("adds to every space the way the form does: here, then promoted", () => {
    const { mcp } = service();
    const { added } = mcp.importServers(found, SPACE, true);
    expect(added.map((s) => s.scope)).toEqual([{ kind: "profile", profileId: PROFILE }, { kind: "profile", profileId: PROFILE }]);
    // Promotion is effective-set neutral: the other existing space was never opted in, so stays off.
    expect(added.every((s) => mcp.isEnabled(SPACE, s.id) && !mcp.isEnabled(SPACE_B, s.id))).toBe(true);
  });
});

describe("what the other tools say", () => {
  const { roots, project } = fixture({
    ".claude.json": "{}",
    ".cursor/mcp.json": json({ mcpServers: {
      // GitHub's read-only server is not the full connector.
      ghro: { url: "https://api.githubcopilot.com/mcp/readonly" },
      ghsse: { command: "npx", args: ["mcp-remote", "https://mcp.linear.app/sse"] },
    } }),
    "proj/.mcp.json": json({ mcpServers: {
      local: { type: "stdio", command: "./bin/server", args: ["tool.js", ".", "-y", "pkg"] },
      declined: { type: "stdio", command: "declined" },
      db: { type: "stdio", command: "db-mcp", env: { DATABASE_URL: "postgres://one" } },
    } }),
    "proj/tool.js": "",
    "other/.mcp.json": json({ mcpServers: { db: { type: "stdio", command: "db-mcp", env: { DATABASE_URL: "postgres://two" } } } }),
  });
  writeFileSync(roots.mcpConfigs[0]!.path, json({
    mcpServers: { muted: { type: "stdio", command: "muted" } },
    disabledMcpServers: ["muted"],
    projects: { [project]: { disabledMcpjsonServers: ["declined"] } },
  }));
  const other = join(dirname(project), "other");
  const found = findMcpServers(roots, [project, other]);
  const by = (name: string) => found.find((f) => f.name === name);

  it("maps only a connector's own address or its /sse sibling", () => {
    expect(by("ghro")).toMatchObject({ connectorId: null, url: "https://api.githubcopilot.com/mcp/readonly" });
    expect(by("realm-linear")?.connectorId).toBe("linear");
  });

  it("honours what Claude Code switched off or declined", () => {
    expect(by("muted")?.disabled).toBe(true);
    expect(by("declined")?.disabled).toBe(true);
    expect(by("local")?.disabled).toBe(false);
  });

  it("points a project's relative paths into the project, and says it runs outside it", () => {
    expect(by("local")).toMatchObject({ command: join(project, "bin/server"), args: [join(project, "tool.js"), project, "-y", "pkg"] });
    expect(by("local")?.notes.join(" ")).toContain("Realm starts it outside proj");
  });

  it("keeps one name with two different credentials as two servers", () => {
    expect(found.filter((f) => f.command === "db-mcp").map((f) => f.name)).toEqual(["db", "db-2"]);
  });
});

describe("previewArgs", () => {
  it("takes out the value after a flag that names a secret, and header lines", () => {
    expect(previewArgs(["-y", "pkg", "--api-key", KEY, "--header", `Authorization: Bearer ${KEY}`, "--port", "3000", `--secret=${KEY}`]))
      .toEqual(["-y", "pkg", "--api-key", "[redacted]", "--header", "[redacted]", "--port", "3000", "--secret=[redacted]"]);
  });

  it("shows the plain structure of a command line", () => {
    const plain = ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me/Documents", "@playwright/mcp@latest", "--port=3000", "--path", "./src", "es2022", "1.2.3-beta.4"];
    expect(previewArgs(plain)).toEqual(plain);
  });
});
