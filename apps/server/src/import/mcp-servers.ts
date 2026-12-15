import { createHash } from "node:crypto";
import { connectorForUrl, connectorServerName, MCP_SERVER_NAME_MAX, type McpImportTool, type McpTransport } from "@realm/contracts";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { REDACTED } from "../mcp/redact";
import { readText } from "./discover";
import { projectMcpConfigs, type ImportRoots, type McpConfigFile } from "./sources";

/**
 * The MCP servers the user's other tools are set up with, read from their config files for
 * Connections' "Import from other tools".
 *
 * Every tool spells the same few facts its own way: `mcpServers` in most JSON files, `servers` in
 * VS Code's, `[mcp_servers.<name>]` in Codex's TOML; the address as `url`, `serverUrl` (Windsurf,
 * Antigravity) or `httpUrl` (Gemini CLI, whose `url` is SSE); headers as `headers` or Codex's
 * `http_headers`. This file reads each into one shape and merges what several tools share.
 *
 * Like the rest of the import, the files are opened read-only and an unreadable one is an absence.
 * `env` and header values are secrets: they stay in `FoundMcpServer` on the server, and nothing here
 * logs them.
 */
export type FoundMcpServer = {
  key: string;
  name: string;
  transport: McpTransport;
  command: string; args: string[]; env: Record<string, string>;
  url: string; headers: Record<string, string>;
  connectorId: string | null;
  disabled: boolean;
  notes: string[];
  sources: { tool: McpImportTool; project: string | null }[];
};

/** User-level configs first, in `roots.mcpConfigs` order, then each project folder's. A server several
 *  tools share is listed once; the first config it was found in supplies its fields. */
export function findMcpServers(roots: ImportRoots, projectDirs: readonly string[]): FoundMcpServer[] {
  const byKey = new Map<string, FoundMcpServer>();
  const add = (tool: McpImportTool, project: string | null, entries: Record<string, unknown>) => {
    for (const [name, entry] of Object.entries(entries)) {
      const s = readEntry(tool, name, entry);
      if (!s) continue;
      const had = byKey.get(s.key);
      if (!had) { byKey.set(s.key, { ...s, sources: [{ tool, project }] }); continue; }
      if (!had.sources.some((x) => x.tool === tool && x.project === project)) had.sources.push({ tool, project });
      had.disabled &&= s.disabled;
      for (const n of s.notes) if (!had.notes.includes(n)) had.notes.push(n);
    }
  };
  for (const file of roots.mcpConfigs) {
    const doc = readConfig(file);
    if (doc) add(file.tool, null, serversOf(file.tool, doc));
  }
  const claudeJson = roots.mcpConfigs.find((f) => f.tool === "claude-code");
  const claudeProjects = claudeJson ? record(readConfig(claudeJson)?.projects) : {};
  for (const dir of projectDirs) {
    // Claude Code's `claude mcp add` (local scope) writes under the folder's path in ~/.claude.json.
    add("claude-code", dir, record(record(claudeProjects[dir]).mcpServers));
    for (const file of projectMcpConfigs(dir)) {
      const doc = readConfig(file);
      if (doc) add(file.tool, dir, serversOf(file.tool, doc));
    }
  }
  // Two different servers several tools call by one name (a `nia` command here, a `nia` URL there)
  // are listed, and added, as `nia` and `nia-2`.
  const names = new Set<string>();
  return [...byKey.values()].map((s) => {
    const name = freeName(s.name, names);
    names.add(name.toLowerCase());
    return { ...s, name };
  });
}

/** `base`, or the first of `base-2`, `base-3`… that `taken` (lower-cased) does not hold. */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const name = base.slice(0, MCP_SERVER_NAME_MAX - suffix.length) + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** The parsed file, or null when it is missing or not a document of its format. */
function readConfig(file: McpConfigFile): Record<string, unknown> | null {
  const text = readText(file.path);
  if (text === null) return null;
  if (file.path.endsWith(".toml")) {
    try { return parseToml(text) as Record<string, unknown>; } catch { return null; }
  }
  // JSONC, because VS Code's mcp.json takes comments and trailing commas, and a plain JSON file is
  // read the same way.
  const errors: ParseError[] = [];
  const doc: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length === 0 ? record(doc) : null;
}

function serversOf(tool: McpImportTool, doc: Record<string, unknown>): Record<string, unknown> {
  if (tool === "codex") return record(doc.mcp_servers);
  if (tool === "vscode") return record(doc.servers);
  return record(doc.mcpServers);
}

type Entry = Omit<FoundMcpServer, "sources">;

function readEntry(tool: McpImportTool, rawName: string, value: unknown): Entry | null {
  const e = record(value);
  const notes: string[] = [];
  const disabled = e.disabled === true || e.enabled === false;
  const command = str(e.command);
  const url = str(e.httpUrl) || str(e.url) || str(e.serverUrl);
  const type = str(e.type).toLowerCase();

  if (tool === "codex") {
    if (Array.isArray(e.env_vars) && e.env_vars.length > 0) notes.push("Codex passes it variables from your shell, which Realm doesn't copy. Add them under Edit if it needs them.");
    if (str(e.bearer_token_env_var) || Object.keys(record(e.env_http_headers)).length > 0) notes.push("Codex reads its token from your shell. Sign in or add the header in Realm.");
  }
  if (tool === "vscode" && str(e.envFile)) notes.push("VS Code loads its variables from a file, which Realm doesn't copy.");

  if (command) {
    const args = strings(e.args);
    // `npx mcp-remote <url>` is how tools without remote support reach a remote server. When the
    // address is a catalog connector, Realm connects to it directly and signs in itself.
    const remote = args.find((a, i) => i > 0 && /^https?:\/\//.test(a) && /^mcp-remote(@|$)/.test(args[i - 1] ?? ""));
    const connector = remote ? connectorForUrl(remote) : undefined;
    if (connector) return asConnector(connector, disabled);
    const env = secrets(e.env);
    placeholders([command, ...args, ...Object.values(env)], notes);
    return { key: stdioKey(command, args), name: serverName(rawName), transport: "stdio", command, args, env, url: "", headers: {}, connectorId: null, disabled, notes };
  }
  if (!/^https?:\/\//i.test(url)) return null;
  // Claude Code skips an address with no `type`, and Realm has no WebSocket transport.
  if (tool === "claude-code" && (!type || type === "ws")) return null;
  const connector = connectorForUrl(url);
  if (connector) return asConnector(connector, disabled);
  const headers = secrets(tool === "codex" ? e.http_headers : e.headers);
  placeholders([url, ...Object.values(headers)], notes);
  return { key: urlKey(url), name: serverName(rawName), transport: remoteTransport(tool, type, e, url), command: "", args: [], env: {}, url, headers, connectorId: null, disabled, notes };
}

/** A catalog server is added as the catalog adds it: its own address, and OAuth in Realm. The other
 *  tool's headers, tokens and wrapper process stay behind. */
function asConnector(c: NonNullable<ReturnType<typeof connectorForUrl>>, disabled: boolean): Entry {
  return { key: `connector:${c.id}`, name: connectorServerName(c), transport: c.transport, command: "", args: [], env: {}, url: c.url, headers: {},
    connectorId: c.id, disabled, notes: [] };
}

/** `type` where the tool writes one (Claude Code, VS Code); Gemini CLI's `url` is SSE and its `httpUrl`
 *  streamable HTTP; Codex and Antigravity speak only streamable HTTP; with nothing said (Cursor,
 *  Windsurf), an address ending in `/sse` is SSE. */
function remoteTransport(tool: McpImportTool, type: string, e: Record<string, unknown>, url: string): McpTransport {
  if (type.includes("sse")) return "sse";
  if (type.includes("http")) return "http";
  if (tool === "gemini") return str(e.httpUrl) ? "http" : "sse";
  if (tool === "codex" || tool === "antigravity") return "http";
  return /\/sse\/?$/.test(new URL(url).pathname) ? "sse" : "http";
}

/** What makes two configs one server, also applied to the servers already in Realm. */
export function mcpServerKey(s: { name?: string; transport: McpTransport; command: string; args: readonly string[]; url: string }): string {
  if (s.transport === "stdio") return stdioKey(s.command, s.args);
  const c = connectorForUrl(s.url);
  return c ? `connector:${c.id}` : urlKey(s.url);
}
// Hashed, because a command line or a query string can hold a key and the key goes to the client.
const stdioKey = (command: string, args: readonly string[]) => `stdio:${digest(JSON.stringify([command, ...args]))}`;
function urlKey(url: string): string {
  try { const u = new URL(url); return `url:${digest(`${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}${u.search}`)}`; } catch { return `url:${digest(url)}`; }
}
const digest = (s: string) => createHash("sha256").update(s).digest("base64url").slice(0, 22);

/** A tool's own name for the server, made into one Realm takes. */
function serverName(raw: string): string {
  const name = raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+/, "").slice(0, MCP_SERVER_NAME_MAX);
  return name || "server";
}

/** `${VAR}`, `${env:VAR}`, `${input:id}`: the tool fills these in when it starts the server, and Realm can't. */
function placeholders(values: readonly string[], notes: string[]): void {
  const names = new Set(values.flatMap((v) => [...v.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]!)));
  if (names.size > 0) notes.push(`Refers to ${[...names].map((n) => `\${${n}}`).join(", ")}, which Realm can't fill in. Set the value under Edit after importing.`);
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const secrets = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(record(v)).filter((kv): kv is [string, string] => kv[0] !== "" && typeof kv[1] === "string"));

const SENSITIVE = /key|token|secret|passw|auth|bearer|header|cookie|credential/i;

/**
 * Arguments as the import preview shows them. A command line can carry a key as well as `env` can
 * (`--api-key sk-…`, `--header "Authorization: Bearer …"`), and the preview is drawn before anyone
 * chose to put it in Realm, so the value after a flag that names a secret is not sent.
 */
export function previewArgs(args: readonly string[]): string[] {
  return args.map((a, i) => {
    const eq = /^(--?[^=\s]+)=/.exec(a);
    if (eq && SENSITIVE.test(eq[1]!)) return `${eq[1]}=${REDACTED}`;
    if (/^(bearer|basic)\s/i.test(a) || (/^[\w-]+:\s*\S/.test(a) && SENSITIVE.test(a.split(":")[0]!))) return REDACTED;
    const prev = args[i - 1] ?? "";
    return /^--?\w/.test(prev) && !prev.includes("=") && SENSITIVE.test(prev) && !a.startsWith("-") ? REDACTED : a;
  });
}

/** An address as the preview shows it: no user info, no query, and no path segment that reads as a
 *  token (`/s/<key>/mcp`), the three places vendors put a key in a URL. */
export function previewUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = ""; u.password = ""; u.search = ""; u.hash = "";
    u.pathname = u.pathname.split("/").map((seg) => (looksLikeToken(seg) ? REDACTED : seg)).join("/");
    return u.toString().replaceAll(encodeURIComponent(REDACTED), REDACTED);
  } catch { return ""; }
}
const looksLikeToken = (seg: string) => seg.length >= 20 && /^[\w.~-]+$/.test(seg) && /\d/.test(seg) && /[a-z]/i.test(seg);
