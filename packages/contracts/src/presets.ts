import { canonicalModelKey, claudeModelName } from "./models";

export const SPACE_COLORS = ["#7c6cff", "#3ddc97", "#ffb454", "#ff6b8b", "#4cc9f0", "#f4a261", "#a3e635", "#c084fc", "#38bdf8", "#fb7185"] as const;
/**
 * Every glyph a space's icon picker offers under its "Default" section. Curated one-clean-variant-
 * per-concept from the much larger Hugeicons Stroke Standard pack that `@realm/ui`'s `Icon` component
 * draws from (`packages/ui/src/Icon.tsx`) — this list and that map's keys must
 * stay in lockstep, since a name here with no matching entry there silently falls back to the folder
 * glyph. The first ten are the original set (unchanged order, so existing spaces keep their glyph).
 */
export const SPACE_ICONS = [
  "briefcase", "cap", "home", "folder", "terminal", "browser", "session", "artifact", "context", "layout",
  "rocket", "star", "book", "camera", "musicNote", "shield", "flag", "coffee", "target", "compass",
  "crown", "calendar", "clock", "gameController", "paintBrush", "magicWand", "tree", "building", "zap", "diamond",
  "fire", "leaf", "mountain", "flower", "rainbow", "umbrella", "cloud", "anchor", "puzzle", "gift",
  "trophy", "lightbulb", "key", "lock", "bell", "mic", "headphones", "video", "dice", "store",
  "house", "plane", "train", "bike", "globe2", "paintBucket", "pen", "ruler", "penTool", "startUp",
  "bookmark", "bookOpen2", "heart", "heartbreak", "cameraAi", "fireworks", "diceFaces", "gameboy", "pentagon", "microscope",
] as const;
export const pickSpaceColor = (i: number): string => SPACE_COLORS[i % SPACE_COLORS.length]!;

/**
 * `Space.icon` (and `Profile.icon`) stay a plain string on the wire — no schema change, fully
 * backward compatible with every row written before this parsed convention existed. A bare name (no
 * `:`) is every icon ever stored before user-generated icons existed, so it parses as the default
 * `hugeicon` kind rather than needing a one-time data migration.
 *
 * - `hugeicon:<name>` (or a bare name) — one of `SPACE_ICONS`, rendered by `@realm/ui`'s `Icon`.
 * - `emoji:<char>` — a raw unicode emoji, rendered as text (native OS rendering, no asset).
 * - `asset:<id>` — a user-generated or uploaded `IconAsset` row, looked up by id.
 */
export type SpaceIconRef = { kind: "hugeicon"; name: string } | { kind: "emoji"; char: string } | { kind: "asset"; id: string };
export function parseSpaceIcon(icon: string): SpaceIconRef {
  const i = icon.indexOf(":");
  if (i < 0) return { kind: "hugeicon", name: icon };
  const kind = icon.slice(0, i);
  const rest = icon.slice(i + 1);
  if (kind === "emoji" && rest.length > 0) return { kind: "emoji", char: rest };
  if (kind === "asset" && rest.length > 0) return { kind: "asset", id: rest };
  // Anything else (including a malformed `emoji:`/`asset:` with nothing after the colon, or an
  // explicit `hugeicon:name`) degrades to a hugeicon lookup — `Icon` already falls back to the
  // folder glyph for a name it doesn't recognize, so this can never render nothing.
  return { kind: "hugeicon", name: kind === "hugeicon" ? rest : icon };
}

/** One pickable model: the id the wire transmits and the name the row shows. The two flags are only
 *  ever set from a live catalog that states them (Codex's `model/list`); a curated list says nothing,
 *  and absent is "not stated", never "no". */
export type AgentModel = {
  id: string;
  label: string;
  /** Whether the catalog offers fast mode on this model — Codex lists its `priority` tier per model —
   *  and what the catalog says it costs and buys ("1.5x speed, increased usage"). */
  fastMode?: boolean;
  fastDescription?: string;
  /** The model an un-pinned session runs, where the catalog marks one. */
  isDefault?: boolean;
  /** The reasoning efforts the catalog says this model takes, in its own order, and the one it runs
   *  when none is asked for — Codex's `supportedReasoningEfforts` and `defaultReasoningEffort`. */
  efforts?: string[];
  defaultEffort?: string;
};

/**
 * STATIC fallback model lists — what the picker shows for a kind when no probe has answered yet
 * (`agents.probe` results carry `models`, the live catalog, which wins whenever present).
 *
 * The asymmetry is deliberate, not an accident of neglect:
 *
 *  - **claude** is the fallback for a probe that could not read the CLI's own list. The probe asks
 *    the CLI sessions run for `supportedModels()` (`ClaudeAdapter.probe`), so an updated `claude`
 *    brings its new models to the picker by itself; this list only shows before that answers, or
 *    when it cannot. Keep it to models Realm's bundled copy knows.
 *
 *    "On faith" is the trap: a model id here is only usable if the `claude` binary the Agent SDK
 *    bundles is new enough to know it. Too old and the API rejects the turn with
 *    `400 ... Claude Code <version> does not support this model; version <newer> or newer is
 *    required` — a runtime failure, invisible to typecheck and to any test that does not spend a
 *    real turn. `claude-fable-5-1` shipped needing 2.1.251 while the pinned SDK still bundled
 *    2.1.233, so picking it silently fell back to another model. Adding a row here means bumping the
 *    `@anthropic-ai/claude-agent-sdk` floor in BOTH apps/server and packages/adapters to a version
 *    whose binary knows the id, and the server's copy is the one a packaged app actually spawns.
 *  - **codex** and **acp:cursor** are empty ON PURPOSE: their real catalogs are enumerated live by the
 *    probe (Codex over app-server `model/list`, Cursor from ACP `session/new`'s `availableModels`), so
 *    a hardcoded list here would only ever be a stale copy that shadows the truth. Empty means the
 *    picker falls back to the single DEFAULT_MODEL_LABEL row until a probe has answered.
 *  - **acp:gemini** is empty for the same reason: the probe reads its catalog off `session/new`.
 */
export const AGENT_MODELS = {
  claude: [{ id: "claude-fable-5-2", label: "Claude Fable 5.2" }, { id: "claude-fable-5-1", label: "Claude Fable 5.1" }, { id: "claude-fable-5", label: "Claude Fable 5" }, { id: "claude-opus-5-6", label: "Claude Opus 5.6" }, { id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-opus-5", label: "Claude Opus 5" }, { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6" }, { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }, { id: "claude-sonnet-5", label: "Claude Sonnet 5" }, { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }, { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" }],
  codex: [], "acp:gemini": [], "acp:cursor": [],
  // Plan 18's ACP agents: empty for the same reason as Cursor's — where a catalog exists it is
  // enumerated live by the probe (through `configOptions` now, see acpSessionConfig), so a hardcoded
  // list would only ever be a stale copy that shadows the truth. opencode alone reported 50 models
  // on 2026-09-01, and fx 165 on 2026-09-09. Which of them Realm actually ASKS is the `modelCatalog`
  // flag on each adapter spec in app.ts; the ones it does not ask show the Default row alone, which
  // is what an un-enumerable harness honestly has to offer.
  "acp:opencode": [], "acp:copilot": [], "acp:goose": [], "acp:qwen": [], "acp:grok": [], "acp:fx": [],
  // DeepSeek's ACP server is configured with ONE provider+model pair at boot and exposes no model
  // list on the wire (its README's protocol table has no config option and no `models`), so a probe
  // has nothing to enumerate. Curated for the same reason `claude` is — with the two the harness's
  // own docs name — and kept to the pair a `dsh` install can actually route to.
  "acp:deepseek": [{ id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" }, { id: "deepseek-v4-flash", label: "DeepSeek V4 Flash" }],
  // Empty, and not because a probe will fill it: OpenHands takes its model from its OWN stored
  // settings (`~/.openhands/agent_settings.json`, written by `/settings`), and its ACP server
  // advertises neither a `models` field nor a config option to change one. There is nothing on the
  // wire to enumerate and nothing Realm could transmit if there were.
  "acp:openhands": [],
  // Empty and PROBE-FILLED, like the ACP kinds above rather than like OpenHands: Hermes' own ACP
  // page documents a live model menu over the wire ("The list comes from Hermes itself over ACP"),
  // with `provider:model` ids, and says model-discovery probes deliberately leave no empty session
  // rows behind — which is Realm's throwaway probe session described from the other side.
  "acp:hermes": [],
  // Probe-filled like Gemini's: agy answers `session/new` with a `model` config option, and which
  // models are in it depends on how the account signed in.
  "acp:antigravity": [],
  fake: [{ id: "fake", label: "Fake" }],
} as const satisfies Record<import("./entities").AgentKind, readonly AgentModel[]>;
/** Every reasoning level a harness names, lowest first: where one level sits against another (a
 *  teammate's effort going down, say). What a model offers comes from its CLI, never from this. Codex
 *  lists `ultra` above `max` ("Maximum reasoning with automatic task delegation"). */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
/** The levels Claude Code takes: the SDK's `EffortLevel` and the `supportedEffortLevels` it reports
 *  (CLI 2.1.333). Its "ultra" is `ultracode`, a session setting beside the level, not a level. */
export const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
/**
 * Agent kinds a user can pick — the palette's one-shot entries and the prompter's agent chip.
 *
 * `fake` is the scripted dev adapter, withheld. Callers that must show a session's *current* kind
 * prepend it when it is missing here rather than hiding the agent the session actually runs.
 */
export const SELECTABLE_AGENT_KINDS = [
  "claude", "codex", "acp:cursor", "acp:antigravity", "acp:gemini",
  "acp:opencode", "acp:copilot", "acp:goose", "acp:qwen", "acp:grok", "acp:fx", "acp:deepseek",
  "acp:openhands", "acp:hermes",
] as const satisfies ReadonlyArray<import("./entities").AgentKind>;
/** Frontier default model label per kind — what the prompter's model chip shows while `session.model`
 *  is null (the adapter's own default). Display-only: never transmitted as a model id. */
export const DEFAULT_MODEL_LABEL = {
  claude: "Fable 5.1", codex: "GPT-5.6", "acp:cursor": "Composer", "acp:gemini": "Gemini",
  // "Default" rather than a model name, because for these we do not know one before the handshake:
  // Cursor's default IS "Composer", but opencode's is whatever the user configured (measured:
  // `opencode/big-pickle` on this machine, which is a local config value, not a constant). Naming a
  // guess here would put a model the session is not on into the prompter's chip.
  "acp:opencode": "Default", "acp:copilot": "Default", "acp:goose": "Default",
  "acp:qwen": "Default", "acp:grok": "Default", "acp:fx": "Default",
  // Named, not "Default": unlike the ACP agents above, a dsh ACP server is BOOTED with its model, so
  // an un-pinned session runs whatever `--model` the spec passed — which Realm sets to V4 Pro.
  "acp:deepseek": "DeepSeek V4 Pro",
  // "Default" for the strongest form of the reason above: the model is not merely unknown before the
  // handshake, it is never on the wire at all — it lives in OpenHands' own settings file.
  "acp:openhands": "Default",
  // "Default" for the ordinary reason: the model is whichever provider the user authenticated with
  // `hermes model`, which is a local config value and not a constant Realm could name.
  "acp:hermes": "Default",
  "acp:antigravity": "Default",
  fake: "Fake",
} as const satisfies Record<import("./entities").AgentKind, string>;
/**
 * Agent kinds whose permission model Realm can actually control.
 *
 * ACP mode ids are agent-defined (Cursor uses `agent`/`plan`/`ask` — re-verified live 2026-09-01 against
 * cursor-agent 2026.07.25), so Realm's own Claude-derived ids are never transmitted: `AcpAdapter.start()`
 * does not read `permissionMode` as a permission at all, and `session/set_mode` with a foreign id is
 * rejected. Offering the picker there would be a lie about what the agent is allowed to do.
 *
 * Plan 14 W3 took the mode-axis half of the old follow-up: the PLAN mapping now exists per session
 * (`acpPlanMode` over the captured `availableModes`). The PERMISSION axis stays false — Cursor's
 * `agent`/`plan`/`ask` are what-the-agent-is-doing modes, none of them a "how freely may it act" level,
 * so there is still nothing honest to map Ask/Accept edits/Full access onto.
 *
 * One case reaches past the table without being offered: Full access (`AGENT_SUPPORTS_FULL_ACCESS`),
 * which `AcpAdapter` honours on Realm's side by allowing each permission request as it arrives rather
 * than through an agent mode. Scheduled tasks, team roles and a Full-access lead's sub-agents use it;
 * it is not a session picker option, so nothing here changes for it.
 */
export const AGENT_SUPPORTS_PERMISSION_MODES = {
  claude: true, codex: true, "acp:cursor": false, "acp:gemini": false,
  // Every ACP agent, for the reason above: mode ids are agent-defined, so there is nothing honest to
  // map Ask / Accept edits / Full access onto. One adapter, one answer.
  "acp:opencode": false, "acp:copilot": false, "acp:goose": false,
  "acp:qwen": false, "acp:grok": false, "acp:fx": false,
  // DeepSeek is a harder `false` than the rest: its ACP server resolves permission requests BY ITS
  // OWN POLICY (the README's `session/request_permission` line offers one-shot allow/reject that
  // "clients may answer automatically"), so there is no mode to set even in principle.
  "acp:deepseek": false,
  "acp:openhands": false, "acp:hermes": false,
  "acp:antigravity": false,
  fake: true,
} as const satisfies Record<import("./entities").AgentKind, boolean>;

/**
 * Agent kinds where Realm can enforce Full access (`bypassPermissions`), either natively
 * (`AGENT_SUPPORTS_PERMISSION_MODES`) or on Realm's side in the adapter (`AcpAdapter` auto-allows
 * every `session/request_permission` when `permissionMode === "bypassPermissions"`).
 *
 * Kept apart from `AGENT_SUPPORTS_PERMISSION_MODES`, which governs the session mode chip and the
 * intermediate rungs (`acceptEdits`, `plan`, `ask`): ACP harnesses still have no general permission
 * mode to set, only Realm-side Full access when a Full-access lead, teammate or schedule runs them.
 */
export const AGENT_SUPPORTS_FULL_ACCESS = {
  claude: true, codex: true, "acp:cursor": true, "acp:gemini": true,
  "acp:opencode": true, "acp:copilot": true, "acp:goose": true,
  "acp:qwen": true, "acp:grok": true, "acp:fx": true,
  "acp:deepseek": true, "acp:openhands": true, "acp:hermes": true,
  "acp:antigravity": true,
  fake: true,
} as const satisfies Record<import("./entities").AgentKind, boolean>;

/**
 * Whether an agent can be told to forget the turns a checkpoint restore undid (Plan 7 W4).
 *
 * **Claude is `true` as of `@anthropic-ai/claude-agent-sdk` 0.3.258, and it is the only one.** The SDK
 * documents a truncating resume, which is the verb this table spent its whole life reporting the
 * absence of: `resume` names the session, `resumeSessionAt` takes ANY chain-entry UUID and loads the
 * conversation only up to and including it, and `resumeDropsTurn` declares the prompt UUID of the turn
 * the truncation means to discard so the CLI can refuse a fork that would quietly drop anything else.
 * So a Claude restore can put the FILES back and hand the model a conversation that ends where the
 * files do.
 *
 * Three facts about that pair are exactly the kind that rot, so they are written down here rather than
 * left to be rediscovered against a CLI that has moved on:
 *
 *  - **Print/headless lane only.** The pair is consumed by the print-mode CLI, the Agent SDK and
 *    ProcessTransport, and by nothing else — an interactive `claude --resume` boot accepts both options
 *    and silently ignores them, loading the whole chain with no truncation, no guard and no error.
 *    Realm drives the Agent SDK (`ClaudeAdapter`), so Realm is on the supported lane. A future Realm
 *    that shelled out to an interactive `claude` would be back to `false`, and would have to say so
 *    here rather than inherit this `true`.
 *  - **The fork point is the KEPT turn's LAST chain entry, whatever it is** — not simply its last
 *    assistant message. An end-turn tool session ends on a tool_result carrier (and a
 *    `structured_output` attachment after it), an interrupted turn ends on a completed tool_result, and
 *    a transcript-only append persists as a bare user entry; forking before any of those leaves the
 *    kept turn's own payload in the discarded range and the validator deliberately refuses. That is why
 *    `ClaudeAdapter` records the last top-level chain entry of each turn rather than the last assistant
 *    uuid.
 *  - **The refusal is deterministic and must never be retried.** When the discarded range holds
 *    anything the declared turn does not own — a queued user message the session absorbed mid-turn, a
 *    task notification, a second turn — the CLI answers with an `error_during_execution` result whose
 *    message begins `Resume rejected by --resume-drops-turn:`, and it will answer the same way forever
 *    for the same request. Realm maps it to a recovery path in `SessionService` (forget the fork target,
 *    resume plainly, keep the evidence, and drop that checkpoint's cursor so it can never be armed
 *    again); it never re-sends it.
 *
 * Every other kind stays `false`, each for the reason measured against it and not a shared one:
 *
 *  - **Codex** — `thread/resume { threadId }`. The app-server protocol has `turn/start`, `turn/steer`
 *    and `turn/interrupt`; there is no call that removes a completed turn from a thread.
 *  - **ACP (every `acp:*` kind)** — `session/load` replays the whole session as `session/update`
 *    notifications. The protocol has no truncation verb, and `loadSession` is itself optional.
 *
 * For those, a restore still puts the FILES back and leaves the agent remembering writing them — and
 * Realm still refuses to truncate its own transcript there, because hiding the turns Realm stored
 * would be a lie about the provider's context: the model would be told about that work again on the
 * next turn. The two truncations happen together or not at all (`CheckpointService.restore`).
 *
 * A `true` here is a claim about the ADAPTER, never about a particular checkpoint. A row also needs
 * both of its cursors (`Checkpoint.sessionSeq`, `Checkpoint.providerCursor`) before anything is
 * rewound, which is why `RestorePreview.rewindsConversation` is computed per checkpoint and per session
 * rather than read straight off this table.
 */
export const AGENT_CONVERSATION_REWIND = {
  claude: true, codex: false, "acp:cursor": false, "acp:gemini": false,
  "acp:opencode": false, "acp:copilot": false, "acp:goose": false,
  "acp:qwen": false, "acp:grok": false, "acp:fx": false,
  // dsh-acp supports no session load, resume, list, delete or fork at all — its own "Known
  // Limitations" heading says so — so it is further from a rewind than the rest, not closer.
  "acp:deepseek": false,
  // `loadSession: true` in its `initialize` (measured) means a session can be RE-OPENED, which is a
  // different thing from truncating one — ACP still has no verb for that, so the answer is the same
  // false as every other kind's.
  "acp:openhands": false,
  // Hermes persists, lists, loads, resumes and FORKS its ACP sessions (its own docs) — more session
  // machinery than any other kind here, and still not a rewind: ACP has no verb for truncating a
  // conversation, so the answer is the same false.
  "acp:hermes": false,
  "acp:antigravity": false,
  fake: false,
} as const satisfies Record<import("./entities").AgentKind, boolean>;

/**
 * Whether an agent can be asked to CONTINUE the conversation Realm already has a transcript of.
 *
 * Realm has always written `provider_session_id` from each adapter's `init` and passed it back as
 * `resume` on the next send. What it has never said is whether that worked — and a resume that
 * silently starts a fresh thread under an old transcript is the one lie this table exists to stop.
 *
 * Three modes, because there are three genuinely different situations:
 *
 *   - `native` — the adapter always makes a resume call. Claude's `Options.resume`, Codex's
 *     `thread/resume`. Whether the provider HONOURS it is a per-request fact, reported on `init`.
 *   - `advertised` — resume exists only if the binary said so. ACP: `AcpAdapter` calls `session/load`
 *     only when `initialize` answered `loadSession: true`, which is a per-binary, per-run fact this
 *     table has no business restating. Two builds of the same agent can differ.
 *   - `none` — measured absent.
 *
 * **`minVersion` is null for every kind, and that is a finding rather than a placeholder.** Realm has
 * measured no version boundary for any agent. Herdr's equivalent table can gate on versions because
 * it ships its own integrations and knows when each gained the verb; Realm's three sources of truth
 * are its own adapter code, what the binary advertises at runtime, and what actually happened on the
 * last attempt — and design.md forbids claiming a capability whose owner has not stated it. A number
 * invented here would be exactly that claim.
 */
export const AGENT_SESSION_RESUME = {
  /** `Options.resume` in the SDK's options object. Note what "continued" can honestly mean here: the
   *  SDK FORKS to a new session id on resume, so the only claim Realm can make is that the request
   *  was accepted — see `resumeOutcome` in the init event. */
  claude: { mode: "native", minVersion: null, note: "Options.resume" },
  /** `thread/resume {threadId}`. Rejected when the thread is no longer in `~/.codex`, which the
   *  adapter now falls back from rather than treating as a dead session. */
  codex: { mode: "native", minVersion: null, note: "thread/resume" },
  "acp:cursor": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:gemini": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:opencode": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:copilot": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:goose": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:qwen": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:grok": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:fx": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:openhands": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  "acp:hermes": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  /** Measured absent: dsh-acp's own "Known Limitations" heading says it supports no session load,
   *  resume, list, delete or fork at all — the same source `AGENT_CONVERSATION_REWIND` cites. */
  "acp:deepseek": { mode: "none", minVersion: null, note: "no session verbs at all" },
  "acp:antigravity": { mode: "advertised", minVersion: null, note: "session/load when initialize says loadSession" },
  /** The scripted fake holds no conversation to continue. */
  fake: { mode: "none", minVersion: null, note: "scripted; nothing to continue" },
} as const satisfies Record<import("./entities").AgentKind, { mode: "native" | "advertised" | "none"; minVersion: string | null; note: string }>;

/**
 * How much the agent may do without asking. Ordered least → most permissive.
 *
 * `plan` is deliberately NOT here. It used to sit in this list, which conflated two different axes:
 * "how freely may the agent act" and "is the agent building or thinking". Plan is now its own chip
 * (see `AGENT_SUPPORTS_PLAN_MODE`), and the two are chosen independently.
 *
 * `default` is labelled "Ask each time" rather than "Ask", which is what it used to say. Ask is now a
 * MODE on the other chip — read-only Q&A — and two controls in one row both offering something called
 * Ask, meaning two unrelated things, is a question the user cannot answer. The longer label is also
 * the more accurate one: this rung is about being asked per action, not about a way of working.
 */
export const PERMISSION_MODES = [{ id: "default", label: "Ask each time" }, { id: "acceptEdits", label: "Accept edits" }, { id: "bypassPermissions", label: "Full access" }] as const;

/**
 * Settings key for the permission mode NEW sessions start in (Plan 12 W6) — consumed server-side by
 * `sessions.create` whenever the caller does not name a mode (which is every instant-create path:
 * "+", ⌘N, the palette's one-shots). Stored as a `PERMISSION_MODES` id; anything else — including
 * `"plan"`, which is a mode axis and not a permission — resolves to `"default"`, as does any agent
 * whose permission model Realm cannot actually set (`AGENT_SUPPORTS_PERMISSION_MODES`): storing
 * `bypassPermissions` must never quietly widen an agent the table says Realm has no lever on.
 */
export const DEFAULT_PERMISSION_MODE_KEY = "sessions.defaultPermissionMode";

/**
 * The wire value for Plan. It is still transmitted through the `permissionMode` field because that is
 * the channel both supporting adapters read it on — Claude Code has a first-class `"plan"` permission
 * mode, and `codexPolicyFor` maps this exact string onto `approvalPolicy: "untrusted"` +
 * `sandbox: "read-only"`. Splitting the two axes is a UI split; the transport is unchanged.
 *
 * The consequence the prompter has to handle: a session in Plan is not storing the permission the user
 * chose, so leaving Plan has to put it back rather than resetting to `default`.
 */
export const PLAN_PERMISSION_MODE = "plan";

/**
 * The wire value for Ask: a read-only Q&A mode — the agent may read and search the repo, and may not
 * edit a file or run a command.
 *
 * It rides the `permissionMode` field for the same reason Plan does, and like Plan it is a MODE and
 * not a permission rung: a session in Ask is not storing the permission the user chose, so leaving
 * Ask has to put it back.
 *
 * Unlike Plan, no backend has a mode of this name, so every adapter enforces it in its own terms and
 * the string itself is never transmitted anywhere:
 *
 *  - **Claude** — the SDK's `PermissionMode` union has no "ask", so `ClaudeAdapter` sends `default`
 *    and refuses everything outside `claudeAskTools` in `canUseTool` before the call runs.
 *  - **Codex** — `codexPolicyFor` maps it onto `approvalPolicy: "never"` + `sandbox: "read-only"`:
 *    read-only, with no approval to escalate through. Strictly tighter than Plan, whose `untrusted`
 *    policy can be answered "yes" and let a write out of the sandbox.
 *  - **ACP** — the agent's OWN `ask` mode when it advertises one (`acpAskMode`), and no chip at all
 *    when it does not.
 */
export const ASK_PERMISSION_MODE = "ask";

/** What an agent's harness sends down the permission channel that is the person's to answer in every
 *  mode, Full access included: a question, and a plan to approve. */
export const ASKS_IN_FULL_ACCESS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

/**
 * Whether Full access answers a tool permission request from the agent's own harness by itself, with
 * no card. One rule, read by every adapter and by the session service.
 *
 * In `bypassPermissions` Claude Code still brings one thing to `canUseTool`: a Bash command its parser
 * cannot vouch for ("Dangerous rm operation not ruled out — the shell may read this command
 * differently than it was parsed"). A JavaScript snippet passed inline is enough, because `$$(` reads
 * as shell syntax, and the card stops a session whose person chose not to be asked. The check is
 * there to catch a delete, so a command that names `rm` anywhere still goes to the person. Bash only:
 * what a harness asks about any other tool in this mode is not Realm's to wave through, and a
 * question or a plan (`ASKS_IN_FULL_ACCESS`) never is.
 *
 * Only a call made of the fields a Bash call ordinarily carries. One that asks to leave the CLI's own
 * sandbox, or brings a field this list does not know, is a different question and stays the person's.
 *
 * A guard against an accident, not a boundary: Full access already runs any command the CLI can
 * parse, and any script, and `rm` can be spelled so this does not see it.
 */
export function fullAccessAllows(mode: string | null | undefined, request: { toolName: string; input: Record<string, unknown>; ask?: unknown }): boolean {
  if (mode !== "bypassPermissions" || request.ask) return false;
  const { toolName, input } = request;
  if (toolName !== "Bash" || typeof input.command !== "string" || /\brm\b/.test(input.command)) return false;
  return Object.entries(input).every(([field, value]) => FULL_ACCESS_BASH_FIELDS.has(field) || (field === "dangerouslyDisableSandbox" && value === false));
}
const FULL_ACCESS_BASH_FIELDS: ReadonlySet<string> = new Set(["command", "description", "timeout", "run_in_background"]);

/** How much of a command the log keeps: enough to know it, short of a secret further along it. */
const LOGGED_COMMAND_CHARS = 200;

/** The daemon log's line for a command `fullAccessAllows` let run. `why` is the harness's own reason for asking. */
export function fullAccessLogLine(input: Record<string, unknown>, why: string): string {
  return `Full access ran a command without asking (${why}): ${String(input.command).slice(0, LOGGED_COMMAND_CHARS)}`;
}

/**
 * Build/Plan/Ask/Goal, the prompter's modes, one at a time. Build is the absence of the others, not a
 * value Realm transmits. Plan and Ask travel on `permissionMode`; Goal runs on Build's permission and
 * is held by the session's goal (`holdsGoalMode`), so it has no wire value of its own.
 */
export const SESSION_MODES = [{ id: "build", label: "Build" }, { id: "plan", label: "Plan" }, { id: "ask", label: "Ask" }, { id: "goal", label: "Goal" }] as const;
export type SessionMode = (typeof SESSION_MODES)[number]["id"];
/** The modes a stored `permissionMode` can name. */
export type PermissionAxisMode = Exclude<SessionMode, "goal">;

/** The wire value a mode travels on, or null for Build and Goal, which run on a permission instead. */
export const modeWireValue = (mode: SessionMode): string | null =>
  mode === "plan" ? PLAN_PERMISSION_MODE : mode === "ask" ? ASK_PERMISSION_MODE : null;

/** The mode a session's stored `permissionMode` puts it in. Anything else is a permission, so Build. */
export const sessionModeOf = (permissionMode: string): PermissionAxisMode =>
  permissionMode === PLAN_PERMISSION_MODE ? "plan" : permissionMode === ASK_PERMISSION_MODE ? "ask" : "build";

/** Modes in which the agent must not change anything — no edits, no commands, no page mutations.
 *  The one predicate every read-only gate asks, so widening the axis can never leave one behind. */
export const isReadOnlyMode = (permissionMode: string): boolean =>
  permissionMode === PLAN_PERMISSION_MODE || permissionMode === ASK_PERMISSION_MODE;

/**
 * Agent kinds that can actually be put into Plan.
 *
 * Kept apart from `AGENT_SUPPORTS_PERMISSION_MODES` because they answer different questions, even
 * though every kind currently gives them the same answer: one asks whether Realm can set how freely
 * the agent acts, the other whether the agent has a plan-only mode at all. An ACP agent that
 * advertised a `plan` id through `modes.availableModes` could support the second without the first.
 *
 * - `claude` — Claude Code's own `permissionMode: "plan"`.
 * - `codex` — `codexPolicyFor("plan")` starts the thread read-only under an untrusted approval policy.
 * - `acp:cursor` / `acp:gemini` — false HERE because the honest answer is per-session, not per-kind
 *   (Plan 14 W3): ACP mode ids are agent-defined, so whether Plan exists is whatever THIS session's
 *   `session/new` handshake advertised in `modes.availableModes` (captured on the init event). The
 *   prompter answers with `acpPlanMode` over those; this static entry is only the pre-handshake
 *   floor — no chip until the agent has named its modes.
 * - `fake` — the scripted dev adapter ignores the field entirely, but stays true so the development
 *   prompter shows the same controls as a real one (as it already does for permission modes).
 */
/**
 * How a message from ANOTHER session reaches an agent that is mid-turn (Plan 20).
 *
 * Read all three real adapters before writing this down, the same discipline as
 * AGENT_SUPPORTS_PERMISSION_MODES and AGENT_CONVERSATION_REWIND. The two values are NOT degrees of
 * the same thing:
 *
 * - `steer` — the turn is never stopped. Codex alone: `turn/steer {threadId, expectedTurnId, input}`
 *   is verified in docs/dev/codex-app-server-protocol.md and `CodexAdapter.send` already takes that
 *   branch whenever a turn is active. Nothing is interrupted, so there is nothing to resume.
 * - `interrupt` — the turn ENDS and the peer is re-prompted. Claude's `q.interrupt()` is answered by
 *   the SDK with a `result`, which is irrecoverable: there is no "resume the aborted turn" verb in
 *   the options object. ACP's `session/cancel` is the same, and there it is also MANDATORY — ACP
 *   describes `session/prompt` as one request pending for the whole turn, and `AcpAdapter.send`
 *   fires it unconditionally, so two concurrent prompts on one sessionId is undefined behaviour.
 *
 * The peer keeps its own context either way: that context is the PROVIDER's conversation, not
 * something Realm rebuilds. Realm never synthesises a "here is what you were doing" summary — the
 * peer's own transcript already says it, and any summary we wrote would be a lossier copy in Realm's
 * voice. What an interrupt does cost is real and must be reported, not smoothed over: the in-flight
 * tool call is aborted, and any permission prompt the peer had open is DENIED by the interrupt
 * (`denyAllPending`), which is why a peer in `waiting_permission` is refused outright.
 */
export const AGENT_MIDTURN_DELIVERY = {
  claude: "interrupt",
  codex: "steer",
  // Every ACP kind: one adapter, one answer. `acp:gemini` is supported-but-unexercised, and whether
  // Cursor and Gemini honour `stopReason: "cancelled"` is still unverified (docs/dev/acp-protocol.md
  // §6) — if a live check disproves it, the honest fix is a third value here, not a workaround.
  "acp:cursor": "interrupt", "acp:gemini": "interrupt", "acp:opencode": "interrupt",
  "acp:copilot": "interrupt", "acp:goose": "interrupt", "acp:qwen": "interrupt",
  "acp:grok": "interrupt", "acp:fx": "interrupt", "acp:deepseek": "interrupt",
  "acp:openhands": "interrupt", "acp:hermes": "interrupt", "acp:antigravity": "interrupt",
  // The scripted adapter models the interrupt kinds (its `interrupt` breaks the step loop while the
  // turn still emits its trailing usage + idle), which is what the behaviour suite needs.
  fake: "interrupt",
} as const satisfies Record<import("./entities").AgentKind, "steer" | "interrupt">;

export const AGENT_SUPPORTS_PLAN_MODE = {
  claude: true, codex: true, "acp:cursor": false, "acp:gemini": false,
  // Same per-session answer as Cursor's, and now genuinely load-bearing: opencode reports its modes
  // through `configOptions`, so whether it has a Plan equivalent depends on the user's own agent
  // config. Measured on this machine it does NOT (its modes are custom agents named "Sisyphus",
  // "Prometheus - Plan Builder", …) — and "Plan Builder" is exactly the name a fuzzy match would
  // wrongly accept. The chip appears only when acpPlanMode finds a well-known id.
  "acp:opencode": false, "acp:copilot": false, "acp:goose": false,
  "acp:qwen": false, "acp:grok": false, "acp:fx": false,
  // dsh-acp advertises no modes and no config options — the one ACP kind where `false` is not a
  // pre-handshake floor but the final answer, because the handshake has nothing to raise it with.
  "acp:deepseek": false,
  // The ordinary pre-handshake floor, not a final answer: OpenHands' `session/new` is gated behind
  // its own settings file, so what it advertises in `modes.availableModes` was not measurable here.
  // `acpPlanMode` raises this per session if it names a well-known id.
  "acp:openhands": false,
  // The same floor. Hermes has an approvals setting of its own (`approvals.mode`) and a documented
  // third permission tier over ACP ("Allow for session"), neither of which is a MODE id — so what
  // it advertises in `modes`/`configOptions` is what decides this, per session, at handshake.
  "acp:hermes": false,
  "acp:antigravity": false,
  fake: true,
} as const satisfies Record<import("./entities").AgentKind, boolean>;

/**
 * Agent kinds whose adapter can actually ENFORCE Ask.
 *
 * Read-only is the whole feature: a mode that says the agent cannot edit and then lets it edit is
 * worse than no mode, so an entry is `true` only where the adapter refuses the call itself and never
 * because the agent can be asked nicely to behave.
 *
 * - `claude` — `canUseTool` denies anything outside `claudeAskTools` before it runs. The SDK's own
 *   `Options.tools` is deliberately NOT the lever: it restricts the base set of BUILT-IN tools, so
 *   an MCP server's mutating tool would walk straight past it, and `Query` offers no setter for it —
 *   a session that started in Ask would be left without its tools until a restart after leaving it.
 * - `codex` — `sandbox: "read-only"` refuses writes in the kernel (verified: a write under
 *   `codex sandbox -c sandbox_mode='"read-only"'` fails "Operation not permitted"), and
 *   `approvalPolicy: "never"` means there is no prompt through which to escalate out of it.
 * - `acp:*` — false as the pre-handshake floor, exactly as for Plan: the answer is per session, and
 *   `acpAskMode` gives it once THIS session's `session/new` has named its modes. Cursor advertises
 *   `ask` ("no edits or command execution"); an agent that advertises none is offered nothing.
 * - `fake` — the scripted adapter, so the development prompter shows the same controls as a real one.
 */
export const AGENT_SUPPORTS_ASK_MODE = {
  claude: true, codex: true, "acp:cursor": false, "acp:gemini": false,
  "acp:opencode": false, "acp:copilot": false, "acp:goose": false,
  "acp:qwen": false, "acp:grok": false, "acp:fx": false,
  // dsh-acp advertises no modes and no config options, so the handshake has nothing to raise this
  // with — the one ACP kind where `false` is the final answer rather than a floor.
  "acp:deepseek": false,
  "acp:openhands": false, "acp:hermes": false,
  "acp:antigravity": false,
  fake: true,
} as const satisfies Record<import("./entities").AgentKind, boolean>;

/** One advertised ACP session mode, as `session/new`'s `modes.availableModes` carries it. */
export type AcpSessionMode = { id: string; name: string; description?: string };

/**
 * The advertised mode Realm treats as Plan-equivalent, or null when the agent offers none.
 *
 * Matched on the AGENT'S OWN id being the well-known `"plan"` — either bare (verified live against
 * cursor-agent 2026.07.25: `agent`/`plan`/`ask`, with `plan` described as "Read-only mode for planning
 * and designing before implementation") or in ACP's spec-URI form, which GitHub Copilot uses.
 * Deliberately no fuzzy NAME matching: a mode Realm merely hopes means Plan is exactly the lie the
 * per-session capability exists to end. What the write transmits is the matched mode's own id,
 * never Realm's.
 */
export function acpPlanMode(modes: readonly AcpSessionMode[] | null | undefined): AcpSessionMode | null {
  return modes?.find((m) => acpWellKnownMode(m.id, "plan")) ?? null;
}

/**
 * The advertised mode Realm treats as Ask-equivalent, or null when the agent offers none.
 *
 * Same standard as `acpPlanMode` and the same refusal of fuzzy name matching: the agent's own id has
 * to BE the well-known `"ask"`. Verified live against cursor-agent 2026.07.25, whose modes are
 * `agent` / `plan` / `ask` with `ask` described as "no edits or command execution" — which is Ask's
 * definition, arrived at independently. An agent that advertises no `ask` gets no Ask chip; there is
 * nothing to fall back to, because a read-only mode Realm cannot name is a read-only mode Realm
 * cannot enforce.
 */
export function acpAskMode(modes: readonly AcpSessionMode[] | null | undefined): AcpSessionMode | null {
  return modes?.find((m) => acpWellKnownMode(m.id, "ask")) ?? null;
}

/**
 * The modes THIS session can actually be put into.
 *
 * Build is always in the list — it is the absence of the others rather than a capability — and so is
 * Goal, which Realm runs itself on any agent (a session without the goal tools ends it with a line of
 * its reply). Plan and Ask are here only where something would enforce them: a per-kind answer for a
 * first-party agent, and the agent's own advertised mode ids for an ACP one.
 *
 * It lives here rather than in the prompter because two surfaces ask it now: the mode chip's menu,
 * and the prompter's `/plan` and `/ask` commands. Two copies of this filter would eventually offer a
 * command for a mode the chip beside it says the agent does not have.
 */
export function offeredModes(kind: import("./entities").AgentKind, acpModes: readonly AcpSessionMode[] | null | undefined): SessionMode[] {
  const acp = kind.startsWith("acp:");
  const canPlan = acp ? acpPlanMode(acpModes) !== null : AGENT_SUPPORTS_PLAN_MODE[kind];
  const canAsk = acp ? acpAskMode(acpModes) !== null : AGENT_SUPPORTS_ASK_MODE[kind];
  return SESSION_MODES.filter((m) => (m.id === "plan" ? canPlan : m.id === "ask" ? canAsk : true)).map((m) => m.id);
}

/**
 * The advertised mode Build maps back onto: the agent's `agent` mode when it has one (Cursor's
 * default), else the mode the session BOOTED in — provided that is not the plan mode itself.
 * Null means leaving Plan has nowhere honest to go, and the adapter sends nothing.
 */
export function acpBuildMode(modes: readonly AcpSessionMode[] | null | undefined, bootModeId: string | null): AcpSessionMode | null {
  if (!modes) return null;
  const agent = modes.find((m) => acpWellKnownMode(m.id, "agent"));
  if (agent) return agent;
  const boot = modes.find((m) => m.id === bootModeId);
  // Neither read-only mode can stand in for Build: a session that BOOTED in Plan or Ask would
  // otherwise "leave" it by being sent straight back into it.
  return boot && !acpWellKnownMode(boot.id, "plan") && !acpWellKnownMode(boot.id, "ask") ? boot : null;
}

/**
 * ACP's own well-known session-mode identifiers. Agents may report a mode by its spec URI instead of
 * a bare id — GitHub Copilot does, e.g. `https://agentclientprotocol.com/protocol/session-modes#plan`.
 *
 * Matching these is NOT the fuzzy name matching `acpPlanMode` refuses. A spec URI is an identifier the
 * protocol defines and the agent chose deliberately; a mode merely *named* "Planning" is a guess. The
 * line is "did the agent name a well-known id", not "does the label look right".
 */
const ACP_MODE_URI_PREFIX = "https://agentclientprotocol.com/protocol/session-modes#";
/** True when `id` is the bare well-known id or its spec URI form. */
export function acpWellKnownMode(id: string, wellKnown: "plan" | "agent" | "ask"): boolean {
  return id === wellKnown || id === `${ACP_MODE_URI_PREFIX}${wellKnown}`;
}

/**
 * One entry of ACP's `configOptions` — the replacement for `modes` and `models`.
 *
 * The spec is explicit: "If an Agent provides `configOptions`, Clients SHOULD use them instead of the
 * `modes` field. Modes will be removed in a future version of the protocol."
 * (agentclientprotocol.com/protocol/session-config-options). Writes go through
 * `session/set_config_option {sessionId, configId, value}`, NOT `session/set_mode`/`session/set_model`.
 */
export type AcpConfigOption = {
  id: string;
  /** `"mode"`, `"model"` and `"thought_level"` (the spec's reasoning-level selector) are the three
   *  Realm consumes; anything else is carried and ignored. */
  category: string | null;
  currentValue: string | null;
  options: { value: string; name: string | null; description: string | null }[];
};

/**
 * Everything Realm reads off an ACP `session/new` answer, from whichever shape the agent speaks.
 *
 * `modeConfigId`/`modelConfigId` are the seam: non-null means the value came from `configOptions` and
 * the write is `session/set_config_option` with that id; null means the legacy `modes`/`models` shape
 * and the write is `session/set_mode`/`session/set_model`. Reading from one channel and writing on the
 * other is the failure this field exists to make impossible.
 */
export type AcpSessionConfig = {
  modes: AcpSessionMode[];
  currentModeId: string | null;
  modeConfigId: string | null;
  models: AgentModel[];
  currentModelId: string | null;
  modelConfigId: string | null;
  /** The agent's reasoning levels, off a `thought_level` option — ACP's own category for "thought /
   *  reasoning level" (`SessionConfigOptionCategory`, `@agentclientprotocol/sdk` 0.17.1) — with the one
   *  it starts on and the id a write goes through. Empty, null and null for an agent that offers none,
   *  which is every agent that has not adopted `configOptions`: the deprecated shape had no such axis. */
  efforts: { id: string; label: string }[];
  currentEffort: string | null;
  effortConfigId: string | null;
};

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const asStr = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** Parses `configOptions` off a `session/new`/`session/load` answer. Entries missing a string `id` are
 *  dropped rather than repaired — a config option Realm cannot address is one it must not offer. */
export function parseAcpConfigOptions(raw: unknown): AcpConfigOption[] {
  if (!Array.isArray(raw)) return [];
  const out: AcpConfigOption[] = [];
  for (const entry of raw) {
    const o = asObj(entry);
    const id = asStr(o.id);
    if (!id) continue;
    const opts = Array.isArray(o.options) ? o.options : [];
    out.push({
      id,
      category: asStr(o.category),
      currentValue: asStr(o.currentValue),
      // An option may be a bare string or `{value, name?, description?}`. opencode emits `{"value":"build"}`
      // with no name at all, so the label falls back to the value — an ugly true label over a pretty guess.
      options: opts.map((raw) => {
        if (typeof raw === "string") return { value: raw, name: null, description: null };
        const oo = asObj(raw);
        const value = asStr(oo.value);
        return value ? { value, name: asStr(oo.name), description: asStr(oo.description) } : null;
      }).filter((v): v is { value: string; name: string | null; description: string | null } => v !== null),
    });
  }
  return out;
}

/**
 * The ONE option Realm will read for an axis, out of however many share its category.
 *
 * The spec's tie-break is array order: "When multiple options share the same category, Clients
 * SHOULD use the array ordering to resolve ties, preferring earlier options in the list for
 * prominent placement". That rule is written for a client that renders every option and is only
 * deciding which gets the good spot. Realm renders exactly one model axis, so "first wins" is not a
 * placement decision here, it is which list becomes THE catalog — and measured against fx 0.0.7 on
 * 2026-09-09, first wins picks the wrong one: fx answers with `provider` (Vercel AI Gateway / Codex
 * subscription / Grok subscription) and then `model` (165 rows), both under `category: "model"`, so
 * the picker offered three subscriptions as though they were models and hid every model behind them.
 *
 * So: the option whose id IS the axis wins, and array order decides only when none is named that
 * way — which keeps the spec's rule everywhere it was actually deciding something. opencode and
 * Copilot both name theirs `model`, so nothing about them changes.
 *
 * The axis Realm does not read is not lost, only unoffered: fx's provider is a real switch its own
 * `session/set_config_option` accepts, and a second axis in the picker is a feature, not a fix.
 */
function pickConfigOption(cfg: readonly AcpConfigOption[], axis: "mode" | "model" | "thought_level"): AcpConfigOption | undefined {
  const inCategory = cfg.filter((o) => o.category === axis);
  return inCategory.find((o) => o.id === axis) ?? inCategory[0];
}

/**
 * What a model an agent reported is called. Hermes names its rows `Provider · id` ("Anthropic ·
 * claude-haiku-5-5") and some agents give no name at all (the label is then the id), so a name that
 * is only an id is named as Realm names that id: a curated list's name, else the Claude CLI's rule. A
 * real name the agent gave is kept, and an id nobody knows keeps the agent's own words.
 */
export function reportedModelName(label: string): string {
  const named = label.split(" · ").pop()!;
  if (!/^[a-z0-9][a-z0-9._:/-]*$/.test(named)) return label;
  const bare = named.slice(named.lastIndexOf("/") + 1).replace(/^[a-z0-9_-]+:/, "");
  const key = canonicalModelKey(bare);
  const curated = SELECTABLE_AGENT_KINDS.flatMap((k): readonly AgentModel[] => AGENT_MODELS[k]).find((m) => canonicalModelKey(m.id) === key);
  return curated?.label ?? claudeModelName(bare) ?? label;
}

/**
 * Normalizes a `session/new` answer into the one shape the adapter uses, preferring `configOptions`
 * over `modes`/`models` per the spec.
 *
 * Measured 2026-09-01: opencode answers with `configOptions` ONLY (a `model` and a `mode` option, no
 * top-level `modes` or `models`), so an adapter reading only the legacy fields gives it no Plan chip
 * and no model picker — silently, which is the worst way to be wrong. Cursor answers with `modes` only.
 * Copilot answers with both. All three work off this one function.
 */
export function acpSessionConfig(session: unknown): AcpSessionConfig {
  const s = asObj(session);
  const cfg = parseAcpConfigOptions(s.configOptions);
  const modeOpt = pickConfigOption(cfg, "mode");
  const modelOpt = pickConfigOption(cfg, "model");
  const effortOpt = pickConfigOption(cfg, "thought_level");

  const legacyModes = asObj(s.modes);
  const legacyModeRows = (Array.isArray(legacyModes.availableModes) ? legacyModes.availableModes : [])
    .map(asObj)
    .filter((m): m is Record<string, unknown> & { id: string; name: string } => typeof m.id === "string" && typeof m.name === "string")
    .map((m) => ({ id: m.id, name: m.name, ...(typeof m.description === "string" ? { description: m.description } : {}) }));

  const legacyModels = asObj(s.models);
  const legacyModelRows: AgentModel[] = [];
  for (const raw of Array.isArray(legacyModels.availableModels) ? legacyModels.availableModels : []) {
    const m = asObj(raw);
    const id = asStr(m.modelId);
    if (id) legacyModelRows.push({ id, label: reportedModelName(asStr(m.name) ?? id) });
  }

  return {
    modes: modeOpt
      ? modeOpt.options.map((o) => ({ id: o.value, name: o.name ?? o.value, ...(o.description ? { description: o.description } : {}) }))
      : legacyModeRows,
    currentModeId: modeOpt ? modeOpt.currentValue : asStr(legacyModes.currentModeId),
    modeConfigId: modeOpt ? modeOpt.id : null,
    models: modelOpt ? modelOpt.options.map((o) => ({ id: o.value, label: reportedModelName(o.name ?? o.value) })) : legacyModelRows,
    currentModelId: modelOpt ? modelOpt.currentValue : asStr(legacyModels.currentModelId),
    modelConfigId: modelOpt ? modelOpt.id : null,
    efforts: effortOpt ? effortOpt.options.map((o) => ({ id: o.value, label: o.name ?? o.value })) : [],
    currentEffort: effortOpt?.currentValue ?? null,
    effortConfigId: effortOpt && effortOpt.options.length > 0 ? effortOpt.id : null,
  };
}

/**
 * Display metadata per agent kind (icon names come from @realm/ui's icon set).
 *
 * Every real agent names its *provider's* brand mark, so the prompter's model chip reads the way the
 * user's other tools do — the vendor's own glyph next to the model. `fake` keeps a generic Hugeicons
 * glyph because it is the scripted dev adapter and has no vendor to stand for.
 */
export const AGENT_META = {
  claude: { label: "Claude", icon: "claude" }, codex: { label: "Codex", icon: "openai" }, "acp:gemini": { label: "Gemini", icon: "gemini" },
  "acp:cursor": { label: "Cursor", icon: "cursor" },
  "acp:opencode": { label: "OpenCode", icon: "opencode" },
  "acp:copilot": { label: "GitHub Copilot", icon: "githubCopilot" },
  "acp:goose": { label: "goose", icon: "goose" },
  "acp:qwen": { label: "Qwen Code", icon: "qwen" },
  "acp:grok": { label: "Grok", icon: "grok" },
  "acp:fx": { label: "fx", icon: "fx" },
  "acp:deepseek": { label: "DeepSeek", icon: "deepseek" },
  "acp:openhands": { label: "OpenHands", icon: "openhands" },
  // The one agent NOT named by a vendored brand mark: Nous Research publishes no vector for Hermes
  // (its favicon is the Unicode ⚕ as text), so this points at Realm's own caduceus — see Icon.tsx.
  "acp:hermes": { label: "Hermes", icon: "caduceus" },
  // Antigravity draws its own mark: it is its own harness, whatever Google models it runs.
  "acp:antigravity": { label: "Antigravity", icon: "antigravity" },
  fake: { label: "Fake agent", icon: "bot" },
} as const satisfies Record<import("./entities").AgentKind, { label: string; icon: string }>;

/**
 * What each harness is FOR, in the user's terms — the sentences the model picker shows beside a
 * route so choosing one is a decision rather than a guess.
 *
 * Three fields, kept apart because they answer three different questions and go stale at different
 * rates:
 *
 * - `good` — what this harness is better at than the others. Judged on what the ADAPTER can actually
 *   reach (skills injection, MCP, permission modes, plan mode, model catalog), because that is what
 *   changes a session in Realm; a harness's marketing is not evidence.
 * - `billing` — who pays, and how. This is the field that stops the picker's per-token prices from
 *   lying: Claude Code and Codex bill through a subscription the user already has, so their models'
 *   API list price is context, not a bill. Never a number — Realm cannot see the user's plan.
 * - `limits` — what this harness cannot do that a reader would otherwise assume it can, or null when
 *   nothing surprising is missing. Only structural limits earn a line here; "not installed" is
 *   availability, which the probe reports separately.
 *
 * Deliberately NOT ranked and NOT scored. A one-line comparison between eleven agents would be a
 * claim no one measured, and the honest thing a picker can say is what each is for.
 */
export const AGENT_NOTES = {
  claude: {
    good: "Deepest integration Realm has: skills, MCP tools, permission modes and Plan all reach the agent.",
    billing: "Bills through your Claude subscription or API key — the `claude` CLI's own login.",
    limits: null,
  },
  codex: {
    good: "Long autonomous runs in a sandbox, and the one agent Realm can steer mid-turn instead of interrupting it.",
    billing: "Bills through your ChatGPT plan or OpenAI API key — the `codex` CLI's own login.",
    limits: null,
  },
  "acp:cursor": {
    good: "One login across several vendors' models, and its own Composer for fast edits.",
    billing: "Bills through your Cursor plan.",
    limits: "Realm cannot set permission modes here — Cursor's modes are its own.",
  },
  "acp:gemini": {
    good: "Google's own CLI, for Gemini models through an API key, Vertex AI or a gateway.",
    billing: "Bills through a Gemini API key or Vertex AI project.",
    limits: "Log in with Google no longer works on a personal account.",
  },
  "acp:opencode": {
    good: "The widest model list of any harness here — dozens of providers through keys you already hold.",
    billing: "Bills through whichever provider key you configured in opencode.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:copilot": {
    good: "Tied into GitHub: the same subscription that runs Copilot in your editor.",
    billing: "Bills through your GitHub Copilot subscription.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:goose": {
    good: "Provider-agnostic — you point it at any model API and it brings its own extensions.",
    billing: "Bills through whichever provider you set with `goose configure`.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:qwen": {
    good: "Alibaba's coding CLI, strongest on Qwen models and free-tier friendly.",
    billing: "Bills through a Qwen account or an OpenAI-compatible key.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:grok": {
    good: "xAI's agent, for Grok models with fast frontier reasoning on STEM work.",
    billing: "Bills through SuperGrok / X Premium, or an xAI API key.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:fx": {
    good: "Vercel's agent over the AI Gateway — many models behind one gateway key.",
    billing: "Bills through your Vercel AI Gateway credit.",
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:openhands": {
    good: "The open-source autonomous agent — long unattended runs against whichever model you configured it with.",
    billing: "Bills through whichever provider you set in OpenHands' own settings, or your OpenHands Cloud plan.",
    // Both halves measured 2026-09-08 against openhands 1.16.0. The settings gate is the one a user
    // hits first and the one no other kind here has: `session/new` refuses outright until the file
    // exists, and the LLM_* env vars do not stand in for it (`--override-with-envs` is not honoured
    // on the `acp` path). The maintenance note is second because it costs nothing today.
    limits: "Run `openhands` once and use `/settings` before the first session — its ACP server refuses to start one until its settings file exists. Realm cannot inject skills or set permission modes over ACP, and the OpenHands CLI is in maintenance-only upstream.",
  },
  "acp:deepseek": {
    good: "By far the cheapest capable coding loop here — DeepSeek V4 runs at a fraction of frontier prices.",
    billing: "Bills through your DeepSeek API key (DEEPSEEK_API_KEY).",
    // Every clause is from the harness's own README, and together they are why this kind is offered
    // with a warning rather than quietly: its ACP server is "automation-only".
    limits: "Answers arrive whole — no live typing, no tool cards, no MCP, and sessions cannot be resumed.",
  },
  "acp:hermes": {
    good: "Brings its own memory, skills and scheduler — the agent that keeps learning between sessions, on whichever provider you point it at.",
    billing: "Bills through whichever provider you authenticated with `hermes model` — Nous Portal, OpenRouter, OpenAI, or your own endpoint.",
    // The ACP add-on is AGENT_SETUP's, said only where the probe found it missing.
    limits: "Realm cannot inject skills or set permission modes over ACP.",
  },
  "acp:antigravity": {
    good: "Google's agent for Gemini models on a personal Google AI plan, signed in with your Google account.",
    billing: "Bills through your Google AI plan — the `agy` CLI's own sign-in.",
    limits: "Google Workspace (school or work) accounts are not eligible. Realm cannot inject skills, MCP tools or set permission modes here.",
  },
  fake: {
    good: "The scripted offline adapter used to develop Realm itself.",
    billing: "Free — it never calls a model.",
    limits: "Its answers are canned.",
  },
} as const satisfies Record<import("./entities").AgentKind, { good: string; billing: string; limits: string | null }>;

/**
 * The step an installed harness still needs before its ACP server starts, where Realm can tell it is
 * missing: the probe's `acpExitCode`. The picker says `note` and offers `command` to copy, and says
 * nothing while the server starts.
 *
 * Hermes's ACP mode is an add-on the vendor documents on its ACP page rather than its install page, so
 * a Hermes without it is otherwise met as "installed, and does nothing". The command is the line
 * Hermes itself prints for this failure (`hermes pm`, from 0.21.6).
 */
export const AGENT_SETUP: Partial<Record<import("./entities").AgentKind, { note: string; command: string }>> = {
  "acp:hermes": { note: "Install its ACP add-on first, or there is no `hermes acp` for Realm to run.", command: "hermes pm install --extra acp" },
};

/**
 * The two commands that can make an agent usable: `install` puts its CLI on the machine, `login` signs it
 * in. Rendered verbatim by the install card and pre-typed (never executed) into the session's terminal.
 *
 * They are deliberately NOT interchangeable — a missing CLI and a signed-out CLI are different problems,
 * and running the wrong one gets the user nowhere.
 *
 * `null` means "there is no single command for this": `fake` is compiled in, and Gemini needs an API key or
 * Vertex credentials rather than a login command (see AGENT_LOGIN_HINTS). Callers show the reason alone.
 */
export const AGENT_CLI_COMMANDS = {
  claude: { install: "npm install -g @anthropic-ai/claude-code", login: "claude auth login" },
  codex: { install: "npm install -g @openai/codex", login: "codex login" },
  "acp:cursor": { install: "curl https://cursor.com/install -fsS | bash", login: "cursor-agent login" },
  "acp:gemini": { install: "npm install -g @google/gemini-cli", login: null },
  "acp:opencode": { install: "npm install -g opencode-ai", login: "opencode auth login" },
  "acp:copilot": { install: "npm install -g @github/copilot", login: "copilot login" },
  "acp:goose": { install: "brew install block-goose-cli", login: "goose configure" },
  "acp:qwen": { install: "npm install -g @qwen-code/qwen-code", login: "qwen" },
  "acp:grok": { install: "npm install -g @xai-official/grok", login: "grok login" },
  // fx installs by shell script and gates its ACP handshake on being signed in — `fx login` is the
  // Vercel OAuth route, `fx setup` the API-key one. One command per slot, so `login` names the former.
  "acp:fx": { install: "curl -fsSL https://fx.sh/setup.sh | bash", login: "fx login" },
  // The ACP server is a SEPARATE package from the `dsh` launcher, and it is what Realm spawns — so
  // this installs that one, not `@deepseek-ai/dsh`.
  //
  // Measured 2026-09-03, and the reason `acp:deepseek` ships dimmed rather than ready: this command
  // FAILS today. `@deepseek-ai/dsh-acp-demo@0.0.1-rc.1` requires two peers that are not published —
  // `@deepseek-ai/dsh-workspace-context` and `@deepseek-ai/dsh-bash-env` both 404 on the registry —
  // so npm aborts on peer resolution and pnpm aborts on the missing package. `--legacy-peer-deps`
  // "succeeds" by installing no peers at all and then dies at boot on a missing `dsh-app-boot`.
  // The command is still the right one: it is what will work the day DeepSeek publishes the rest of
  // the harness, and until then the probe reports the CLI as missing, which is the truth.
  // There is no login command — the server reads DEEPSEEK_API_KEY.
  "acp:deepseek": { install: "npm install -g @deepseek-ai/dsh-acp-demo", login: null },
  // Installed and verified 2026-09-08: `uv tool install --python 3.12 openhands` lands openhands
  // 1.16.0 and `openhands acp` answers a real ACP `initialize`. The `--python` pin is required, not
  // stylistic — the package declares `requires-python == 3.12.*`.
  //
  // `login` is the bare binary, as for `acp:qwen`: there is no non-interactive command. `openhands`
  // opens the TUI, where `/settings` writes the settings file its ACP server insists on, and
  // `openhands login` covers the Cloud route only. One command per slot, so this names the one that
  // reaches both.
  "acp:openhands": { install: "uv tool install --python 3.12 openhands", login: "openhands" },
  // Both verbatim from the vendor: the installer one-liner off the README's "Quick Install", and
  // `hermes model` — the command its ACP page names for configuring provider credentials — rather
  // than `hermes auth`, which manages credential POOLS for an account that already has one.
  "acp:hermes": { install: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash", login: "hermes model" },
  // `login` is the bare binary, as for `acp:qwen`: agy 1.5.23 has no login subcommand, and running it
  // signed out opens Google's sign-in page in the browser.
  "acp:antigravity": { install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", login: "agy" },
  fake: { install: null, login: null },
} as const satisfies Record<import("./entities").AgentKind, { install: string | null; login: string | null }>;

/** Shown under the agent picker so a signed-out agent tells the user exactly which command to run. */
export const AGENT_LOGIN_HINTS = {
  claude: "Uses your `claude` login — run `claude auth login` if sessions fail to authenticate.",
  codex: "Uses your `codex` login — run `codex login` if sessions fail to authenticate.",
  "acp:cursor": "Uses your Cursor login — run `cursor-agent login` if sessions fail to authenticate.",
  // Measured 2026-11-12 against gemini-cli 0.66.0 and 0.68.0: `initialize` succeeds and advertises
  // four auth methods; only `oauth-personal` is dead (session/new fails -32000, "no longer supported
  // for Gemini Code Assist for individuals"), so the hint names the other three. It names `/auth`
  // because the CLI uses the method saved in ~/.gemini/settings.json before it looks at
  // GEMINI_API_KEY: with Log in with Google saved, exporting a key alone still fails.
  "acp:gemini": "Log in with Google no longer works on a personal account — run `gemini` and pick a Gemini API key, Vertex AI or a custom AI gateway with `/auth`.",
  "acp:opencode": "Uses your OpenCode login — run `opencode auth login` if sessions fail to authenticate.",
  "acp:copilot": "Uses your GitHub Copilot login — run `copilot login` if sessions fail to authenticate.",
  "acp:goose": "Run `goose configure` to pick a provider and set its API key; goose has no login of its own.",
  "acp:qwen": "Run `qwen` once to sign in with your Qwen account, or set OPENAI_API_KEY.",
  "acp:grok": "Run `grok login` (browser sign-in, needs SuperGrok or X Premium), or set XAI_API_KEY.",
  // fx refuses `initialize` itself when signed out, so its failure lands on the boot branch with an
  // empty auth-method list; this hint is the only thing that tells the user what to do.
  "acp:fx": "Run `fx login` to sign in with Vercel, `fx setup` for an AI Gateway API key, or set AI_GATEWAY_API_KEY.",
  "acp:deepseek": "The DeepSeek Harness is still a release candidate: two of its packages are unpublished, so its ACP server cannot be installed from npm yet. Once `dsh-acp-demo` is on your PATH, set DEEPSEEK_API_KEY — there is no login command.",
  // The `-32000 Authentication required` its `session/new` answers with is not about OpenHands Cloud,
  // whatever the sole auth method it advertises implies: for a LOCAL agent the check is only whether
  // `~/.openhands/agent_settings.json` exists (measured — `local_agent.py` calls `load_agent_specs`
  // and reports the MissingAgentSpec as an auth failure). Naming Cloud alone would send a user with
  // their own API key down a route they do not need.
  "acp:openhands": "Run `openhands` once and pick a model with `/settings` — its ACP server refuses to start a session until those settings exist. `openhands login` signs in to OpenHands Cloud instead, and LLM_API_KEY on its own is not enough.",
  // Two steps, in the order they bite: the ACP extra (without it there is no `hermes acp` to spawn
  // at all) and then a provider. `hermes setup` is the wizard that covers credentials and model in
  // one pass, which is why it leads over `hermes model`.
  "acp:hermes": "Run `hermes pm install --extra acp` to add its ACP mode, then `hermes setup` (or `hermes model`) to pick a provider and sign in.",
  // Measured 2026-12-03 on agy 1.5.23: signed out, `session/new` fails -32000 "Authentication
  // required"; signed in with a Workspace account, every prompt fails "Eligibility check failed".
  "acp:antigravity": "Run `agy` once and sign in with a personal Google account — school and work (Workspace) accounts can't use Antigravity.",
  fake: "Scripted offline agent used for development.",
} as const satisfies Record<import("./entities").AgentKind, string>;

/**
 * Settings key for what a message typed DURING a turn does (queue it, or send it straight through).
 *
 * Read server-side in `SessionService.send`, in one place, so the prompter, the quick-chat window and
 * the palette cannot disagree about what pressing Enter mid-turn means. `"queue"` is the default for
 * the reason `AGENT_MIDTURN_DELIVERY` spells out: on every kind but Codex, sending mid-turn costs an
 * interrupt, and a default that silently aborts the tool call the agent is running is not a default.
 */
export const MID_TURN_MODE_KEY = "sessions.midTurnMode";

export const MID_TURN_MODES = ["queue", "steer"] as const;
export type MidTurnMode = (typeof MID_TURN_MODES)[number];

/** The stored key, or `"queue"` for anything unrecognised — including the unset case on an existing
 *  home, which must land on the safe rung rather than the interrupting one. */
export function resolveMidTurnMode(stored: unknown): MidTurnMode {
  return MID_TURN_MODES.includes(stored as MidTurnMode) ? (stored as MidTurnMode) : "queue";
}

/** Whether sending into THIS kind's live turn ends that turn. The one thing the prompter has to say
 *  differently per agent, and the one `AGENT_MIDTURN_DELIVERY` was written to answer. */
export const steerInterrupts = (kind: import("./entities").AgentKind): boolean => AGENT_MIDTURN_DELIVERY[kind] === "interrupt";

/**
 * What the steer action promises, named per kind because the two outcomes are not degrees of one
 * thing (`AGENT_MIDTURN_DELIVERY`): Codex takes the message into the turn it is already running,
 * every other kind has its turn stopped and is re-prompted. The interrupt's real costs — the
 * in-flight tool call, any open permission prompt — are the ones a person would want back, so they
 * are named rather than summarised as "may interrupt".
 */
export function steerNote(kind: import("./entities").AgentKind): string {
  const label = AGENT_META[kind].label;
  return steerInterrupts(kind)
    ? `Sends now. ${label} stops the running turn to take it, which aborts the tool call in flight and denies any permission prompt waiting.`
    : `Sends now, into the turn ${label} is already running. Nothing is interrupted.`;
}
