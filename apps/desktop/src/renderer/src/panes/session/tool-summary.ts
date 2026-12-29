import { bareToolName, connectorById, realmToolSummary } from "@realm/contracts";
import type { IconName } from "@realm/ui";
import { isRealmServer, mcpServerMark } from "../../components/mcp-mark";
import { fileDiffsFor, isUnifiedDiff, parseUnifiedDiff } from "./rich/diff";

/** The keys an unknown tool's input most often names its subject under, most telling first. */
const NAMING_KEYS = ["title", "name", "query", "url", "path", "file_path", "intent", "description", "prompt"];

/** One-line summary of a tool call's input, per well-known tool; else its naming field or its first
 *  string field. */
export function toolSummary(name: string, input: Record<string, unknown>): string {
  const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : null);
  const realm = realmToolSummary(name, input);
  if (realm !== null) return realm;
  switch (name) {
    case "Bash": return str("command") ?? "";
    case "Read": case "Write": case "Edit": case "MultiEdit": case "NotebookEdit": return str("file_path") ?? str("notebook_path") ?? "";
    case "Glob": case "Grep": return str("pattern") ?? "";
    case "WebFetch": return str("url") ?? "";
    // A search names its query; Codex's, which also opens pages, may name the page instead.
    case "WebSearch": return str("query") ?? str("url") ?? "";
    case "Task": case "Agent": return str("description") ?? str("prompt") ?? "";
    case "TodoWrite": return "update todos";
    case "exec_command": return str("command") ?? "";
    case "apply_patch": {
      const changes = input["changes"];
      const first = Array.isArray(changes) ? changes[0] : null;
      const path = first && typeof first === "object" ? (first as Record<string, unknown>)["path"] : null;
      return typeof path === "string" ? path : "";
    }
    default: {
      // The field that names what the call is about, where the tool has one, before whichever string
      // happens to come first: an issue's title says more than its team's key.
      for (const k of NAMING_KEYS) { const v = str(k); if (v?.trim()) return v; }
      for (const v of Object.values(input)) if (typeof v === "string" && v.trim()) return v;
      return "";
    }
  }
}

/** Realm's sub-agent tools in words, by their bare name. A call to one is named by a handle, a ULID
 *  that means nothing on a card, so these stand in for the raw tool id wherever a line needs one. */
const AGENT_TOOL_WORDS: Record<string, string> = {
  agent_run: "Running a sub-agent", agent_start: "Starting a sub-agent", agent_wait: "Waiting on its sub-agents",
  agent_status: "Checking on its sub-agents", agent_send: "Messaging a sub-agent", agent_stop: "Stopping a sub-agent",
  agent_review: "Asking for a review", agent_ask: "Asking another agent", agent_answer: "Answering another agent",
  agent_peers: "Looking up the other agents",
};
/** The words a call to one of Realm's sub-agent tools reads as, however the harness names it
 *  (`mcp__realm__realm-agent__agent_wait`, Codex's `realm.realm-agent__agent_wait`, or bare), else null. */
export function agentToolWords(name: string): string | null {
  return AGENT_TOOL_WORDS[bareToolName(name.replace(/^realm\./, ""))] ?? null;
}

export function toolIcon(name: string): IconName {
  const server = mcpServer(name);
  if (server !== null) return mcpServerMark(server);
  switch (name) {
    case "Bash": case "exec_command": return "terminal";
    case "Read": case "Write": case "Edit": case "MultiEdit": case "NotebookEdit": case "apply_patch": return "artifact";
    case "Glob": case "Grep": return "search";
    case "WebFetch": case "WebSearch": return "browser";
    case "Task": case "Agent": return "agents";
    default: return "tool";
  }
}

/** The server an MCP call went to, by the name it has in Connections, or null for a call that did not
 *  go through MCP. Realm's gateway is one server, `realm`, carrying every server of the space under
 *  that server's own name (`mcp__realm__realm-browser__browser_open`, `mcp__realm__gmail__search`);
 *  anything else is the agent's own (`mcp__linear__save_issue`, `mcp__claude_ai_Linear__save_issue`). */
export function mcpServer(name: string): string | null {
  const parts = name.split("__");
  if (parts[0] !== "mcp" || parts.length < 3) return null;
  return parts.slice(parts[1] === "realm" && parts.length > 3 ? 2 : 1, -1).join("__");
}

/** An MCP call's two halves — the server that answered and its tool — or null for a call that did not
 *  go through MCP. `mcp__linear__save_issue` is Linear's `save_issue`; Realm's own servers are
 *  "Realm", a connector Realm registered (`realm-linear`) is named as its card is, and claude.ai's
 *  connectors (`claude_ai_Linear`) lose the prefix, so the server is named the way a person would. */
export function mcpParts(name: string): { server: string; tool: string } | null {
  const raw = mcpServer(name);
  if (raw === null) return null;
  const tool = name.slice(name.lastIndexOf("__") + 2);
  if (isRealmServer(raw)) return { server: "Realm", tool };
  const connector = raw.startsWith("realm-") ? connectorById(raw.slice("realm-".length)) : undefined;
  if (connector) return { server: connector.name, tool };
  const words = raw.replace(/^claude_ai_/, "").replace(/[_-]+/g, " ").trim();
  return { server: words ? words[0]!.toUpperCase() + words.slice(1) : raw, tool };
}

/** `save_issue` as a person would say it: "Save issue". */
const spoken = (tool: string): string => {
  const words = tool.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : tool;
};

/** The plain word for what a call DOES, the same for every agent: Claude's `Edit`, Codex's
 *  `apply_patch` and an ACP agent's edit all read "Edit", and `Bash` and `exec_command` both read
 *  "Run". The raw name stays in the row's tooltip and its accessible name; what the screen carries is
 *  the act, which does not change with the harness. */
const VERBS: Record<string, string> = {
  Bash: "Run", exec_command: "Run", shell: "Run", local_shell: "Run",
  Edit: "Edit", MultiEdit: "Edit", NotebookEdit: "Edit", apply_patch: "Edit",
  Write: "Write",
  Read: "Read", read_file: "Read", view_image: "Read",
  Grep: "Search", Glob: "Find files",
  WebFetch: "Fetch", WebSearch: "Search web", web_search: "Search web", webSearch: "Search web",
  TodoWrite: "Plan", update_plan: "Plan",
  Task: "Delegate", Agent: "Delegate",
  image_generation: "Generate image",
};
/** ACP's kinds (map-acp.ts), for an agent whose call is named by a sentence rather than a tool. */
const ACP_VERBS: Record<string, string> = {
  read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", fetch: "Fetch", think: "Think",
};

export function toolVerb(name: string, toolKind?: string): string {
  const own = VERBS[name];
  if (own) return own;
  const mcp = mcpParts(name);
  if (mcp) return spoken(mcp.tool);
  if (toolKind && ACP_VERBS[toolKind]) return ACP_VERBS[toolKind]!;
  const at = name.lastIndexOf("__");
  return at < 0 ? name : name.slice(at + 2);
}

const PAST: Record<string, string> = {
  Run: "Ran", Search: "Searched", Edit: "Edited", Write: "Wrote", Read: "Read", "Find files": "Found files",
  Fetch: "Fetched", "Search web": "Searched the web", Delete: "Deleted", Move: "Moved",
};

/** What a row says once the call has finished, the way a ledger does: "Ran", "Edited". A verb with no
 *  past form here keeps the word `toolVerb` gave it. */
export const pastVerb = (verb: string): string => PAST[verb] ?? verb;

/** The glyph a call's row leads with at rest — what KIND of act it was, so thirty settled rows are
 *  found by shape rather than by a column of identical ticks. A read or an edit wears its file's own
 *  mark instead (`fileIconFor`, at the card), which says more than any generic page. */
export function toolGlyph(name: string, toolKind?: string): string {
  const server = mcpServer(name);
  if (server !== null) return mcpServerMark(server);
  switch (VERBS[name] ?? (toolKind ? ACP_VERBS[toolKind] : undefined)) {
    case "Run": return "terminal";
    case "Search": case "Find files": return "search";
    case "Fetch": case "Search web": return "browser";
    case "Plan": return "checkCircle";
    case "Delegate": return "agents";
    case "Generate image": return "image";
    case "Read": case "Edit": case "Write": case "Delete": case "Move": return "artifact";
    default: return "tool";
  }
}

/** The file a call READ, for its row's mark and object — the reading half of `editTarget`. */
export function readTarget(b: EditCall): string | null {
  if (b.name === "Read" || b.name === "read_file" || b.name === "view_image") {
    const p = b.input["file_path"] ?? b.input["path"];
    return typeof p === "string" && p !== "" ? p : null;
  }
  return b.toolKind === "read" && b.paths?.length ? b.paths[0]! : null;
}

/** An exit code the result STATES — Codex's `[exit N]` trailer, or Claude's `Exit code N` lead line —
 *  and the text without it. Null where the payload says nothing about one: a guessed code is a verdict
 *  nobody gave. */
export function statedExit(content: string): { code: number; rest: string } | null {
  const trailer = /\n?\[exit (\d+)\]\s*$/.exec(content);
  if (trailer) return { code: Number(trailer[1]), rest: content.slice(0, trailer.index) };
  const lead = /^\s*(?:Error: )?Exit code (\d+)\s*(?:\n|$)/.exec(content);
  if (lead) return { code: Number(lead[1]), rest: content.slice(lead[0].length) };
  return null;
}

/** The line a failed call is shown with under its row: the error's first line that says something.
 *  A line that only introduces what follows ("error during build:") runs on into the next one, which
 *  is where the error is. */
export function failureReason(content: string): string {
  const text = statedExit(content)?.rest ?? content;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const [first = "", next] = lines;
  return first.endsWith(":") && next ? `${first} ${next}` : first;
}

export type EditStat = { add: number; del: number };

/** Measured add/del line counts for a file-editing tool (Plan 9 W2: ThinkingState's `+74 −41`).
 *
 *  Derived from the SAME diff the card below the row draws (`fileDiffsFor`), so the two can never
 *  disagree — and so the counts mean what a diff means. Counting every line of an Edit's two
 *  fragments, which is what this did before there was a diff to ask, called a one-line change
 *  inside twenty lines of context "+20 −20".
 *
 *  Null where the payload does not support a diff at all (Read, Bash, a permission preview carrying
 *  no strings, an `apply_patch` envelope with no patch body): no counts is honest, invented counts
 *  are not. */
export function editStat(name: string, input: Record<string, unknown>): EditStat | null {
  const files = fileDiffsFor(name, input);
  if (!files) return null;
  let add = 0, del = 0;
  for (const f of files) for (const h of f.hunks) for (const l of h.lines) { if (l.kind === "add") add++; else if (l.kind === "del") del++; }
  return add === 0 && del === 0 ? null : { add, del };
}

/** ACP's kinds that name a file the call changes. */
const ACP_FILE_KINDS = new Set(["edit", "delete", "move"]);

/** A call as the row knows it — enough to say which file it edited. */
type EditCall = { name: string; input: Record<string, unknown>; toolKind?: string; paths?: readonly string[] };

/**
 * The file an editing call changed, for its row — Claude's `file_path`, Codex's first patched file,
 * an ACP edit's first location — with how many more the same call touched (one patch can carry
 * several). Null for a call that edits no file, which keeps the row it always had.
 */
export function editTarget(b: EditCall): { path: string; more: number } | null {
  const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
  switch (b.name) {
    case "Edit": case "MultiEdit": case "Write": { const p = str(b.input["file_path"]); return p ? { path: p, more: 0 } : null; }
    case "NotebookEdit": { const p = str(b.input["notebook_path"]); return p ? { path: p, more: 0 } : null; }
    case "apply_patch": {
      const changes = b.input["changes"];
      const paths = Array.isArray(changes) ? changes.map((c) => str((c as Record<string, unknown> | null)?.["path"])).filter((p): p is string => p !== null) : [];
      return paths.length ? { path: paths[0]!, more: paths.length - 1 } : null;
    }
  }
  if (b.toolKind && ACP_FILE_KINDS.has(b.toolKind) && b.paths?.length) return { path: b.paths[0]!, more: b.paths.length - 1 };
  return null;
}

/** The diff a call's RESULT carries: the patch Claude Code reports for an edit, or the unified diff
 *  that is an ACP edit's result (map-acp.ts). */
export function resultPatch(b: { toolKind?: string; result: { content: string; isError: boolean; patch?: string } | null }): string | null {
  if (!b.result || b.result.isError) return null;
  if (b.result.patch) return b.result.patch;
  return b.toolKind && ACP_FILE_KINDS.has(b.toolKind) && isUnifiedDiff(b.result.content) ? b.result.content : null;
}

/** An edit's counts, read off its result's diff. Null where it carries none — a call that has not
 *  finished, or one whose agent sent no diff. */
export function resultEditStat(b: EditCall & { result: { content: string; isError: boolean; patch?: string } | null }): EditStat | null {
  const patch = resultPatch(b);
  if (patch === null) return null;
  let add = 0, del = 0;
  for (const f of parseUnifiedDiff(patch)) { add += f.add; del += f.del; }
  return add === 0 && del === 0 ? null : { add, del };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
export const clip = (s: string, n = 90): string => { const o = oneLine(s); return o.length > n ? `${o.slice(0, n - 1)}…` : o; };
export const prettyJson = (v: unknown): string => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } };
