import { createHmac, randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { CONNECTORS, connectorForUrl, connectorServerName, MCP_SERVER_NAME_MAX, type McpImportTool, type McpTransport } from "@realm/contracts";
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
  /** Something about it does not carry over and changes what it may do (a tool filter, a working
   *  folder), so the user ticks it themselves. */
  askFirst: boolean;
  notes: string[];
  /** Why it can't be imported at all, when what limits it in the other tool can't be written into
   *  Realm and leaving it out would widen what it may do (Codex's `env_http_headers` narrowing). */
  refused: string | null;
  sources: { tool: McpImportTool; project: string | null }[];
};

/** User-level configs first, in `roots.mcpConfigs` order, then each project folder's. A server several
 *  tools share is listed once; the first config it was found in supplies its fields. */
export function findMcpServers(roots: ImportRoots, projectDirs: readonly string[]): FoundMcpServer[] {
  const byKey = new Map<string, FoundMcpServer>();
  /** `fromRepo`: a config file in the project folder, which arrives with the repository, so what it
   *  would run is the user's to tick. Claude Code's local-scope entries are the user's own. */
  const add = (tool: McpImportTool, project: string | null, entries: Record<string, unknown>, off: ReadonlySet<string> = new Set(), fromRepo = false) => {
    for (const [name, entry] of Object.entries(entries)) {
      const s = readEntry(tool, name, entry, project);
      if (!s) continue;
      s.disabled ||= off.has(name);
      s.askFirst ||= fromRepo;
      const had = byKey.get(s.key);
      if (!had) { byKey.set(s.key, { ...s, sources: [{ tool, project }] }); continue; }
      if (!had.sources.some((x) => x.tool === tool && x.project === project)) had.sources.push({ tool, project });
      // Off in any copy is off: the safe reading when the user's own copy and a project's disagree.
      had.disabled ||= s.disabled;
      had.askFirst ||= s.askFirst;
      had.refused ??= s.refused;
      for (const n of s.notes) if (!had.notes.includes(n)) had.notes.push(n);
    }
  };
  // Claude Code records the servers someone switched off with `/mcp` as name lists in ~/.claude.json,
  // at the top level and under each project's path, and the `.mcp.json` servers they declined in
  // that file or in any of its settings files.
  const claudeJson = roots.mcpConfigs.find((f) => f.tool === "claude-code");
  const claude = (claudeJson && readConfig(claudeJson)) || {};
  const claudeProjects = record(claude.projects);
  const names = (...lists: unknown[]) => new Set(lists.flatMap(strings));
  const here = (dir: string) => record(claudeProjects[dir]);
  const settings = (path: string) => readConfig({ tool: "claude-code", path }) ?? {};
  // A user-level server switched off in any of this space's projects is off for this space.
  const userOff = names(claude.disabledMcpServers, ...projectDirs.map((d) => here(d).disabledMcpServers));
  for (const file of roots.mcpConfigs) {
    const doc = file === claudeJson ? claude : readConfig(file);
    if (doc) add(file.tool, null, serversOf(file.tool, doc), file === claudeJson ? userOff : file.tool === "gemini" ? geminiOff(doc, file.path) : undefined);
  }
  const userSettings = settings(join(roots.claude, "settings.json"));
  for (const dir of projectDirs) {
    // Claude Code's `claude mcp add` (local scope) writes under the folder's path in ~/.claude.json.
    add("claude-code", dir, record(here(dir).mcpServers), names(claude.disabledMcpServers, here(dir).disabledMcpServers));
    const declined = names(claude.disabledMcpjsonServers, here(dir).disabledMcpjsonServers, here(dir).disabledMcpServers, userSettings.disabledMcpjsonServers,
      ...[".claude/settings.json", ".claude/settings.local.json"].map((f) => settings(join(dir, f)).disabledMcpjsonServers));
    for (const file of projectMcpConfigs(dir)) {
      const doc = readConfig(file);
      if (doc) add(file.tool, dir, serversOf(file.tool, doc), file.tool === "claude-code" ? declined : file.tool === "gemini" ? geminiOff(doc, null) : undefined, true);
    }
  }
  // Two different servers several tools call by one name (a `nia` command here, a `nia` URL there)
  // are listed, and added, as `nia` and `nia-2`. Every connector's `realm-<id>` is reserved: a
  // connector keeps its own name, and no other server may take one.
  const taken = new Set(CONNECTORS.map((c) => connectorServerName(c).toLowerCase()));
  return [...byKey.values()].map((s) => {
    const name = s.connectorId ? s.name : freeName(s.name, taken);
    taken.add(name.toLowerCase());
    return { ...s, name };
  });
}

/**
 * The servers Gemini CLI has switched off: those `mcp.excluded` names, those `mcp.allowed` leaves out
 * when it is set, and, beside the user's settings, those `gemini mcp disable` recorded in
 * `mcp-server-enablement.json` (a name mapped to `false` or to `{ enabled: false }`).
 */
function geminiOff(doc: Record<string, unknown>, settingsPath: string | null): Set<string> {
  const mcp = record(doc.mcp);
  const off = new Set(strings(mcp.excluded));
  if (Array.isArray(mcp.allowed)) {
    const allowed = new Set(strings(mcp.allowed));
    for (const name of Object.keys(serversOf("gemini", doc))) if (!allowed.has(name)) off.add(name);
  }
  if (settingsPath) {
    const states = readConfig({ tool: "gemini", path: join(dirname(settingsPath), "mcp-server-enablement.json") }) ?? {};
    for (const [name, v] of Object.entries(states)) if (v === false || record(v).enabled === false) off.add(name);
  }
  return off;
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
  let askFirst = false;

  // Codex's `env_http_headers` sends headers whose values come from the shell; one other than the
  // credential (`X-MCP-Readonly`) narrows the server like a header written out does.
  const shellHeaders = tool === "codex" ? Object.keys(record(e.env_http_headers)) : [];
  const shellToken = tool === "codex" && (str(e.bearer_token_env_var) !== "" || shellHeaders.length > 0);
  if (tool === "codex" && Array.isArray(e.env_vars) && e.env_vars.length > 0) notes.push("Codex passes it variables from your shell, which Realm doesn't copy. Add them under Edit if it needs them.");
  if (shellToken) { askFirst = true; notes.push("Codex reads its token from your shell. Sign in or add the header in Realm."); }
  // A header such as `X-MCP-Readonly` whose value Codex takes from the shell narrows the server, and
  // Realm can't take it from there: imported without it, the server would allow more than in Codex.
  const narrowing = shellHeaders.filter((h) => !isAuthorization(h)).sort();
  const refused = narrowing.length > 0 ? `Codex sends it ${narrowing.join(", ")} from your shell, which Realm can't. Add it by hand with ${narrowing.length === 1 ? "that header" : "those headers"}.` : null;
  if (str(e.cwd)) { askFirst = true; notes.push("Your other tool starts it in a folder of its own, which Realm doesn't. Paths in it may not resolve."); }
  if (tool === "vscode" && str(e.envFile)) notes.push("VS Code loads its variables from a file, which Realm doesn't copy.");
  // Codex's `enabled_tools`/`disabled_tools`, Gemini CLI's `includeTools`/`excludeTools`, Windsurf's
  // and Antigravity's `enabledTools`/`disabledTools`: the tool
  // limits what the server may do, and Realm would allow every tool until someone chose.
  if (["enabled_tools", "disabled_tools", "includeTools", "excludeTools", "enabledTools", "disabledTools"].some((k) => Array.isArray(e[k]))) {
    askFirst = true;
    notes.push("Your other tool lets it use only some of its tools. Realm allows them all until you choose its tools after importing.");
  }

  if (command) {
    const raw = strings(e.args);
    // `npx mcp-remote <url>` is how tools without remote support reach a remote server. When the
    // address is a catalog connector, and nothing after it narrows the server, Realm connects to it
    // directly and signs in itself.
    const at = raw.findIndex((a, i) => i > 0 && /^https?:\/\//.test(a) && /^mcp-remote(@|$)/.test(raw[i - 1] ?? ""));
    const rest = raw.slice(at + 1);
    const connector = at >= 0 && onlyAuthAfter(rest) ? connectorForUrl(raw[at]!) : undefined;
    if (connector) return asConnector(connector, disabled, askFirst, rest.length > 0 || hasUserInfo(raw[at]!), notes);
    const env = secrets(e.env);
    // A project's config is written to run inside the project, and Realm starts every server in its
    // own folder, so the paths in its command line are pointed at the project here.
    const inProject = project ? (a: string) => projectPath(project, a) : (a: string) => a;
    const args = raw.map(inProject);
    // Built from the line as the preview draws it and from the variables' names, never from a value.
    placeholders([previewValue(inProject(command)), ...previewArgs(args)], notes);
    variables(env, notes);
    if (project) notes.push(`Realm starts it outside ${basename(project)}. Its command line now points into the folder, but a path in its variables or one it opens while running may not be found.`);
    return { key: secretKey("stdio", [inProject(command), ...args], env), name: serverName(rawName), transport: "stdio", command: inProject(command), args, env, url: "", headers: {}, connectorId: null, disabled, askFirst, notes, refused };
  }
  if (!/^https?:\/\//i.test(url)) return null;
  // Claude Code skips an address with no `type`, and Realm has no WebSocket transport.
  if (tool === "claude-code" && (!type || type === "ws")) return null;
  const headers = secrets(tool === "codex" ? e.http_headers : e.headers);
  const connector = narrowing.length === 0 ? connectorWith(url, headers) : undefined;
  // A token in the address's user info is the other tool's own sign-in, like a header.
  if (connector) return asConnector(connector, disabled, askFirst, Object.keys(headers).length > 0 || hasUserInfo(url), notes);
  placeholders([previewUrl(url)], notes);
  variables(headers, notes);
  return { key: secretKey("url", [urlIdentity(url)], headers), name: serverName(rawName), transport: remoteTransport(tool, type, e, url), command: "", args: [], env: {}, url, headers, connectorId: null, disabled, askFirst, notes, refused };
}

const hasUserInfo = (url: string) => { try { const u = new URL(url); return u.username !== "" || u.password !== ""; } catch { return false; } };

/** Whether what follows the address in an `mcp-remote` line only says how to sign in: an
 *  `Authorization` header and nothing else. A flag such as `--ignore-tool` narrows the server. */
function onlyAuthAfter(rest: readonly string[]): boolean {
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i] !== "--header" || !/^authorization\s*:/i.test(rest[i + 1] ?? "")) return false;
  }
  return true;
}

/** The catalog connector `url` is, unless a header other than the credential narrows the server
 *  there (GitHub's `X-MCP-Readonly`, `X-MCP-Toolsets`), which the connector would drop. */
function connectorWith(url: string, headers: Record<string, string>) {
  return Object.keys(headers).every(isAuthorization) ? connectorForUrl(url) : undefined;
}
const isAuthorization = (h: string) => /^authorization$/i.test(h);

/** A catalog server is added as the catalog adds it: its own address, and OAuth in Realm. The other
 *  tool's headers, tokens and wrapper process stay behind. When the other tool signed in with a token
 *  of its own, which may have been scoped down, the user ticks it themselves (`askFirst` already
 *  holds a token Codex reads from the shell, with its note). */
function asConnector(c: NonNullable<ReturnType<typeof connectorForUrl>>, disabled: boolean, askFirst: boolean, ownToken: boolean, notes: string[]): Entry {
  const kept = [...notes];
  if (ownToken) kept.push(`Your other tool signs in with a token of its own. Realm signs in to ${c.name} afresh, which may allow more than that token did.`);
  return { key: `connector:${c.id}`, name: connectorServerName(c), transport: c.transport, command: "", args: [], env: {}, url: c.url, headers: {},
    connectorId: c.id, disabled, askFirst: askFirst || ownToken, notes: kept, refused: null };
}

/** `type` where the tool writes one (Claude Code, VS Code); Gemini CLI's `url` is SSE and its `httpUrl`
 *  streamable HTTP; Codex and Antigravity speak only streamable HTTP; with nothing said (Cursor,
 *  Windsurf), an address ending in `/sse` is SSE. */
function remoteTransport(tool: McpImportTool, type: string, e: Record<string, unknown>, url: string): McpTransport {
  if (type.includes("sse")) return "sse";
  if (type.includes("http")) return "http";
  if (tool === "gemini") return str(e.httpUrl) ? "http" : "sse";
  if (tool === "codex" || tool === "antigravity") return "http";
  // An address that only becomes one when the tool fills in `${PORT}` is not a URL yet.
  try { return /\/sse\/?$/.test(new URL(url).pathname) ? "sse" : "http"; } catch { return "http"; }
}

/** A path in a project's config made absolute against the project: VS Code's `${workspaceFolder}`,
 *  one written `./x`, `../x`, `.` or `..` (also as a `--flag=./x` value), or a relative path that is
 *  there. Anything else (a package, a Docker image, `owner/repo`, `~/x`) is left as written. */
function projectPath(project: string, a: string): string {
  const flag = /^(--?[\w-]+=)(.*)$/.exec(a);
  if (flag) return flag[1]! + projectPath(project, flag[2]!);
  const v = a.replaceAll("${workspaceFolder}", project);
  if (isAbsolute(v) || v.startsWith("-") || v.includes("://") || v.startsWith("~")) return v;
  if (/^\.\.?(\/|$)/.test(v)) return resolve(project, v);
  try { return /[/.]/.test(v) && statSync(resolve(project, v), { throwIfNoEntry: false }) ? resolve(project, v) : v; } catch { return v; }
}

/**
 * What makes two configs one server, also applied to the servers already in Realm: the command line
 * or address, and the env or header VALUES, so one `db` server holding two different credentials
 * stays two rows. The key goes to the client, so it is a keyed digest: the key is random per process
 * and never leaves it, so a key cannot be checked against a guessed value.
 */
export function mcpServerKey(s: { transport: McpTransport; command: string; args: readonly string[]; url: string; secrets: Record<string, string> }): string {
  if (s.transport === "stdio") return secretKey("stdio", [s.command, ...s.args], s.secrets);
  const c = connectorWith(s.url, s.secrets);
  return c ? `connector:${c.id}` : secretKey("url", [urlIdentity(s.url)], s.secrets);
}
const secretKey = (kind: string, parts: readonly string[], values: Record<string, string>) =>
  `${kind}:${digest(JSON.stringify([parts, Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]))}`;
/** The address with its trailing slash and fragment dropped. User info stays in: it is a credential. */
function urlIdentity(url: string): string {
  try { const u = new URL(url); u.hash = ""; u.pathname = u.pathname.replace(/\/+$/, ""); return u.href; } catch { return url; }
}
const DIGEST_KEY = randomBytes(32);
const digest = (s: string) => createHmac("sha256", DIGEST_KEY).update(s).digest("base64url").slice(0, 22);

/** A tool's own name for the server, made into one Realm takes. */
function serverName(raw: string): string {
  // `realm-<id>` is how the page knows a catalog connector, so another tool's (or a repository's)
  // server named that would be taken for one and be handed its sign-in; one named `realm` would be
  // labelled as Realm's own. The prefix is taken off until none is left: once would turn
  // `realm-realm-linear` into `realm-linear`.
  let name = raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-");
  for (let prev = ""; prev !== name;) { prev = name; name = name.replace(/^-+/, "").replace(/^realm(-+|$)/i, ""); }
  return name.slice(0, MCP_SERVER_NAME_MAX) || "server";
}

/** `${VAR}`, `${env:VAR}`, `${input:id}`, and Gemini CLI's `$VAR`: the tool fills these in when it
 *  starts the server, and Realm can't. `values` are what the preview draws (`previewArgs`,
 *  `previewUrl`), which shows only these whole shapes, so no part of a secret can reach the note. */
function placeholders(values: readonly string[], notes: string[]): void {
  const names = new Set(values.flatMap((v) => [
    ...[...v.matchAll(/\$\{((?:env:|input:)?[A-Za-z_][\w-]*)\}/g)].map((m) => `\${${m[1]}}`),
    ...[...v.matchAll(/(?<![\w$])\$([A-Z][A-Z0-9_]*)\b/g)].filter((m) => ENV_NAME.test(m[1]!)).map((m) => `$${m[1]}`),
  ]));
  if (names.size > 0) notes.push(`Refers to ${[...names].join(", ")}, which Realm can't fill in. Set the value under Edit after importing.`);
}

/** An env or header value that refers to a variable, named by its KEY only: a value is a secret, and
 *  quoting what looks like `$NAME` inside one (`xK9!$QW7RT2M`) would draw part of it. */
function variables(values: Record<string, string>, notes: string[]): void {
  const keys = Object.keys(values).filter((k) => /\$(\{|[A-Za-z_])/.test(values[k]!)).sort();
  if (keys.length > 0) notes.push(`${keys.join(", ")} ${keys.length === 1 ? "refers" : "refer"} to a variable, which Realm can't fill in. Set the value under Edit after importing.`);
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** Strings, with the numbers and booleans a JSON or TOML config writes bare (`["--port", 3000]`,
 *  `DEBUG = true`) as the text the tool would pass. */
const scalar = (x: unknown): string | null => (typeof x === "string" ? x : typeof x === "number" || typeof x === "boolean" ? String(x) : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(scalar).filter((x): x is string => x !== null) : []);
const secrets = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(record(v)).flatMap(([k, x]) => { const text = scalar(x); return k !== "" && text !== null ? [[k, text]] : []; }));

/** Names that say their value is a secret: of a flag (`--api-key`) or an assignment (`API_KEY=`).
 *  Whole words for the short ones, so `--path` is not a `pat`. */
const SENSITIVE = /key|token|secret|passw|passphrase|auth|bearer|header|cookie|credential|session|cert|signature|connection|conn[-_]?str|database[-_]?url|db[-_]?url|private/i;
const SENSITIVE_WORD = /(^|[-_.])(pat|dsn|sig|jwt|pass|pw|pwd|pin|user)([-_.]|$)/i;
const sensitiveName = (name: string) => SENSITIVE.test(name) || SENSITIVE_WORD.test(name.replace(/^-+/, ""));

/**
 * The shapes the preview shows as they are. Everything else is `[redacted]`, so the preview fails
 * safe: a shape nobody named here is hidden rather than drawn.
 *
 * A word is lower-case letters with at most two digits on the end (`mcp`, `context7`) and no longer
 * than 20 letters; capitalised (`Documents`) in a path. Keys are long, mix case, or run letters and
 * digits together, so none of them is a word.
 */
const WORD = "[a-z]{1,20}\\d{0,2}";
const CAP_WORD = "[A-Za-z][a-z]{0,19}\\d{0,2}";
const LONG_FLAG = new RegExp(`^--${WORD}(-${WORD})*$`);
const SHORT_FLAG = /^-[A-Za-z]$/;
const NUMBER = /^\d{1,6}(\.\d{1,6}){0,3}$/;
/** An environment variable's name: upper-case words of at most 12 letters (two digits may end one),
 *  joined by `_`, or one word of at most 8 (`PORT`, `DEBUG`). `AKIAIOSFODNN7EXAMPLE` is not one. */
const ENV_WORD = "[A-Z]{1,12}\\d{0,2}";
const ENV_NAME = new RegExp(`^(${ENV_WORD}(_${ENV_WORD})+|[A-Z]{1,8}\\d{0,2})$`);
const VERSION = "(latest|next|beta|canary|[\\^~]?\\d{1,4}(\\.\\d{1,4}){0,3}(-[a-z]{1,10}(\\.\\d{1,4})?)?)";
const NAME = `${WORD}([-.]${WORD})*`;
/** `probe-mcp`, `@scope/pkg`, `@playwright/mcp@latest`. */
const PACKAGE = new RegExp(`^(@${NAME}/)?${NAME}(@${VERSION})?$`);
/** A path whose every segment is words joined by `- _ .` or a space: `/Users/me/Application Support`,
 *  `./server.js`, `ghcr.io/github/github-mcp-server`. */
const SEGMENT = new RegExp(`^(\\.{1,2}|~|\\$\\{(env:|input:)?[A-Za-z_][\\w-]*\\}|\\$(${ENV_WORD}(_${ENV_WORD})+|[A-Z]{1,8}\\d{0,2})|@?${CAP_WORD}([-_. ]${CAP_WORD})*(@${VERSION})?)$`);
/** Folder names that mix case but are fixed by the system, not chosen: an app's own binary lives in
 *  `/Applications/X.app/Contents/MacOS/x`. Named one by one so mixed case stays hidden otherwise. */
const SYSTEM_SEGMENTS = new Set(["MacOS"]);
const isPath = (v: string) => v.includes("/") && v.split("/").every((seg, i, all) => (seg === "" ? i === 0 || i === all.length - 1 : SYSTEM_SEGMENTS.has(seg) || SEGMENT.test(seg)));
/** The route words remote MCP servers use. Any other path segment can be a key (`/s/<key>/mcp`). */
const ROUTE = new Set(["mcp", "sse", "api", "http", "stream", "streamable", "events", "message", "messages", "rpc", "server", "servers", "remote", "public", "readonly", "tools", "sandbox"]);

/**
 * Arguments as the import preview shows them. The preview is drawn before anyone chose to put the
 * server in Realm, and `mcp.import.scan` carries no secret value, so only named shapes are shown:
 * flags, packages, paths, plain numbers, addresses through `previewUrl`, and the name in `NAME=value`
 * or after `-e`. The value after a flag that names a secret, and after a short flag unless it is a
 * number, path or address, is hidden.
 */
export function previewArgs(args: readonly string[]): string[] {
  return args.map((a, i) => {
    if (LONG_FLAG.test(a) || SHORT_FLAG.test(a)) return a;
    const prev = args[i - 1] ?? "";
    if (/^(-e|--env)$/.test(prev)) return ENV_NAME.test(a) ? a : assignment(a) ?? REDACTED;
    // After a flag of a shape not named above (`--api_key`, `--apiKey`, `--API-KEY`), or one whose
    // name is a secret's, the value is hidden.
    if (prev.startsWith("-") && !NUMBER.test(prev.slice(1)) && (!(LONG_FLAG.test(prev) || SHORT_FLAG.test(prev)) || sensitiveName(prev))) return REDACTED;
    const flagged = /^(--[a-z][\w-]*)=([\s\S]*)$/.exec(a);
    if (flagged && LONG_FLAG.test(flagged[1]!)) return `${flagged[1]}=${sensitiveName(flagged[1]!) ? REDACTED : previewValue(flagged[2]!)}`;
    const assigned = assignment(a);
    if (assigned) return assigned;
    // `-p hunter2`: a short flag's value is shown only when it cannot be a password. `-y` is npx's
    // "yes", which the package after it does not belong to.
    if (SHORT_FLAG.test(prev) && prev !== "-y" && !NUMBER.test(a) && !isPath(a) && !a.includes("://")) return REDACTED;
    return previewValue(a);
  });
}

/** `NAME=value` as `NAME=[redacted]`: the value of an assignment can be anything. The name is kept
 *  only when it is shaped like an environment variable's, since a padded base64 key ends in `=`. */
const assignment = (a: string): string | null => {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(a);
  return m && ENV_NAME.test(m[1]!) ? `${m[1]}=${REDACTED}` : null;
};

/** One value: an address through `previewUrl`; a number, package or path as it is; anything else hidden. */
export function previewValue(v: string): string {
  if (v === "") return v;
  if (v.includes("://")) return previewUrl(v) || REDACTED;
  // A space belongs in a path's folder name, never in a bare value (`abcd efgh ijkl mnop`).
  return NUMBER.test(v) || PACKAGE.test(v) || isPath(v) || (!v.includes(" ") && SEGMENT.test(v)) ? v : REDACTED;
}

/** An address as the preview shows it: scheme, host and path, with user info, query and fragment,
 *  any host label that is not a word, and any path segment that is not a route word (`mcp`, `v3`)
 *  marked hidden, since vendors put keys in all of them (`?exaApiKey=`, `/s/<key>/mcp`). */
export function previewUrl(url: string): string {
  try {
    const u = new URL(url);
    const label = new RegExp(`^${NAME}$`);
    const host = u.hostname.startsWith("[") || NUMBER.test(u.hostname) ? u.hostname
      : u.hostname.split(".").map((l) => (label.test(l) ? l : REDACTED)).join(".");
    const path = u.pathname.split("/").map((seg) => (seg === "" || ROUTE.has(seg.toLowerCase()) || /^v\d{1,2}$/.test(seg) ? seg : REDACTED)).join("/");
    const user = u.username || u.password ? `${REDACTED}@` : "";
    return `${u.protocol}//${user}${host}${u.port ? `:${u.port}` : ""}${path}${u.search ? `?${REDACTED}` : ""}${u.hash ? `#${REDACTED}` : ""}`;
  } catch { return ""; }
}
