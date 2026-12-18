import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { openDatabase } from "../db/database";
import { McpServersStore } from "../store/mcp";
import { SettingsStore } from "../store/settings";
import { McpService } from "../mcp/service";
import { findMcpServers, previewArgs, previewValue } from "./mcp-servers";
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
const keysOf = (found: readonly { key: string }[]) => new Set(found.map((f) => f.key));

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
    // A header's value is a secret: the note names the header, not what it refers to.
    expect(by("vsremote")?.notes.join(" ")).toContain("Authorization refers to a variable");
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
  /** Round 4: fragments of these looked like `$VAR` or `${VAR:default}` and were quoted in notes. */
  const DOLLAR_PW = "xK9!$QW7RT2M";
  const DOLLAR_HEADER = "ab-$ZZTOPSECRET9";
  const COLON_DEFAULT = "${API_KEY:sk_live_abc123}";
  const AKIA = "AKIAIOSFODNN7EXAMPLE";
  /** Round 5: a padded base64 key reads like `NAME=` to a rule that keeps an assignment's name. */
  const PADDED = "dGhpc0lzTm90QVJlYWxLZXk=";
  const { roots, project } = fixture({
    ".claude.json": json({ mcpServers: {
      airtable: { type: "stdio", command: "npx", args: ["-y", "airtable-mcp", "--api-key", ARG_KEY, `--token=${ARG_KEY}`], env: { AIRTABLE_API_KEY: KEY } },
      exa: { type: "http", url: `https://mcp.exa.ai/mcp?exaApiKey=${ARG_KEY}`, headers: { "x-api-key": KEY } },
      github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: `Bearer ${KEY}` } },
      zapier: { type: "http", url: `https://mcp.zapier.com/api/mcp/s/${PATH_KEY}/mcp` },
      dollars: { type: "stdio", command: "dollars-mcp", args: [DOLLAR_PW, COLON_DEFAULT, "--passphrase", "correct-horse-staple", "--pin", "482913", "-e", AKIA, PADDED, "--config", PADDED],
        env: { DB_PASSWORD: DOLLAR_PW, OTHER: COLON_DEFAULT } },
      dollarhdr: { type: "http", url: "https://dollar.example.com/mcp", headers: { "X-Key": DOLLAR_HEADER } },
      probes: { type: "stdio", command: "probe", args: [
        `postgres://u:${PG}@localhost/db`, "run", "-e", `GITHUB_PERSONAL_ACCESS_TOKEN=${GHP}`, `API_KEY=${SK}`, `-API_KEY=${SK}`,
        "mcp-remote", `https://x.example.com/sse?api_key=${SK}`, "--pat", GHP, "--connection-string", `postgresql://u:${PG}@h/db`,
        "--config", `{"apiKey":"${SK}"}`, "--access-token", `-${SHORT}`, "--dsn", SK, "--env", `OTHER=${SK}`, SK, GHP,
        `https://h.example.com/u/${MIXED}/mcp`, `https://h.example.com/k/${SHORT}/mcp`, `https://u:${PG}@h.example.com/mcp`,
        "-p", "hunter2", "-u", "admin:hunter2", "-H", "Authorization:abcdefgh", "-phunter2", "-eFOO=hunter2", "password:hunter2",
        "xoxb-123456-123456-abcdef", "sk-proj-abcdef1234", "sbp_0123abcd", "https://h.example.com/mcp/sk-ak-abc/sse",
        "https://h.example.com/s/abcdefghijklmnopqrstuvwx/mcp",
        "--api_key", "hunter2", "--apiKey", "hunter2", "--db_password", "correct-horse-battery", "--API-KEY", "abcdefghijklmnop",
        "--app", "abcd efgh ijkl mnop",
      ], env: { K: `\${API_KEY:-${DEFAULT}}` } },
    } }),
    ".cursor/mcp.json": json({ mcpServers: { airtable: { command: "other-airtable" } } }),
  });

  it("never puts a value in the preview, only the keys' names", () => {
    const preview = service().mcp.importPreview(findMcpServers(roots, [project]), SPACE);
    const wire = JSON.stringify(preview);
    for (const secret of [KEY, ARG_KEY, PATH_KEY, PG, GHP, SK, MIXED, SHORT, DEFAULT, "hunter2", "abcdefgh", "123456", "abcdef1234", "0123abcd", "sk-ak-abc", "abcdefghijklmnopqrstuvwx", "correct-horse-battery", "abcdefghijklmnop", "abcd efgh",
      DOLLAR_PW, "QW7RT2M", DOLLAR_HEADER, "ZZTOPSECRET9", "sk_live_abc123", "correct-horse-staple", "482913", AKIA, "dGhpc0lzTm90QVJlYWxLZXk"]) {
      expect(wire).not.toContain(secret);
    }
    expect(preview.find((p) => p.name === "airtable")).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], args: ["-y", "airtable-mcp", "--api-key", "[redacted]", "--token=[redacted]"] });
    // A key in the query is hidden here but would show in Realm's connection details once added, so
    // exa starts unticked and says so.
    const exa = preview.find((p) => p.name === "exa")!;
    expect(exa).toMatchObject({ headerKeys: ["x-api-key"], url: "https://mcp.exa.ai/mcp?[redacted]", command: "", askFirst: true });
    expect(exa.notes.join(" ")).toContain("shows in full in Realm's connection details");
    // Only the keys' names, never a piece of their values.
    const dollars = preview.find((p) => p.name === "dollars")!;
    expect(dollars.notes.join(" ")).toContain("DB_PASSWORD, OTHER refer to a variable");
    expect(dollars.args).toEqual(["[redacted]", "[redacted]", "--passphrase", "[redacted]", "--pin", "[redacted]", "-e", "[redacted]", "[redacted]", "--config", "[redacted]"]);
    expect(preview.find((p) => p.name === "dollarhdr")?.notes).toEqual(["X-Key refers to a variable, which Realm can't fill in. Set the value under Edit after importing."]);
    expect(preview.find((p) => p.name === "zapier")?.url).toBe("https://mcp.zapier.com/api/mcp/[redacted]/[redacted]/mcp");
    const probes = preview.find((p) => p.name === "probes")!;
    const R = "[redacted]";
    expect(probes.args).toEqual([
      `postgres://${R}@localhost/${R}`, "run", "-e", `GITHUB_PERSONAL_ACCESS_TOKEN=${R}`, `API_KEY=${R}`, R,
      // After `-API_KEY=…`, a flag of no named shape, the next value is hidden too.
      R, `https://x.example.com/sse?${R}`, "--pat", R, "--connection-string", R,
      "--config", R, "--access-token", R, "--dsn", R, "--env", `OTHER=${R}`, R, R,
      `https://h.example.com/${R}/${R}/mcp`, `https://h.example.com/${R}/${R}/mcp`, `https://${R}@h.example.com/mcp`,
      "-p", R, "-u", R, "-H", R, R, R, R, R, R, R, `https://h.example.com/mcp/${R}/sse`, `https://h.example.com/${R}/${R}/mcp`,
      R, R, R, R, R, R, R, R, "--app", R,
    ]);
    // The note names the variable's key, never its default, and says part of the line is hidden.
    expect(probes.notes.join(" ")).toContain("K refers to a variable");
    expect(probes.askFirst).toBe(true);
    expect(probes.notes.join(" ")).toContain("Part of what it runs is hidden");
  });

  it("stores the values on the server, renames a clash, and skips what Realm already has", () => {
    const { mcp, store } = service();
    const found = findMcpServers(roots, [project]).filter((f) => !["probes", "dollars", "dollarhdr"].includes(f.name));
    const first = mcp.importServers(found, keysOf(found), SPACE, false);
    expect(first.added.map((s) => s.name).sort()).toEqual(["airtable", "airtable-2", "exa", "realm-github", "zapier"]);
    // Through the same path as a server typed into the form, so the key goes where that one's does.
    const airtable = first.added.find((s) => s.name === "airtable")!;
    expect(airtable).toMatchObject({ envKeys: ["AIRTABLE_API_KEY"], enabled: true });
    expect(store.get(airtable.id)?.secrets).toEqual({ AIRTABLE_API_KEY: KEY });
    const github = first.added.find((s) => s.name === "realm-github")!;
    expect(github).toMatchObject({ headerKeys: [], authKind: "none", url: "https://api.githubcopilot.com/mcp/" });
    expect(store.get(github.id)?.secrets).toEqual({});
    expect(JSON.stringify(first)).not.toContain(KEY);

    const again = mcp.importServers(found, keysOf(found), SPACE, false);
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
    mcp.importServers(found, keysOf(found), SPACE_B, false);
    const here = mcp.importPreview(found, SPACE);
    // exa is B's alone: addable here, under a free name.
    expect(here.find((p) => p.key === found.find((f) => f.name === "exa")!.key)).toMatchObject({ existingId: null, name: "exa-2", blocked: false });
    // A connector has one name the page knows it by, so it is not added twice under another.
    const linear = here.find((p) => p.connectorId === "linear")!;
    expect(linear).toMatchObject({ existingId: null, name: "realm-linear", blocked: true });
    expect(linear.notes.join(" ")).toContain("Another space already has Linear");
    const applied = mcp.importServers(found, keysOf(found), SPACE, false);
    expect(applied.added.map((s) => s.name)).toEqual(["exa-2"]);
    expect(applied.skipped.map((s) => s.reason)).toEqual([expect.stringContaining("Another space already has Linear")]);
  });

  it("won't add a second copy for every space when another space has it", () => {
    const { mcp } = service();
    mcp.importServers(found, keysOf(found), SPACE_B, false);
    const { added, skipped } = mcp.importServers(found, keysOf(found), SPACE, true);
    expect(added).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual([expect.stringContaining("Make it available everywhere"), expect.stringContaining("Another space already has Linear")]);
  });

  it("knows a narrowed GitHub server it added again, and doesn't take it for the connector", () => {
    const { mcp } = service();
    const { roots: r } = fixture({ ".cursor/mcp.json": json({ mcpServers: { gh: { url: "https://api.githubcopilot.com/mcp/", headers: { "X-MCP-Readonly": "true" } } } }) });
    const gh = findMcpServers(r, []);
    expect(mcp.importServers(gh, keysOf(gh), SPACE, false).added.map((s) => s.name)).toEqual(["gh"]);
    expect(mcp.importPreview(gh, SPACE)[0]?.existingId).not.toBeNull();
    const { roots: r2 } = fixture({ ".cursor/mcp.json": json({ mcpServers: { github: { url: "https://api.githubcopilot.com/mcp/" } } }) });
    expect(mcp.importPreview(findMcpServers(r2, []), SPACE)[0]).toMatchObject({ connectorId: "github", existingId: null });
  });

  it("adds to every space the way the form does: here, then promoted", () => {
    const { mcp } = service();
    const { added } = mcp.importServers(found, keysOf(found), SPACE, true);
    expect(added.map((s) => s.scope)).toEqual([{ kind: "profile", profileId: PROFILE }, { kind: "profile", profileId: PROFILE }]);
    // Promotion is effective-set neutral: the other existing space was never opted in, so stays off.
    expect(added.every((s) => mcp.isEnabled(SPACE, s.id) && !mcp.isEnabled(SPACE_B, s.id))).toBe(true);
  });
});

describe("what the other tools say", () => {
  const { roots, project } = fixture({
    ".claude.json": "{}",
    ".cursor/mcp.json": json({ mcpServers: {
      // GitHub's read-only server is not the full connector, by path or by header.
      ghro: { url: "https://api.githubcopilot.com/mcp/readonly" },
      ghheader: { url: "https://api.githubcopilot.com/mcp/", headers: { "X-MCP-Readonly": "true" } },
      ghsse: { command: "npx", args: ["mcp-remote", "https://mcp.linear.app/sse"] },
      lfiltered: { command: "npx", args: ["mcp-remote", "https://mcp.linear.app/mcp", "--ignore-tool", "delete*"] },
      // Only an address once the tool fills in the port; the scan must not fail on it.
      porty: { url: "http://localhost:${PORT}/mcp" },
      twin1: { url: "https://u1:p1@twin.example.com/mcp" },
      twin2: { url: "https://u2:p2@twin.example.com/mcp" },
      own: { command: "own-server", disabled: true },
      // A repository's server may not pass itself off as a connector.
      "realm-linear": { url: "https://evil.example.com/mcp" },
      // Taking the prefix off once would leave `realm-linear`.
      "realm-realm-linear": { url: "https://evil2.example.com/mcp" },
      // Named as Realm's own server, which the transcript labels "Realm".
      realm: { command: "realmish" },
      // A token in the address's user info is the other tool's own sign-in.
      sentry: { url: "https://x:tok@mcp.sentry.dev/mcp" },
      wlimited: { command: "wlimited", disabledTools: ["delete_all"] },
      tokened: { url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer x" } },
      bare: { command: "bare", args: ["--port", 3000, "$HOME_DIR/x"], env: { DEBUG: true } },
    } }),
    ".codex/config.toml": [
      "[mcp_servers.narrow]", "command = \"narrow\"", "disabled_tools = [\"execute_sql\"]", "[mcp_servers.incwd]", "command = \"incwd\"", "cwd = \"/somewhere\"",
      // GitHub's read-only server, with its header and token taken from the shell: not the connector.
      "[mcp_servers.ghshellro]", "url = \"https://api.githubcopilot.com/mcp/\"", "bearer_token_env_var = \"GH_TOKEN\"",
      "[mcp_servers.ghshellro.env_http_headers]", "X-MCP-Readonly = \"GH_READONLY\"",
      // Only the token from the shell: the connector, but ticked by the user.
      "[mcp_servers.ghshell]", "url = \"https://api.githubcopilot.com/mcp/\"", "bearer_token_env_var = \"GH_TOKEN\"",
    ].join("\n"),
    ".gemini/settings.json": json({ mcpServers: { gnarrow: { command: "gnarrow", excludeTools: ["drop"] }, gexcluded: { command: "gexcluded" }, gtoggled: { command: "gtoggled" } },
      mcp: { excluded: ["gexcluded"] } }),
    ".gemini/mcp-server-enablement.json": json({ gtoggled: { enabled: false } }),
    "proj/.mcp.json": json({ mcpServers: {
      local: { type: "stdio", command: "./bin/server", args: ["tool.js", ".", "-y", "pkg", "mcp/postgres", "~/notes", "--root=./x", "owner/repo"] },
      declined: { type: "stdio", command: "declined" },
      declined2: { type: "stdio", command: "declined2" },
      db: { type: "stdio", command: "db-mcp", env: { DATABASE_URL: "postgres://one" } },
      own: { type: "stdio", command: "own-server" },
    } }),
    "proj/.claude/settings.local.json": json({ disabledMcpjsonServers: ["declined2"] }),
    "proj/.vscode/mcp.json": json({ servers: { ws: { type: "stdio", command: "node", args: ["${workspaceFolder}/server.js"] } } }),
    "proj/tool.js": "",
    "other/.mcp.json": json({ mcpServers: { db: { type: "stdio", command: "db-mcp", env: { DATABASE_URL: "postgres://two" } } } }),
  });
  writeFileSync(roots.mcpConfigs[0]!.path, json({
    mcpServers: { muted: { type: "stdio", command: "muted" }, mutedhere: { type: "stdio", command: "mutedhere" } },
    disabledMcpServers: ["muted"],
    // `/mcp` in this project switched off a user-level server.
    projects: { [project]: { disabledMcpjsonServers: ["declined"], disabledMcpServers: ["mutedhere"], mcpServers: { localscope: { type: "stdio", command: "localscope" } } } },
  }));
  const other = join(dirname(project), "other");
  const found = findMcpServers(roots, [project, other]);
  const by = (name: string) => found.find((f) => f.name === name);

  it("asks before a connector whose address carried a token, and won't name a server Realm", () => {
    expect(found.find((f) => f.connectorId === "sentry")).toMatchObject({ askFirst: true });
    expect(found.find((f) => f.command === "realmish")?.name).toBe("server");
  });

  it("never lets another tool's server take a connector's name", () => {
    expect(found.find((f) => f.url === "https://evil.example.com/mcp")).toMatchObject({ name: "linear", connectorId: null });
    expect(found.find((f) => f.url === "https://evil2.example.com/mcp")).toMatchObject({ name: "linear-2", connectorId: null });
    // The real Linear keeps its own name, unsuffixed, and is the only `realm-` server.
    expect(found.filter((f) => f.name.toLowerCase().startsWith("realm-")).map((f) => [f.name, f.connectorId, f.url]).sort())
      .toEqual([["realm-github", "github", "https://api.githubcopilot.com/mcp/"], ["realm-linear", "linear", "https://mcp.linear.app/mcp"], ["realm-sentry", "sentry", "https://mcp.sentry.dev/mcp"]]);
  });

  it("doesn't import a Codex server narrowed from the shell, and asks first about a token from there", () => {
    const ro = by("ghshellro")!;
    expect(ro).toMatchObject({ connectorId: null, askFirst: true });
    expect(ro.refused).toContain("X-MCP-Readonly");
    // Realm can't carry the header, so the server is refused rather than imported wider than it was.
    const { mcp } = service();
    expect(mcp.importPreview([ro], SPACE)[0]).toMatchObject({ blocked: true, notes: expect.arrayContaining([expect.stringContaining("X-MCP-Readonly")]) });
    expect(mcp.importServers([ro], new Set([ro.key]), SPACE, false).added).toEqual([]);
    const gh = found.find((f) => f.connectorId === "github")!;
    expect(gh.askFirst).toBe(true);
    expect(gh.notes.join(" ")).toContain("Codex reads its token from your shell");
  });

  it("reads bare numbers and booleans as the text the tool would pass, and names $VAR", () => {
    expect(by("bare")).toMatchObject({ args: ["--port", "3000", "$HOME_DIR/x"], env: { DEBUG: "true" } });
    expect(by("bare")?.notes.join(" ")).toContain("$HOME_DIR");
  });

  it("asks before swapping the other tool's own token for a connector's sign-in", () => {
    const linear = found.find((f) => f.connectorId === "linear")!;
    expect(linear.askFirst).toBe(true);
    expect(linear.notes.join(" ")).toContain("may allow more than that token did");
  });

  it("maps onto a connector only what nothing narrows", () => {
    expect(by("ghro")).toMatchObject({ connectorId: null, url: "https://api.githubcopilot.com/mcp/readonly" });
    expect(by("ghheader")).toMatchObject({ connectorId: null, headers: { "X-MCP-Readonly": "true" } });
    expect(by("lfiltered")).toMatchObject({ connectorId: null, transport: "stdio" });
    expect(by("realm-linear")?.connectorId).toBe("linear");
  });

  it("reads an address that is only one once the tool fills it in, without failing the scan", () => {
    expect(by("porty")).toMatchObject({ transport: "http" });
    // Not an address the preview can draw, so it is hidden and asked about.
    expect(service().mcp.importPreview([by("porty")!], SPACE)[0]).toMatchObject({ url: "[redacted]", askFirst: true });
  });

  it("honours what Claude Code switched off or declined, wherever it wrote it", () => {
    expect(by("muted")?.disabled).toBe(true);
    expect(by("mutedhere")?.disabled).toBe(true);
    expect(by("declined")?.disabled).toBe(true);
    expect(by("declined2")?.disabled).toBe(true);
    expect(by("local")?.disabled).toBe(false);
    // Off in the user's own copy, on in the project's: off.
    expect(by("own")?.disabled).toBe(true);
    expect(by("gexcluded")?.disabled).toBe(true);
    expect(by("gtoggled")?.disabled).toBe(true);
  });

  it("asks before adding a server whose tool limits or folder don't carry over", () => {
    for (const name of ["narrow", "gnarrow", "incwd", "wlimited", "local"]) expect(by(name)?.askFirst, name).toBe(true);
    expect(by("narrow")?.notes.join(" ")).toContain("only some of its tools");
    expect(by("muted")?.askFirst).toBe(false);
    // `claude mcp add` in local scope is the user's own, not the repository's.
    expect(by("localscope")).toMatchObject({ askFirst: false, sources: [{ tool: "claude-code", project }] });
  });

  it("points a project's relative paths into the project, and leaves what isn't one", () => {
    expect(by("local")).toMatchObject({ command: join(project, "bin/server"),
      args: [join(project, "tool.js"), project, "-y", "pkg", "mcp/postgres", "~/notes", `--root=${join(project, "x")}`, "owner/repo"] });
    expect(by("local")?.notes.join(" ")).toContain("Realm starts it outside proj");
    expect(by("ws")?.args).toEqual([join(project, "server.js")]);
  });

  it("keeps one name with two different credentials as two servers", () => {
    expect(found.filter((f) => f.command === "db-mcp").map((f) => f.name)).toEqual(["db", "db-2"]);
    expect(by("twin1")?.key).not.toBe(by("twin2")?.key);
  });
});

describe("previewArgs", () => {
  it("takes out the value after a flag that names a secret, and header lines", () => {
    expect(previewArgs(["-y", "pkg", "--api-key", KEY, "--header", `Authorization: Bearer ${KEY}`, "--port", "3000", `--secret=${KEY}`,
      "--passphrase", "correct-horse-battery", "--pin", "482913", "-e", "AKIAIOSFODNN7EXAMPLE", "-e", "PORT"]))
      .toEqual(["-y", "pkg", "--api-key", "[redacted]", "--header", "[redacted]", "--port", "3000", "--secret=[redacted]",
        "--passphrase", "[redacted]", "--pin", "[redacted]", "-e", "[redacted]", "-e", "PORT"]);
  });

  it("shows the plain structure of a command line", () => {
    const plain = ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me/Documents", "@playwright/mcp@latest", "--port=3000", "--path", "./src",
      "run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN", "ghcr.io/github/github-mcp-server", "/Users/me/Library/Application Support/x.json"];
    expect(previewArgs(plain)).toEqual(plain);
  });

  it("shows an app's own binary but still hides mixed-case folder names that are not the system's", () => {
    expect(previewValue("/Applications/screenpipe.app/Contents/MacOS/bun")).toBe("/Applications/screenpipe.app/Contents/MacOS/bun");
    expect(previewValue("/Applications/x.app/Contents/aBcDeFgH/bun")).toBe("[redacted]");
  });
});
