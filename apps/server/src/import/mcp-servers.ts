import { createHmac, randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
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
  const add = (tool: McpImportTool, project: string | null, entries: Record<string, unknown>, off: ReadonlySet<string> = new Set()) => {
    for (const [name, entry] of Object.entries(entries)) {
      const s = readEntry(tool, name, entry, project);
      if (!s) continue;
      s.disabled ||= off.has(name);
      const had = byKey.get(s.key);
      if (!had) { byKey.set(s.key, { ...s, sources: [{ tool, project }] }); continue; }
      if (!had.sources.some((x) => x.tool === tool && x.project === project)) had.sources.push({ tool, project });
      had.disabled &&= s.disabled;
      for (const n of s.notes) if (!had.notes.includes(n)) had.notes.push(n);
    }
  };
  // Claude Code records the servers someone switched off, or declined from a project's `.mcp.json`,
  // as name lists in ~/.claude.json, at the top level and per project.
  const claudeJson = roots.mcpConfigs.find((f) => f.tool === "claude-code");
  const claude = (claudeJson && readConfig(claudeJson)) || {};
  const claudeProjects = record(claude.projects);
  const names = (...lists: unknown[]) => new Set(lists.flatMap(strings));
  for (const file of roots.mcpConfigs) {
    const doc = file === claudeJson ? claude : readConfig(file);
    if (doc) add(file.tool, null, serversOf(file.tool, doc), file === claudeJson ? names(claude.disabledMcpServers) : undefined);
  }
  for (const dir of projectDirs) {
    const here = record(claudeProjects[dir]);
    // Claude Code's `claude mcp add` (local scope) writes under the folder's path in ~/.claude.json.
    add("claude-code", dir, record(record(here).mcpServers), names(claude.disabledMcpServers, here.disabledMcpServers));
    for (const file of projectMcpConfigs(dir)) {
      const doc = readConfig(file);
      if (!doc) continue;
      add(file.tool, dir, serversOf(file.tool, doc), file.tool === "claude-code"
        ? names(claude.disabledMcpjsonServers, here.disabledMcpjsonServers, here.disabledMcpServers) : undefined);
    }
  }
  // Two different servers several tools call by one name (a `nia` command here, a `nia` URL there)
  // are listed, and added, as `nia` and `nia-2`.
  const taken = new Set<string>();
  return [...byKey.values()].map((s) => {
    const name = freeName(s.name, taken);
    taken.add(name.toLowerCase());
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

function readEntry(tool: McpImportTool, rawName: string, value: unknown, project: string | null): Entry | null {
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
    const raw = strings(e.args);
    // `npx mcp-remote <url>` is how tools without remote support reach a remote server. When the
    // address is a catalog connector, Realm connects to it directly and signs in itself.
    const remote = raw.find((a, i) => i > 0 && /^https?:\/\//.test(a) && /^mcp-remote(@|$)/.test(raw[i - 1] ?? ""));
    const connector = remote ? connectorForUrl(remote) : undefined;
    if (connector) return asConnector(connector, disabled);
    const env = secrets(e.env);
    placeholders([command, ...raw, ...Object.values(env)], notes);
    // A project's config is written to run inside the project, and Realm starts every server in its
    // own folder, so the paths in it are pointed at the project here.
    const inProject = project ? (a: string) => projectPath(project, a) : (a: string) => a;
    const args = raw.map(inProject);
    if (project) notes.push(`Realm starts it outside ${basename(project)}. Its paths now point into the folder, but a file it opens by a relative path while running may not be found.`);
    return { key: secretKey("stdio", [inProject(command), ...args], env), name: serverName(rawName), transport: "stdio", command: inProject(command), args, env, url: "", headers: {}, connectorId: null, disabled, notes };
  }
  if (!/^https?:\/\//i.test(url)) return null;
  // Claude Code skips an address with no `type`, and Realm has no WebSocket transport.
  if (tool === "claude-code" && (!type || type === "ws")) return null;
  const connector = connectorForUrl(url);
  if (connector) return asConnector(connector, disabled);
  const headers = secrets(tool === "codex" ? e.http_headers : e.headers);
  placeholders([url, ...Object.values(headers)], notes);
  return { key: secretKey("url", [urlIdentity(url)], headers), name: serverName(rawName), transport: remoteTransport(tool, type, e, url), command: "", args: [], env: {}, url, headers, connectorId: null, disabled, notes };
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

/** A relative path in a project's config made absolute against the project: `./bin/server`, `..`,
 *  or a file such as `tool.js` that is there. A bare word (`npx`, a package name) is left alone. */
function projectPath(project: string, a: string): string {
  if (isAbsolute(a) || a.startsWith("-") || a.includes("://")) return a;
  if (/^\.\.?(\/|$)/.test(a) || (a.includes("/") && !a.startsWith("@"))) return resolve(project, a);
  try { return /\.\w+$/.test(a) && statSync(resolve(project, a)).isFile() ? resolve(project, a) : a; } catch { return a; }
}

/**
 * What makes two configs one server, also applied to the servers already in Realm: the command line
 * or address, and the env or header VALUES, so one `db` server holding two different credentials
 * stays two rows. The key goes to the client, so it is a keyed digest: the key is random per process
 * and never leaves it, so a key cannot be checked against a guessed value.
 */
export function mcpServerKey(s: { transport: McpTransport; command: string; args: readonly string[]; url: string; secrets: Record<string, string> }): string {
  if (s.transport === "stdio") return secretKey("stdio", [s.command, ...s.args], s.secrets);
  const c = connectorForUrl(s.url);
  return c ? `connector:${c.id}` : secretKey("url", [urlIdentity(s.url)], s.secrets);
}
const secretKey = (kind: string, parts: readonly string[], values: Record<string, string>) =>
  `${kind}:${digest(JSON.stringify([parts, Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]))}`;
function urlIdentity(url: string): string {
  try { const u = new URL(url); return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}${u.search}`; } catch { return url; }
}
const DIGEST_KEY = randomBytes(32);
const digest = (s: string) => createHmac("sha256", DIGEST_KEY).update(s).digest("base64url").slice(0, 22);

/** A tool's own name for the server, made into one Realm takes. */
function serverName(raw: string): string {
  const name = raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+/, "").slice(0, MCP_SERVER_NAME_MAX);
  return name || "server";
}

/** `${VAR}`, `${env:VAR}`, `${input:id}`: the tool fills these in when it starts the server, and Realm
 *  can't. The note names the variable only: what follows `:-` in `${VAR:-default}` can be a key. */
function placeholders(values: readonly string[], notes: string[]): void {
  const names = new Set(values.flatMap((v) => [...v.matchAll(/\$\{([A-Za-z_][\w.]*(?::[A-Za-z_][\w.-]*)?)(?=[}:])/g)].map((m) => m[1]!)));
  if (names.size > 0) notes.push(`Refers to ${[...names].map((n) => `\${${n}}`).join(", ")}, which Realm can't fill in. Set the value under Edit after importing.`);
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const secrets = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(record(v)).filter((kv): kv is [string, string] => kv[0] !== "" && typeof kv[1] === "string"));

/** Names that say their value is a secret: of a flag (`--api-key`), an assignment (`API_KEY=`) or a
 *  header. Whole words for the short ones, so `--path` is not a `pat`. */
const SENSITIVE = /key|token|secret|passw|auth|bearer|header|cookie|credential|session|cert|signature|connection|conn[-_]?str|database[-_]?url|db[-_]?url|private/i;
const SENSITIVE_WORD = /(^|[-_.])(pat|dsn|sig|jwt|pass|pw|pwd)([-_.]|$)/i;
const sensitiveName = (name: string) => SENSITIVE.test(name) || SENSITIVE_WORD.test(name.replace(/^-+/, ""));
const FLAG = /^--?[A-Za-z][\w.-]*$/;
const ENV_FLAG = /^(-e|--env)$/;

/**
 * Arguments as the import preview shows them. The preview is drawn before anyone chose to put the
 * server in Realm, and `mcp.import.scan` carries no secret value, so this fails safe: a flag, a word,
 * a version or a path made of plain words is shown, and anything else, such as a value after a flag
 * that names a secret, after `-e`, in `NAME=value` with a secret's name, a URL's user info, query or
 * token-like path segment, or any argument with spaces, quotes or braces in it, is `[redacted]`.
 */
export function previewArgs(args: readonly string[]): string[] {
  return args.map((a, i) => {
    const prev = args[i - 1] ?? "";
    if (ENV_FLAG.test(prev)) return assignment(a, true);
    if (FLAG.test(prev) && sensitiveName(prev)) return REDACTED;
    if (FLAG.test(a)) return a;
    return assignment(a, false);
  });
}

/** `NAME=value` with the value judged on its own, or redacted when the name is a secret's or the
 *  argument followed `-e`. Anything that is no assignment is a plain value. */
function assignment(a: string, afterEnv: boolean): string {
  const m = /^(-{0,2}[A-Za-z_][\w.-]*)=([\s\S]*)$/.exec(a);
  if (!m) return afterEnv && /^[A-Za-z_]\w*$/.test(a) ? a : previewValue(a);
  return afterEnv || sensitiveName(m[1]!) ? `${m[1]}=${REDACTED}` : `${m[1]}=${previewValue(m[2]!)}`;
}

/** One value: an address through `previewUrl`, a path segment by segment, anything else whole. */
export function previewValue(v: string): string {
  if (v.includes("://")) return previewUrl(v) || REDACTED;
  if (!/^[\w@./:~+,${}-]*$/.test(v)) return REDACTED;
  return v.split("/").map((seg) => (plainText(seg) ? seg : REDACTED)).join("/");
}

/** An address as the preview shows it: scheme, host and path, with no user info, query or fragment,
 *  and any host label or path segment that is not plain words (`/s/<key>/mcp`) taken out. */
export function previewUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.startsWith("[") ? u.hostname : u.hostname.split(".").map((l) => (plainText(l) ? l : REDACTED)).join(".");
    const path = u.pathname.split("/").map((seg) => (plainText(decoded(seg)) ? seg : REDACTED)).join("/");
    return `${u.protocol}//${host}${u.port ? `:${u.port}` : ""}${path}`;
  } catch { return ""; }
}
const decoded = (seg: string): string => { try { return decodeURIComponent(seg); } catch { return "%"; } };

/**
 * Whether a piece of text reads as plain words rather than a key: each run between `@ . : ~ + , _ -`
 * is a lower-case word with at most a short number on its end (`mcp`, `v3`, `es2022`), a capitalised
 * or upper-case word, or a short number. A `${NAME}` placeholder counts as a word; one with a
 * `:-default` does not, since the default can be the key. Mixed case, letters and digits mixed through,
 * and anything long are not plain.
 */
function plainText(s: string): boolean {
  const t = s.replace(/\$\{[A-Za-z_][\w.]*(?::[A-Za-z_][\w.-]*)?\}/g, "x");
  return /^[\w@.:~+,-]*$/.test(t) && t.split(/[@.:~+,_-]/).every((p) => p === "" || (p.length <= 24 && PLAIN_WORD.test(p)));
}
const PLAIN_WORD = /^(?:[a-z]+\d{0,4}|[A-Z][a-z]+|[A-Z]+|\d{1,8})$/;
