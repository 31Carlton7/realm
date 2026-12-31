import { z } from "zod";
import { BROWSER_READ_ONLY_TOOLS } from "./browser-agent";
import { vendorToolClass } from "./risk-vendors";

/**
 * What a tool call can do to the world, in four classes (the dynamic-Teams plan, §4). Every Realm
 * tool, every connector tool and every MCP tool a space can reach falls in exactly one, and a team's
 * Policies page reads them in these words.
 *
 * This module only CLASSES. Nothing here decides whether a call runs; the engines' own modes and
 * Realm's existing gates still do that.
 */
export const RISK_CLASSES = ["read", "internal-write", "reversible-external", "irreversible-external"] as const;
export const RiskClassSchema = z.enum(RISK_CLASSES);
export type RiskClass = z.infer<typeof RiskClassSchema>;

/** The Policies page's words for each class. */
export const RISK_CLASS_WORDS: Record<RiskClass, string> = {
  read: "Reading",
  "internal-write": "Changing files and records in this space",
  "reversible-external": "Changes elsewhere that can be undone",
  "irreversible-external": "Things that can't be taken back",
};

/** Higher is riskier. */
export const riskRank = (c: RiskClass): number => RISK_CLASSES.indexOf(c);
const riskier = (a: RiskClass, b: RiskClass): RiskClass => (riskRank(a) >= riskRank(b) ? a : b);

/* ─────────────────────────────── Realm's own tools ─────────────────────────────── */

type RealmToolClass = {
  class: RiskClass;
  /**
   * Set on a tool that only reads but still asks first in both engines, saying why. Such a tool is
   * classed `read` for the person — it changes nothing they would call a change — and is left out of
   * `REALM_READ_ONLY_TOOLS`, so neither engine runs it without a card.
   */
  asksFirst?: string;
};

const read: RealmToolClass = { class: "read" };
const internal: RealmToolClass = { class: "internal-write" };
const reversible: RealmToolClass = { class: "reversible-external" };
const irreversible: RealmToolClass = { class: "irreversible-external" };
const readAsking = (why: string): RealmToolClass => ({ class: "read", asksFirst: why });

const SHOWS_ELSEWHERE = "it shows what is outside this space";

/**
 * Every tool Realm's own providers list, by the name the gateway lists it under (`<provider>__<tool>`).
 * Exhaustive: `policies-app.test.ts` lists every provider through the real gateway and fails on a
 * name that is missing here.
 *
 * The acting tools (a page, a device, an app, a machine) are `reversible-external`: what they do lands
 * outside Realm, and a team may raise a surface past that once policies exist. A tool that types into
 * a shell, spends a secret in a request, or hands a file to a web page is `irreversible-external`,
 * because what it sends cannot be called back.
 *
 * Entries classed `read` without `asksFirst` are `REALM_READ_ONLY_TOOLS` — the names both engines run
 * with no prompt. Each is here because its handler only reads:
 *   - the `realm-browser` five — see `BROWSER_READ_ONLY_TOOLS`, including why `browser_credentials`
 *     (names and origins, no field for a password) is safe;
 *   - `workspace_state`, `sessions_list`, `session_read`, `space_list` — what is in this space and
 *     profile and what its sessions said, as the sidebar already shows it;
 *   - `project_list` — the folders a space of this profile works in, by name and path;
 *   - `settings_get` — the five settings an agent may change (theme and the like), none of them secret;
 *   - `realm_capabilities` — Realm's tools, connections, skills and panes by name and state, as the
 *     Connections and Settings pages show them; never a value;
 *   - `machine_status` — the Mac's memory, swap and load, Realm's processes by size and owner, and other
 *     apps by name and size, as Settings ▸ RAM shows them; no process's arguments or environment;
 *   - `pr_wait`, `pr_status` — pull requests as this Mac's own `gh` reads them: checks, review and
 *     whether each can merge, and for `pr_wait` the workflow runs started by hand at the head. Neither
 *     has a way to write to GitHub;
 *   - `agent_peers` — the other sessions in this space and whether each can be asked;
 *   - `agent_status` — this session's own delegated runs, without collecting them;
 *   - `schedule_list` — the space's schedules and its teammates' clocks;
 *   - `docs_search`, `docs_read` — the text of files in the space's folder;
 *   - `docs_state` — which files the space's Documents panes have open;
 *   - `team_list`, `teammate_get` — the space's teammates, what each does, what it is working on and
 *     how it is set up, as its page shows it;
 *   - `teammate_sessions` — a teammate's task sessions by title and state, and the PR or release each made;
 *   - `space_teams` — every space of the profile and who is on its team, as the sidebar shows them; a Lead's only;
 *   - `team_board` — the space's work by owner and state, as Realm reads it from GitHub with this Mac's own `gh`;
 *   - `memory_index`, `memory_read`, `memory_search` — the memory repo, which refuses a secret's shape
 *     on every write;
 *   - `goal_status` — the session's goal, turns and budget;
 *   - `board_state`, `board_read` — the space's boards, their cards and comments, and which cards the
 *     user has selected, as the board on screen shows them.
 *   - `card_picture`: a picture of a screen card, its page run off screen in the sandbox the board
 *     already runs it in, so it reads nothing a board on screen would not;
 *
 * NEVER class `read` (without `asksFirst`) a tool that changes state, sends something, moves the
 * user's screen or reveals a secret value: such a name runs with no prompt from either engine. Classed
 * otherwise on purpose: `docs_open`, `docs_mark`, `docs_reveal`, `pane_show`, `session_open`, `session_fork`, `space_switch`, `space_create` (each changes what is
 * on screen); `session_merge_back` (puts a turn in another session's chat); `team_message`, `team_board_update` (each puts a turn in a teammate's chat); `team_set_access` (changes a teammate's mode); `teammate_create`, `teammate_update`, `teammate_archive`, `teammate_set_lead`, `teammate_reorder` (add or change a teammate);
 * `teammate_run_clock` (puts a turn in a teammate's chat).
 */
export const REALM_TOOL_CLASSES: Readonly<Record<string, RealmToolClass>> = {
  // Promptless reads first, in the order `REALM_READ_ONLY_TOOLS` has always listed them.
  ...Object.fromEntries(BROWSER_READ_ONLY_TOOLS.map((t) => [`realm-browser__${t}`, read])),
  "realm-workspace__workspace_state": read,
  "realm-workspace__sessions_list": read,
  "realm-workspace__session_read": read,
  "realm-workspace__space_list": read,
  "realm-workspace__project_list": read,
  "realm-workspace__settings_get": read,
  "realm-workspace__realm_capabilities": read,
  "realm-workspace__machine_status": read,
  "realm-workspace__pr_wait": read,
  "realm-workspace__pr_status": read,
  "realm-agent__agent_peers": read,
  "realm-agent__agent_status": read,
  "realm-schedule__schedule_list": read,
  "realm-docs__docs_search": read,
  "realm-docs__docs_read": read,
  "realm-docs__docs_state": read,
  "realm-team__team_list": read,
  "realm-team__teammate_get": read,
  "realm-team__teammate_sessions": read,
  "realm-team__space_teams": read,
  "realm-team__team_board": read,
  "realm-memory__memory_index": read,
  "realm-memory__memory_read": read,
  "realm-memory__memory_search": read,
  "realm-goal__goal_status": read,
  "realm-canvas__board_state": read,
  "realm-canvas__board_read": read,
  "realm-canvas__card_picture": read,

  "realm-browser__browser_open": reversible,
  "realm-browser__browser_navigate": reversible,
  "realm-browser__browser_act": reversible,
  "realm-browser__browser_do": reversible,
  "realm-browser__browser_batch": reversible,
  "realm-browser__browser_dismiss_dialog": reversible,
  "realm-browser__browser_fill_credential": reversible,
  "realm-browser__browser_fill_code": reversible,
  "realm-browser__browser_download": internal,
  "realm-browser__browser_upload": irreversible,

  "realm-agent__browser_agent_run": internal,
  "realm-agent__agent_run": internal,
  "realm-agent__agent_start": internal,
  "realm-agent__agent_wait": internal,
  "realm-agent__agent_send": internal,
  "realm-agent__agent_stop": internal,
  "realm-agent__agent_review": internal,
  "realm-agent__agent_ask": internal,
  "realm-agent__agent_answer": internal,
  "realm-agent__agent_reply": internal,

  "realm-ui__ui_ask": internal,
  "realm-ui__ui_choose_folder": internal,

  "realm-computer__computer_list_apps": readAsking(SHOWS_ELSEWHERE),
  "realm-computer__computer_snapshot": readAsking(SHOWS_ELSEWHERE),
  "realm-computer__computer_act": reversible,
  "realm-computer__computer_do": reversible,

  "realm-terminal__terminal_list": readAsking("it names what each terminal is running"),
  "realm-terminal__terminal_read": readAsking("a terminal's output can hold what was typed into it"),
  "realm-terminal__terminal_wait": readAsking("a terminal's output can hold what was typed into it"),
  "realm-terminal__terminal_open": internal,
  "realm-terminal__terminal_close": internal,
  "realm-terminal__terminal_write": irreversible,
  "realm-terminal__signin_start": reversible,

  "realm-app__app_snapshot": readAsking("it reads Realm's own window"),
  "realm-app__app_act": internal,

  "realm-docs__docs_list": readAsking("it makes the space's Documents workspace the first time"),
  "realm-docs__docs_progress": readAsking("it makes the space's Documents workspace the first time"),
  "realm-docs__docs_open": internal,
  "realm-docs__docs_mark": internal,
  // Selects a file in a Finder window: what is on screen changes, nothing on disk does — `docs_open`'s
  // terms, so it goes ahead the way that one does rather than asking before every "here it is".
  "realm-docs__docs_reveal": internal,

  "realm-vm__vm_list": readAsking(SHOWS_ELSEWHERE),
  "realm-vm__vm_screenshot": readAsking(SHOWS_ELSEWHERE),
  "realm-vm__vm_connect": reversible,
  "realm-vm__vm_start": reversible,
  "realm-vm__vm_stop": reversible,
  "realm-vm__vm_act": reversible,

  "realm-simulator__simulator_list": readAsking(SHOWS_ELSEWHERE),
  "realm-simulator__simulator_screenshot": readAsking(SHOWS_ELSEWHERE),
  "realm-simulator__simulator_elements": readAsking(SHOWS_ELSEWHERE),
  "realm-simulator__simulator_apps": readAsking(SHOWS_ELSEWHERE),
  "realm-simulator__simulator_open": internal,
  "realm-simulator__simulator_install": reversible,
  "realm-simulator__simulator_launch": reversible,
  "realm-simulator__simulator_open_url": reversible,
  "realm-simulator__simulator_do": reversible,
  "realm-simulator__simulator_tap": reversible,
  "realm-simulator__simulator_double_tap": reversible,
  "realm-simulator__simulator_long_press": reversible,
  "realm-simulator__simulator_swipe": reversible,
  "realm-simulator__simulator_type": reversible,
  "realm-simulator__simulator_press": reversible,

  "realm-goal__update_goal": internal,

  "realm-workspace__pane_show": internal,
  "realm-workspace__session_open": internal,
  "realm-workspace__session_fork": internal,
  "realm-workspace__session_merge_back": internal,
  "realm-workspace__space_switch": internal,
  "realm-workspace__space_create": internal,
  "realm-workspace__project_link": internal,
  "realm-workspace__project_unlink": internal,
  "realm-workspace__settings_set": internal,
  "realm-workspace__theme_import": internal,

  "realm-schedule__schedule_create": internal,
  "realm-schedule__schedule_update": internal,
  "realm-schedule__schedule_pause": internal,
  "realm-schedule__schedule_resume": internal,
  "realm-schedule__schedule_run_now": internal,
  "realm-schedule__schedule_delete": internal,

  "realm-team__team_message": internal,
  "realm-team__team_board_update": internal,
  "realm-team__team_set_access": internal,
  "realm-team__teammate_create": internal,
  "realm-team__teammate_update": internal,
  "realm-team__teammate_archive": internal,
  "realm-team__teammate_set_lead": internal,
  "realm-team__teammate_reorder": internal,
  "realm-team__teammate_run_clock": internal,

  "realm-memory__memory_save": internal,
  "realm-memory__memory_remove": internal,
  "realm-memory__memory_write_file": internal,

  // Each writes the board's files in the space's folder through its one writer. `card_remove` is a
  // delete classed as `memory_remove` and `schedule_delete` are: the card's file goes to the board's
  // bin, from where the user brings it back. `board_flow` adds, changes and removes sections and arrows.
  "realm-canvas__card_add": internal,
  "realm-canvas__card_update": internal,
  "realm-canvas__card_remove": internal,
  "realm-canvas__board_flow": internal,
  "realm-canvas__comment_reply": internal,
  // Imports again from the Figma file a board's library or screen came from, with the token the person
  // connected: the token stays in the server and goes only to Figma's own API, and what changes is the
  // board's own cards and library. It cannot connect or disconnect Figma.
  "realm-canvas__figma_refresh": internal,
  // `run_list` reads this space's runs: each one's state, attempts and why it failed.
  "realm-schedule__run_list": read,
  "realm-schedule__run_cancel": internal,
  "realm-schedule__run_retry": internal,

  // `environment_list` and `worktree_status` read this space's checkouts and what removing one would lose.
  "realm-workspace__environment_list": read,
  "realm-workspace__worktree_status": read,
  "realm-workspace__worktree_create": internal,
  "realm-workspace__worktree_remove": internal,

  // `notify_user` raises a notification on the user's screen, so it is never a promptless read.
  "realm-workspace__notify_user": internal,

  // `connection_list` and `connection_tools` read this space's connections by name, state and key names;
  // never a key's value, address or command line.
  "realm-workspace__connection_list": read,
  "realm-workspace__connection_tools": read,
  "realm-workspace__connection_test": readAsking("it starts a connection's command or calls its address with its stored keys"),
  "realm-workspace__connection_set_enabled": internal,
  "realm-workspace__connection_add": internal,
};

/* ─────────────────────────────── names and verbs ─────────────────────────────── */

/** A tool name as words: split on `_`, `-`, `.`, `/` and camelCase, lower-cased. */
export function toolWords(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());
}

/**
 * The verb floor (§4.2): a tool whose name says it sends, pays or destroys is never classed below
 * `reversible-external` by a server's annotations or the vendor table. `message`, `email`, `order` and
 * `release` count only as the first word, where they are verbs — `message_user` and `email_contact`
 * send, `get_message` and `get_release` read.
 */
const FLOOR_ANYWHERE = new Set([
  "send", "reply", "forward", "post", "publish", "tweet", "dm", "invite", "share", "pay", "charge", "refund",
  "transfer", "purchase", "buy", "delete", "remove", "destroy", "trash", "merge", "deploy", "submit",
]);
const FLOOR_FIRST = new Set(["message", "email", "order", "release"]);

/** The word that puts this tool under the floor, or null. */
export function floorWord(tool: string): string | null {
  const words = toolWords(tool);
  if (words.length > 0 && FLOOR_FIRST.has(words[0]!)) return words[0]!;
  return words.find((w) => FLOOR_ANYWHERE.has(w)) ?? null;
}

const VERBS = new Set([
  ...FLOOR_ANYWHERE, ...FLOOR_FIRST,
  "get", "list", "read", "search", "fetch", "find", "query", "view", "show", "open", "close", "create", "add", "save",
  "update", "edit", "set", "write", "upload", "download", "install", "launch", "start", "stop", "run", "wait", "ask",
  "answer", "act", "do", "tap", "swipe", "type", "press", "navigate", "connect", "snapshot", "screenshot", "label",
  "unlabel", "mark", "apply", "move", "copy", "archive", "restore", "resolve", "respond", "suggest", "extract",
  "generate", "export", "import", "duplicate", "convert", "spawn", "schedule", "review", "mention", "handoff", "fill",
  "dismiss", "batch", "use", "push", "fork", "retire", "prepare", "check", "request", "switch", "unshare", "whoami",
]);

/** The verb a tool's name leads with — the first word that is a verb, else its first word. */
export function verbOf(tool: string): string {
  const words = toolWords(tool);
  return words.find((w) => VERBS.has(w)) ?? words[0] ?? tool;
}

/* ─────────────────────────────── MCP annotations ─────────────────────────────── */

/** The four hints of the MCP spec's `ToolAnnotations`, as a server lists them. */
export type ToolHints = { readOnlyHint?: unknown; destructiveHint?: unknown; openWorldHint?: unknown; idempotentHint?: unknown };

const hasHints = (a: ToolHints | null | undefined): a is ToolHints =>
  !!a && ["readOnlyHint", "destructiveHint", "openWorldHint"].some((k) => typeof (a as Record<string, unknown>)[k] === "boolean");

/**
 * A server's hints mapped as the spec defines them, including its defaults: `readOnlyHint` false,
 * `destructiveHint` true, `openWorldHint` true. `ignoreReadOnly` is the verb floor's reading: a tool
 * called `send_…` that says it only reads is not believed, and its other hints decide.
 */
export function annotationClass(a: ToolHints, ignoreReadOnly = false): RiskClass {
  if (a.readOnlyHint === true && !ignoreReadOnly) return "read";
  if (a.openWorldHint === false && !ignoreReadOnly) return "internal-write";
  if (a.destructiveHint === false) return "reversible-external";
  return "irreversible-external";
}

/* ─────────────────────────────── the classifier ─────────────────────────────── */

/** Who decided a tool's class: the person, Realm's own table, Realm's table for a vendor, the
 *  tool's server (its annotations), or nobody. */
export const RISK_SOURCES = ["you", "realm", "vendor", "server", "unclassified"] as const;
export const RiskSourceSchema = z.enum(RISK_SOURCES);
export type RiskSource = z.infer<typeof RiskSourceSchema>;

/** A person's word on one tool (`tool_classes`). `sealed` is whether main's stamp on it checked out;
 *  nothing can stamp one yet, so a lowering is never confirmed. */
export type ToolClassOverride = { class: RiskClass; verb: string | null; sealed: boolean };

export type ToolToClass = {
  /** `realm:<provider>` for Realm's own tools, `mcp:<server row id>` for a server row. */
  connector: string;
  tool: string;
  /** A server row's URL host, which picks the vendor table. */
  host?: string | null;
  annotations?: ToolHints | null;
};

export type ToolClass = {
  class: RiskClass;
  source: RiskSource;
  verb: string;
  /** The word that held the class up past what the source said, when the floor did. */
  floor: string | null;
  /** A person's lowering that was set aside because nothing confirmed it. */
  overrideIgnored: boolean;
  /** Realm's own read that still asks first, and why (`REALM_TOOL_CLASSES`). */
  asksFirst: string | null;
};

/**
 * One tool's class (§4.2). The first source that answers wins — Realm's own table, the vendor table,
 * the server's annotations — and a tool with none of them is `irreversible-external`, unclassified.
 * The verb floor applies to the vendor table and to annotations; Realm's own table is curated with
 * its tools and stands as written. A person's override may raise the class freely; it lowers it only
 * when sealed, and otherwise is set aside and said so.
 */
export function classifyTool(t: ToolToClass, override: ToolClassOverride | null = null): ToolClass {
  const derived = derivedClass(t);
  if (!override) return derived;
  const verb = override.verb ?? derived.verb;
  if (riskRank(override.class) >= riskRank(derived.class) || override.sealed)
    return { ...derived, class: override.class, source: "you", verb, floor: null };
  return { ...derived, overrideIgnored: true };
}

function derivedClass(t: ToolToClass): ToolClass {
  const verb = verbOf(t.tool);
  const base = { verb, floor: null, overrideIgnored: false, asksFirst: null };
  if (t.connector.startsWith("realm:")) {
    const own = REALM_TOOL_CLASSES[`${t.connector.slice(6)}__${t.tool}`];
    if (own) return { ...base, class: own.class, source: "realm", asksFirst: own.asksFirst ?? null };
    return { ...base, class: "irreversible-external", source: "unclassified" };
  }
  const word = floorWord(t.tool);
  const vendor = t.host ? vendorToolClass(t.host, t.tool) : null;
  if (vendor) {
    const held = word && riskRank(vendor) < riskRank("reversible-external");
    return { ...base, class: held ? "reversible-external" : vendor, source: "vendor", floor: held ? word : null };
  }
  if (hasHints(t.annotations)) {
    const said = annotationClass(t.annotations);
    if (!word || riskRank(said) >= riskRank("reversible-external")) return { ...base, class: said, source: "server" };
    return { ...base, class: riskier(annotationClass(t.annotations, true), "reversible-external"), source: "server", floor: word };
  }
  return { ...base, class: "irreversible-external", source: "unclassified" };
}
