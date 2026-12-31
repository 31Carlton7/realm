import { describe, expect, it } from "vitest";
import { SPACE_COLORS, SPACE_ICONS, pickSpaceColor, parseSpaceIcon, acpBuildMode, acpPlanMode, acpSessionConfig, acpWellKnownMode, parseAcpConfigOptions, AGENT_CLI_COMMANDS, AGENT_META, AGENT_MODELS, AGENT_LOGIN_HINTS, AGENT_NOTES, AGENT_SETUP, AGENT_SUPPORTS_ASK_MODE, AGENT_SUPPORTS_FULL_ACCESS, AGENT_SUPPORTS_PERMISSION_MODES, AGENT_SUPPORTS_PLAN_MODE, ASK_PERMISSION_MODE, ASKS_IN_FULL_ACCESS, fullAccessAllows, fullAccessLogLine, acpAskMode, isReadOnlyMode, sessionModeOf, modeWireValue, DEFAULT_MODEL_LABEL, PERMISSION_MODES, PLAN_PERMISSION_MODE, SELECTABLE_AGENT_KINDS, SESSION_MODES, AGENT_MIDTURN_DELIVERY, AGENT_SESSION_RESUME, MID_TURN_MODES, resolveMidTurnMode, steerNote, type AcpSessionMode } from "./presets";
import { AgentKindSchema } from "./entities";
describe("presets", () => {
  it("has no duplicate icon names", () => { expect(new Set(SPACE_ICONS).size).toBe(SPACE_ICONS.length); });
  it("pickSpaceColor cycles by index", () => { expect(pickSpaceColor(0)).toBe(SPACE_COLORS[0]); expect(pickSpaceColor(SPACE_COLORS.length)).toBe(SPACE_COLORS[0]); });
});

describe("parseSpaceIcon", () => {
  it("parses a bare name (every icon ever stored before user-generated icons existed) as a hugeicon", () => {
    expect(parseSpaceIcon("folder")).toEqual({ kind: "hugeicon", name: "folder" });
  });
  it("parses emoji: and asset: prefixes", () => {
    expect(parseSpaceIcon("emoji:🚀")).toEqual({ kind: "emoji", char: "🚀" });
    expect(parseSpaceIcon("asset:01ABC")).toEqual({ kind: "asset", id: "01ABC" });
  });
  it("parses an explicit hugeicon: prefix", () => {
    expect(parseSpaceIcon("hugeicon:rocket")).toEqual({ kind: "hugeicon", name: "rocket" });
  });
  it("degrades a malformed prefix (nothing after the colon) to a hugeicon lookup, never throwing", () => {
    expect(parseSpaceIcon("emoji:")).toEqual({ kind: "hugeicon", name: "emoji:" });
    expect(parseSpaceIcon("asset:")).toEqual({ kind: "hugeicon", name: "asset:" });
  });
});

describe("AGENT_CLI_COMMANDS", () => {
  it("never collapses install and login into the same command", () => {
    // The install card picks one or the other from the probe; handing a user `codex login` when codex
    // isn't installed (or the install command when they're merely signed out) is a dead end.
    for (const [kind, { install, login }] of Object.entries(AGENT_CLI_COMMANDS)) {
      if (install !== null && login !== null) expect(install, kind).not.toBe(login);
    }
    expect(AGENT_CLI_COMMANDS.claude.install).not.toBe(AGENT_CLI_COMMANDS.claude.login);
    expect(AGENT_CLI_COMMANDS.codex.install).not.toBe(AGENT_CLI_COMMANDS.codex.login);
  });
  it("gives every selectable kind a real install command", () => {
    for (const kind of SELECTABLE_AGENT_KINDS) expect(AGENT_CLI_COMMANDS[kind].install, kind).toBeTruthy();
  });
  it("agrees with the prose login hints on the command name", () => {
    expect(AGENT_LOGIN_HINTS.claude).toContain(AGENT_CLI_COMMANDS.claude.login);
    expect(AGENT_LOGIN_HINTS.codex).toContain(AGENT_CLI_COMMANDS.codex.login);
    expect(AGENT_LOGIN_HINTS["acp:cursor"]).toContain(AGENT_CLI_COMMANDS["acp:cursor"].login);
  });
  it("is honest about the kinds with no single command", () => {
    expect(AGENT_CLI_COMMANDS.fake).toEqual({ install: null, login: null }); // compiled in
    expect(AGENT_CLI_COMMANDS["acp:gemini"].login).toBeNull();               // needs an API key, not a login
  });
});

describe("AGENT_NOTES limits", () => {
  it("say a harness's limits in plain words, its setup step kept apart where there is one to copy", () => {
    // The picker printed Hermes's whole setup command inside the sentence, in orange mono.
    const setup = AGENT_SETUP["acp:hermes"]!;
    expect(setup.command).toBe("hermes pm install --extra acp");
    expect(setup.note).not.toContain(setup.command);
    expect(setup.note).toContain("`hermes acp`");
    expect(AGENT_LOGIN_HINTS["acp:hermes"]).toContain(setup.command);
    // The standing limit is all a Hermes that is set up is told; the add-on is the setup step's.
    expect(AGENT_NOTES["acp:hermes"].limits).toBe("Realm cannot inject skills or set permission modes over ACP.");
  });

  it("offers a setup step only for a harness whose ACP server needs one", () => {
    expect(Object.keys(AGENT_SETUP)).toEqual(["acp:hermes"]);
  });
});

describe("AGENT_SUPPORTS_PLAN_MODE", () => {
  it("is true exactly where an adapter actually acts on the plan mode", () => {
    // claude: Claude Code's own `permissionMode: "plan"`.
    // codex:  codexPolicyFor("plan") → approvalPolicy "untrusted" + sandbox "read-only".
    expect(AGENT_SUPPORTS_PLAN_MODE.claude).toBe(true);
    expect(AGENT_SUPPORTS_PLAN_MODE.codex).toBe(true);
    // ACP mode ids are agent-defined; AcpAdapter never transmits Realm's, so a Plan chip would be inert.
    expect(AGENT_SUPPORTS_PLAN_MODE["acp:cursor"]).toBe(false);
    expect(AGENT_SUPPORTS_PLAN_MODE["acp:gemini"]).toBe(false);
  });
});

describe("PERMISSION_MODES", () => {
  it("no longer carries Plan — that is the mode axis, not the permission axis", () => {
    expect(PERMISSION_MODES.map((m) => m.id)).toEqual(["default", "acceptEdits", "bypassPermissions"]);
    expect(PERMISSION_MODES.map((m) => m.id)).not.toContain(PLAN_PERMISSION_MODE);
  });
  it("still names Plan's and Ask's wire values, which the adapters read off `permissionMode`", () => {
    // Splitting the axes was a UI change; the transport did not move.
    expect(PLAN_PERMISSION_MODE).toBe("plan");
    expect(ASK_PERMISSION_MODE).toBe("ask");
    expect(SESSION_MODES.map((m) => m.id)).toEqual(["build", "plan", "ask", "goal"]);
    expect(PERMISSION_MODES.map((m) => m.id)).not.toContain(ASK_PERMISSION_MODE);
  });
  it("calls the `default` rung `Ask each time`, so it cannot be mistaken for the Ask MODE", () => {
    // The mutant: relabelling it back to "Ask". Two controls in the same row would then both offer
    // something called Ask, meaning two unrelated things — per-action prompting, and read-only Q&A.
    const labels = PERMISSION_MODES.map((m) => m.label);
    expect(labels).not.toContain("Ask");
    expect(labels).toContain("Ask each time");
    expect(SESSION_MODES.map((m) => m.label)).toContain("Ask");
  });
});

describe("DEFAULT_MODEL_LABEL", () => {
  it("names a model on the kind's own list", () => {
    // Mobile's options read an un-pinned session's efforts against the row this names, so a label
    // that names nothing on the list would leave that session with no catalog entry to read.
    for (const [kind, models] of Object.entries(AGENT_MODELS)) {
      if (models.length === 0) continue;
      const label = DEFAULT_MODEL_LABEL[kind as keyof typeof DEFAULT_MODEL_LABEL];
      expect(models.some((m) => m.label.endsWith(label)), kind).toBe(true);
    }
  });
});

describe("AGENT_SUPPORTS_PERMISSION_MODES", () => {
  it("marks the ACP kinds as unable to carry Realm's permission modes", () => {
    // ACP mode ids are agent-defined, so Realm's own ids are never transmitted by AcpAdapter.start().
    expect(AGENT_SUPPORTS_PERMISSION_MODES["acp:cursor"]).toBe(false);
    expect(AGENT_SUPPORTS_PERMISSION_MODES["acp:gemini"]).toBe(false);
    expect(AGENT_SUPPORTS_PERMISSION_MODES["acp:antigravity"]).toBe(false);
    expect(AGENT_SUPPORTS_PERMISSION_MODES.claude).toBe(true);
    expect(AGENT_SUPPORTS_PERMISSION_MODES.codex).toBe(true);
  });
});

describe("AGENT_SUPPORTS_FULL_ACCESS", () => {
  it("covers every agent kind and enables Realm-side Full access on ACP harnesses", () => {
    for (const kind of AgentKindSchema.options) {
      expect(typeof AGENT_SUPPORTS_FULL_ACCESS[kind], kind).toBe("boolean");
      if (kind.startsWith("acp:") || AGENT_SUPPORTS_PERMISSION_MODES[kind]) {
        expect(AGENT_SUPPORTS_FULL_ACCESS[kind], kind).toBe(true);
      }
    }
  });
});

describe("AGENT_SESSION_RESUME", () => {
  it("answers for every agent kind, so a new one cannot be forgotten", () => {
    // `satisfies Record<AgentKind, …>` already refuses a missing key at compile time; this is the
    // runtime half, and it is what catches a kind added to the schema in one commit and the table in
    // another.
    for (const kind of AgentKindSchema.options) {
      const row = AGENT_SESSION_RESUME[kind];
      expect(row, kind).toBeDefined();
      expect(["native", "advertised", "none"], kind).toContain(row.mode);
      expect(row.note, kind).toBeTruthy();
    }
  });

  it("claims no version boundary for anything, because Realm has measured none", () => {
    // A finding, not a placeholder. Realm's three sources of truth are its own adapter code, what the
    // binary advertises at runtime, and what actually happened on the last attempt — none of which is
    // a version number, and design.md forbids claiming a capability its owner has not stated.
    for (const kind of AgentKindSchema.options) expect(AGENT_SESSION_RESUME[kind].minVersion, kind).toBeNull();
  });

  it("separates always-asks from asks-if-advertised from cannot-ask", () => {
    // `native`: the adapter makes the call unconditionally, and whether it is honoured is a per-request
    // fact reported on `init`.
    expect(AGENT_SESSION_RESUME.claude.mode).toBe("native");
    expect(AGENT_SESSION_RESUME.codex.mode).toBe("native");
    // `advertised`: every ACP kind, because AcpAdapter only calls session/load when `initialize` said
    // loadSession — a per-binary, per-run fact this table has no business restating.
    for (const kind of AgentKindSchema.options) {
      if (!kind.startsWith("acp:")) continue;
      if (kind === "acp:deepseek") continue;
      expect(AGENT_SESSION_RESUME[kind].mode, kind).toBe("advertised");
    }
    // `none`: measured absent, and the same source AGENT_CONVERSATION_REWIND cites for deepseek.
    expect(AGENT_SESSION_RESUME["acp:deepseek"].mode).toBe("none");
    expect(AGENT_SESSION_RESUME.fake.mode).toBe("none");
  });
});

describe("SELECTABLE_AGENT_KINDS", () => {
  it("only lists kinds that are real agents with display metadata, models and a default model label", () => {
    for (const kind of SELECTABLE_AGENT_KINDS) {
      expect(AgentKindSchema.safeParse(kind).success).toBe(true);
      expect(AGENT_META[kind]).toBeDefined();
      expect(AGENT_MODELS[kind]).toBeDefined();
      expect(typeof DEFAULT_MODEL_LABEL[kind]).toBe("string");
    }
    expect(new Set(SELECTABLE_AGENT_KINDS).size).toBe(SELECTABLE_AGENT_KINDS.length);
  });
  it("withholds the dev-only kind while keeping it registered, and offers Gemini again", () => {
    // `fake` stays withheld and still has metadata: it is the scripted dev adapter, and an existing
    // fake session must keep working.
    expect(SELECTABLE_AGENT_KINDS).not.toContain("fake");
    expect(AGENT_META.fake).toBeDefined();
    // Gemini WAS withheld as a dead end. Measured 2026-11-12 against gemini-cli 0.66.0 and 0.68.0:
    // only `oauth-personal` is refused; an API key, Vertex AI and a custom gateway are still offered.
    expect(SELECTABLE_AGENT_KINDS).toContain("acp:gemini");
    expect(AGENT_LOGIN_HINTS["acp:gemini"]).toMatch(/Vertex AI/);
    // The CLI uses the method saved in its settings before GEMINI_API_KEY, so with Log in with Google
    // saved, the way out is switching it in the CLI, not exporting a key.
    expect(AGENT_LOGIN_HINTS["acp:gemini"]).toContain("`/auth`");
    expect(AGENT_LOGIN_HINTS["acp:gemini"]).not.toMatch(/free personal tier/);
  });

  it("offers Antigravity ahead of the Gemini CLI, signed in through `agy` with a personal Google account", () => {
    const order = SELECTABLE_AGENT_KINDS as readonly string[];
    expect(order.indexOf("acp:antigravity")).toBeGreaterThan(-1);
    expect(order.indexOf("acp:antigravity")).toBeLessThan(order.indexOf("acp:gemini"));
    expect(AGENT_CLI_COMMANDS["acp:antigravity"].login).toBe("agy");
    expect(AGENT_LOGIN_HINTS["acp:antigravity"]).toMatch(/personal Google account/);
    expect(AGENT_META["acp:antigravity"]).toEqual({ label: "Antigravity", icon: "antigravity" });
  });

  it("offers every ACP agent whose handshake was verified, and each is on the generic ACP adapter", () => {
    // Kills a mutation that adds a kind to AgentKindSchema and its tables but forgets the picker —
    // the agent would be registered, probed, and unreachable.
    for (const k of ["acp:opencode", "acp:copilot", "acp:goose", "acp:qwen", "acp:grok", "acp:fx"] as const) {
      expect(SELECTABLE_AGENT_KINDS, k).toContain(k);
      expect(AGENT_META[k].label).toBeTruthy();
      // The `acp:` prefix is a promise about the protocol, not a naming habit: it means the kind rides
      // the generic AcpAdapter, so its permission/plan/skills/memory answers must match Cursor's.
      expect(AGENT_SUPPORTS_PERMISSION_MODES[k], k).toBe(false);
      expect(AGENT_SUPPORTS_PLAN_MODE[k], k).toBe(false);
      expect(AGENT_SUPPORTS_ASK_MODE[k], k).toBe(false);
    }
  });
});

describe("AGENT_SUPPORTS_ASK_MODE", () => {
  it("claims Ask only where an adapter actually refuses the call", () => {
    // Claude denies in canUseTool, Codex runs read-only with approvals disabled. Every ACP kind is
    // false as the pre-handshake floor — acpAskMode answers per session.
    expect(AGENT_SUPPORTS_ASK_MODE.claude).toBe(true);
    expect(AGENT_SUPPORTS_ASK_MODE.codex).toBe(true);
    for (const k of Object.keys(AGENT_SUPPORTS_ASK_MODE)) {
      if (k.startsWith("acp:")) expect(AGENT_SUPPORTS_ASK_MODE[k as keyof typeof AGENT_SUPPORTS_ASK_MODE], k).toBe(false);
    }
  });
});

describe("the mode axis on the permissionMode wire", () => {
  it("round-trips every mode on that field through it", () => {
    for (const m of SESSION_MODES.filter((m) => m.id !== "goal")) {
      const wire = modeWireValue(m.id);
      // Build is the ABSENCE of a wire value; Plan and Ask are their own strings.
      expect(sessionModeOf(wire ?? "default")).toBe(m.id);
    }
    expect(modeWireValue("build")).toBeNull();
  });
  it("sends Goal as Build's permission, since a goal works rather than reads", () => {
    // The mutant: giving Goal a wire value, which every adapter would read as an unknown permission.
    expect(modeWireValue("goal")).toBeNull();
  });
  it("reads a permission as Build, so a session on `acceptEdits` is not in some mode of its own", () => {
    for (const p of PERMISSION_MODES) expect(sessionModeOf(p.id)).toBe("build");
    expect(sessionModeOf("some-adapter-string")).toBe("build");
  });
  it("calls exactly Plan and Ask read-only", () => {
    // The mutant: dropping `ask` from isReadOnlyMode. Every gate that refuses mutations in Plan —
    // the browser broker above all — would let an Ask session through, which is the one failure a
    // read-only mode cannot have.
    expect(isReadOnlyMode(PLAN_PERMISSION_MODE)).toBe(true);
    expect(isReadOnlyMode(ASK_PERMISSION_MODE)).toBe(true);
    for (const p of PERMISSION_MODES) expect(isReadOnlyMode(p.id), p.id).toBe(false);
  });
});

describe("acpPlanMode / acpBuildMode (Plan 14 W3)", () => {
  // The real cursor-agent 2026.07.25 handshake, captured live 2026-09-01.
  const CURSOR: AcpSessionMode[] = [
    { id: "agent", name: "Agent", description: "Full agent capabilities with tool access" },
    { id: "plan", name: "Plan", description: "Read-only mode for planning and designing before implementation" },
    { id: "ask", name: "Ask", description: "Q&A mode - no edits or command execution" },
  ];
  it("finds Cursor's plan mode by the agent's own id", () => {
    expect(acpPlanMode(CURSOR)?.id).toBe("plan");
    expect(acpPlanMode(CURSOR)?.description).toContain("Read-only");
  });
  it("matches on id, never on a name that merely sounds like Plan", () => {
    // The lie the per-session capability exists to end: a mode Realm HOPES means plan-only.
    expect(acpPlanMode([{ id: "design", name: "Plan" }, { id: "agent", name: "Agent" }])).toBeNull();
  });
  it("answers null for no modes at all", () => {
    expect(acpPlanMode([])).toBeNull();
    expect(acpPlanMode(null)).toBeNull();
    expect(acpPlanMode(undefined)).toBeNull();
  });
  it("maps Build onto the agent's `agent` mode when it has one", () => {
    expect(acpBuildMode(CURSOR, null)?.id).toBe("agent");
    // …even when the session booted elsewhere: `agent` is the mode Build claims to be.
    expect(acpBuildMode(CURSOR, "ask")?.id).toBe("agent");
  });
  it("falls back to the boot mode, but never to a read-only mode itself", () => {
    const noAgent: AcpSessionMode[] = [{ id: "chat", name: "Chat" }, { id: "plan", name: "Plan" }, { id: "ask", name: "Ask" }];
    expect(acpBuildMode(noAgent, "chat")?.id).toBe("chat");
    // Booted in plan with no `agent` id: leaving Plan has nowhere honest to go.
    expect(acpBuildMode(noAgent, "plan")).toBeNull();
    // The mutant: excluding only plan. A session that booted in Ask would "leave" Ask by being sent
    // straight back into it, and the chip would flip to Build over a session that never moved.
    expect(acpBuildMode(noAgent, "ask")).toBeNull();
    expect(acpBuildMode(noAgent, null)).toBeNull();
    expect(acpBuildMode(null, "agent")).toBeNull();
  });

  it("finds Cursor's ask mode by the agent's own id, and refuses a name that merely sounds like it", () => {
    expect(acpAskMode(CURSOR)?.id).toBe("ask");
    expect(acpAskMode(CURSOR)?.description).toContain("no edits or command execution");
    expect(acpAskMode([{ id: "chat", name: "Ask" }, { id: "agent", name: "Agent" }])).toBeNull();
    expect(acpAskMode([{ id: "agent", name: "Agent" }, { id: "plan", name: "Plan" }])).toBeNull();
    expect(acpAskMode(null)).toBeNull();
  });

  it("reads the spec URI form of ask, the way Copilot reports plan", () => {
    const uri = "https://agentclientprotocol.com/protocol/session-modes#ask";
    expect(acpWellKnownMode(uri, "ask")).toBe(true);
    expect(acpAskMode([{ id: uri, name: "Ask" }])?.id).toBe(uri);
    // Plan and Ask must never resolve to each other.
    expect(acpWellKnownMode(uri, "plan")).toBe(false);
    expect(acpAskMode([{ id: "plan", name: "Plan" }])).toBeNull();
    expect(acpPlanMode([{ id: "ask", name: "Ask" }])).toBeNull();
  });
});

/**
 * Payloads captured from real `session/new` answers on 2026-09-01 (Plan 18 §2). These are fixtures of
 * observed wire traffic, not of what the spec says — which is the whole point: the spec's `modes` field
 * is deprecated and agents have already split three ways.
 */
/** opencode 1.18.13 — `configOptions` ONLY. No `modes`, no `models`. */
const OPENCODE_SESSION = {
  sessionId: "ses_abc",
  configOptions: [
    { id: "model", category: "model", type: "select", currentValue: "opencode/big-pickle",
      options: [{ value: "opencode/big-pickle", name: "Big Pickle" }, { value: "anthropic/claude-opus-5", name: "Claude Opus 5" }] },
    { id: "mode", category: "mode", type: "select", currentValue: "build",
      options: [{ value: "build" }, { value: "plan" }] },
  ],
};
/** cursor-agent 2026.07.25 — the deprecated shape only. */
const CURSOR_SESSION = {
  sessionId: "ses_cur",
  modes: { currentModeId: "agent", availableModes: [
    { id: "agent", name: "Agent" }, { id: "plan", name: "Plan", description: "Read-only mode" }, { id: "ask", name: "Ask" }] },
  models: { currentModelId: "default[]", availableModels: [
    { modelId: "default[]", name: "Auto" }, { modelId: "composer-2.5[fast=true]", name: "Composer Fast" }] },
};

describe("acpWellKnownMode — bare id or ACP spec URI, never a name (Plan 18 §2)", () => {
  it("matches the bare id and the spec URI form, and nothing else", () => {
    expect(acpWellKnownMode("plan", "plan")).toBe(true);
    expect(acpWellKnownMode("https://agentclientprotocol.com/protocol/session-modes#plan", "plan")).toBe(true);
    expect(acpWellKnownMode("agent", "agent")).toBe(true);
    expect(acpWellKnownMode("https://agentclientprotocol.com/protocol/session-modes#agent", "agent")).toBe(true);
    // Kills a `.endsWith("plan")` or `.includes("plan")` mutation, which would match a mode named by a
    // hostile or merely careless agent — the fuzzy matching acpPlanMode's doc comment refuses.
    expect(acpWellKnownMode("planning", "plan")).toBe(false);
    expect(acpWellKnownMode("https://evil.example.com/#plan", "plan")).toBe(false);
    expect(acpWellKnownMode("plan", "agent")).toBe(false);
  });

  it("lets acpPlanMode and acpBuildMode see URI-shaped ids", () => {
    const uri = (m: string) => `https://agentclientprotocol.com/protocol/session-modes#${m}`;
    const copilot = [{ id: uri("agent"), name: "Agent" }, { id: uri("plan"), name: "Plan" }];
    // Kills reverting the helpers to `m.id === "plan"`, which gives Copilot no Plan chip at all.
    expect(acpPlanMode(copilot)?.id).toBe(uri("plan"));
    expect(acpBuildMode(copilot, null)?.id).toBe(uri("agent"));
    // ...and a boot mode that IS the URI-shaped plan must not be offered as Build.
    expect(acpBuildMode([{ id: uri("plan"), name: "Plan" }], uri("plan"))).toBeNull();
  });
});

describe("parseAcpConfigOptions", () => {
  it("drops entries with no string id rather than repairing them", () => {
    // A config option Realm cannot address is one it must not offer — a repaired id would be written
    // back to the agent and silently rejected.
    const rows = parseAcpConfigOptions([{ category: "mode" }, { id: "", category: "mode" }, { id: "mode", category: "mode" }, "junk", null]);
    expect(rows.map((r) => r.id)).toEqual(["mode"]);
  });

  it("accepts an option as a bare string or an object, and falls back to the value for a missing name", () => {
    const [row] = parseAcpConfigOptions([{ id: "mode", category: "mode", options: ["build", { value: "plan", name: "Plan" }, { name: "no value" }] }]);
    // opencode emits `{"value":"build"}` with no name; the label must be the value, never invented.
    expect(row!.options).toEqual([
      { value: "build", name: null, description: null },
      { value: "plan", name: "Plan", description: null },
    ]);
  });
});

describe("acpSessionConfig — configOptions wins, with the write channel carried alongside", () => {
  it("names Hermes' models as Realm does, and transmits exactly the ids Hermes gave", () => {
    // Hermes' answer as measured 2026-11-30: a `model` config option whose rows are named
    // `Provider · id`, which the picker printed as they came ("Anthropic · claude-haiku-5-5").
    const rows = [
      { value: "auto:anthropic/claude-opus-4.6", name: "Auto · anthropic/claude-opus-4.6" },
      { value: "anthropic:claude-haiku-5-5", name: "Anthropic · claude-haiku-5-5" },
      { value: "openai-codex:gpt-5.6-sol", name: "OpenAI Codex · gpt-5.6-sol" },
    ];
    const hermes = { configOptions: [{ id: "model", category: "model", type: "select", currentValue: rows[0]!.value, options: rows }] };
    const legacy = { models: { currentModelId: rows[0]!.value, availableModels: rows.map((r) => ({ modelId: r.value, name: r.name })) } };
    for (const session of [hermes, legacy]) {
      const cfg = acpSessionConfig(session);
      expect(cfg.models).toEqual([
        { id: "auto:anthropic/claude-opus-4.6", label: "Claude Opus 4.6" },
        { id: "anthropic:claude-haiku-5-5", label: "Claude Haiku 5.5" },
        { id: "openai-codex:gpt-5.6-sol", label: "OpenAI Codex · gpt-5.6-sol" },
      ]);
      expect(cfg.currentModelId).toBe("auto:anthropic/claude-opus-4.6");
    }
  });

  it("reads opencode's configOptions-only answer, which the deprecated fields would miss entirely", () => {
    const cfg = acpSessionConfig(OPENCODE_SESSION);
    // Kills reverting to reading `session.modes`/`session.models`: opencode would get an empty mode
    // list (no Plan chip) and an empty model list (one dead picker row), silently.
    expect(cfg.modes.map((m) => m.id)).toEqual(["build", "plan"]);
    expect(cfg.currentModeId).toBe("build");
    expect(cfg.models.map((m) => m.id)).toEqual(["opencode/big-pickle", "anthropic/claude-opus-5"]);
    expect(cfg.currentModelId).toBe("opencode/big-pickle");
    // The seam: non-null means the write is session/set_config_option with THIS id.
    expect(cfg.modeConfigId).toBe("mode");
    expect(cfg.modelConfigId).toBe("model");
    expect(acpPlanMode(cfg.modes)?.id).toBe("plan");
  });

  it("falls back to the deprecated shape for an agent that only speaks it, and reports NO config id", () => {
    const cfg = acpSessionConfig(CURSOR_SESSION);
    expect(cfg.modes.map((m) => m.id)).toEqual(["agent", "plan", "ask"]);
    expect(cfg.currentModeId).toBe("agent");
    expect(cfg.models.map((m) => m.id)).toEqual(["default[]", "composer-2.5[fast=true]"]);
    expect(cfg.models[0]!.label).toBe("Auto");
    // Kills a mutation that returns a config id unconditionally — Cursor would then be written to via
    // session/set_config_option, which it does not implement, and every mode switch would silently fail.
    expect(cfg.modeConfigId).toBeNull();
    expect(cfg.modelConfigId).toBeNull();
  });

  it("reads an agent's reasoning levels off its thought_level option, and none off the deprecated shape", () => {
    // ACP's own category for "thought/reasoning level" (`SessionConfigOptionCategory`, SDK 0.17.1). The
    // write channel rides with it; Cursor's deprecated shape has no such axis, so its id stays null and
    // nothing is ever written to an agent that never offered a level.
    const cfg = acpSessionConfig({ configOptions: [
      { id: "thought_level", category: "thought_level", type: "select", currentValue: "medium", options: [{ value: "low", name: "Low" }, { value: "medium" }] },
    ] });
    expect(cfg).toMatchObject({ efforts: [{ id: "low", label: "Low" }, { id: "medium", label: "medium" }], currentEffort: "medium", effortConfigId: "thought_level" });
    expect(acpSessionConfig(CURSOR_SESSION)).toMatchObject({ efforts: [], currentEffort: null, effortConfigId: null });
    expect(acpSessionConfig({ configOptions: [{ id: "thought_level", category: "thought_level", type: "boolean", currentValue: "true" }] }).effortConfigId).toBeNull();
  });

  it("prefers configOptions when an agent dual-emits both (Copilot)", () => {
    const both = { ...CURSOR_SESSION, configOptions: OPENCODE_SESSION.configOptions };
    const cfg = acpSessionConfig(both);
    // The spec says clients SHOULD use configOptions when present. Kills a fallback-first mutation,
    // which would read one channel and write on the other.
    expect(cfg.modes.map((m) => m.id)).toEqual(["build", "plan"]);
    expect(cfg.modeConfigId).toBe("mode");
  });

  it("survives a session answer with neither shape, and one that is not an object at all", () => {
    for (const bad of [{ sessionId: "x" }, null, undefined, "nope", 42, []]) {
      const cfg = acpSessionConfig(bad);
      expect(cfg.modes).toEqual([]);
      expect(cfg.models).toEqual([]);
      expect(cfg.modeConfigId).toBeNull();
      expect(cfg.currentModeId).toBeNull();
    }
  });

  it("picks the option the axis is NAMED for when several share its category — fx's provider vs its models", () => {
    /* Measured against fx 0.0.7 on 2026-09-09: it answers `provider` (three subscriptions) and then
       `model` (165 rows), both under `category: "model"`, in that order. The spec's tie-break is
       array order, which is written for a client rendering all of them and choosing placement;
       Realm renders one model axis, so first-wins offered "Vercel AI Gateway" as a model and hid
       every model behind it. The named option wins instead.

       The write channel is the half that would fail silently: with `provider` chosen, pinning a
       model sends `set_config_option {configId: "provider", value: "openai/gpt-5.2"}` — a well
       formed call that sets the wrong thing. */
    const fx = { sessionId: "s", configOptions: [
      { id: "provider", name: "Provider", category: "model", type: "select", currentValue: "gateway",
        options: [{ value: "gateway", name: "Vercel AI Gateway" }, { value: "codex", name: "Codex subscription" }] },
      { id: "model", name: "Model", category: "model", type: "select", currentValue: "zai/glm-5.3-flash",
        options: [{ value: "openai/gpt-5.2" }, { value: "zai/glm-5.3-flash" }] },
    ] };
    const cfg = acpSessionConfig(fx);
    expect(cfg.models.map((m) => m.id)).toEqual(["openai/gpt-5.2", "zai/glm-5.3-flash"]);
    expect(cfg.currentModelId).toBe("zai/glm-5.3-flash");
    expect(cfg.modelConfigId).toBe("model");
  });

  it("still resolves several same-category options by array order when none is named for the axis", () => {
    // The spec's rule, kept everywhere it was actually deciding something: with no `id: "model"` to
    // prefer, the earlier option wins, as "Clients SHOULD use the array ordering to resolve ties".
    const cfg = acpSessionConfig({ configOptions: [
      { id: "llm", category: "model", currentValue: "a", options: [{ value: "a" }] },
      { id: "fallback", category: "model", currentValue: "b", options: [{ value: "b" }] },
    ] });
    expect(cfg.modelConfigId).toBe("llm");
    expect(cfg.models.map((m) => m.id)).toEqual(["a"]);
  });

  it("skips a config option whose category is neither mode nor model", () => {
    const cfg = acpSessionConfig({ configOptions: [{ id: "verbosity", category: "output", options: [{ value: "terse" }] }] });
    expect(cfg.modes).toEqual([]);
    expect(cfg.models).toEqual([]);
  });
});

describe("mid-turn prompts", () => {
  it("resolves anything it does not recognise — including nothing stored — to the rung that interrupts nothing", () => {
    expect(resolveMidTurnMode(undefined)).toBe("queue");
    expect(resolveMidTurnMode(null)).toBe("queue");
    expect(resolveMidTurnMode("yolo")).toBe("queue");
    expect(resolveMidTurnMode(1)).toBe("queue");
    for (const mode of MID_TURN_MODES) expect(resolveMidTurnMode(mode)).toBe(mode);
  });

  it("names the agent, and on an interrupt kind names what the interrupt costs", () => {
    // Codex is the only kind with a mid-turn route, so it is the only one that may promise this.
    expect(steerNote("codex")).toContain("Nothing is interrupted");
    for (const kind of Object.keys(AGENT_MIDTURN_DELIVERY) as (keyof typeof AGENT_MIDTURN_DELIVERY)[]) {
      const note = steerNote(kind);
      expect(note, kind).toContain(AGENT_META[kind].label);
      if (kind === "codex") continue;
      // The two things an interrupt actually takes. A note that said only "may interrupt" would be
      // selling the action without its price.
      expect(note, kind).toContain("aborts the tool call in flight");
      expect(note, kind).toContain("denies any permission prompt waiting");
    }
  });
});

describe("fullAccessAllows", () => {
  const SNIPPET = `node cdp.mjs eval '(()=>$$(".a"))()'`;
  const bash = (input: Record<string, unknown>) => fullAccessAllows("bypassPermissions", { toolName: "Bash", input });

  it("answers a Bash command only in Full access", () => {
    expect(bash({ command: SNIPPET })).toBe(true);
    for (const mode of ["default", "acceptEdits", "plan", "ask", null, undefined]) expect(fullAccessAllows(mode, { toolName: "Bash", input: { command: SNIPPET } }), String(mode)).toBe(false);
  });
  it("leaves a command that names rm to the person, and does not read rm inside a longer word", () => {
    for (const command of ["rm -rf build", "cd /tmp && rm -rf $$(ls)", "find . -name x -exec rm {} +", "docker run --rm img"]) expect(bash({ command }), command).toBe(false);
    expect(bash({ command: `node x.mjs '$$(".form .term")'` })).toBe(true);
  });
  it("leaves every other tool to the person, a question and a plan among them", () => {
    expect([...ASKS_IN_FULL_ACCESS]).toEqual(["AskUserQuestion", "ExitPlanMode"]);
    // Each carries a `command` too, so it is the tool's name that keeps the question.
    for (const toolName of [...ASKS_IN_FULL_ACCESS, "Edit", "Write", "mcp__realm__realm-computer__computer_act"]) expect(fullAccessAllows("bypassPermissions", { toolName, input: { command: SNIPPET } }), toolName).toBe(false);
    expect(fullAccessAllows("bypassPermissions", { toolName: "Bash", input: { command: SNIPPET }, ask: { questions: [] } })).toBe(false);
  });
  it("answers only a call made of the fields a Bash call ordinarily carries", () => {
    expect(bash({ command: SNIPPET, description: "read the page", timeout: 1000, run_in_background: false, dangerouslyDisableSandbox: false })).toBe(true);
    for (const extra of [{ dangerouslyDisableSandbox: true }, { somethingNew: 1 }]) expect(bash({ command: SNIPPET, ...extra }), JSON.stringify(extra)).toBe(false);
    expect(bash({ cmd: SNIPPET })).toBe(false);
  });
  it("logs the start of a long command, not all of it", () => {
    const command = `node x.mjs '$$(".a")' ${"y".repeat(400)} TAIL`;
    const line = fullAccessLogLine({ command }, "the CLI asked");
    expect(line).toBe(`Full access ran a command without asking (the CLI asked): ${command.slice(0, 200)}`);
  });
});

describe("gemini-cli's session/new answer (0.66.0 and 0.68.0, 2026-11-12)", () => {
  // Captured 2026-11-12 from both versions on a scratch home with a placeholder API key (no prompt
  // sent): the legacy `modes` and `models` fields, no `configOptions`.
  const GEMINI = {
    sessionId: "s1",
    modes: {
      availableModes: [
        { id: "default", name: "Default", description: "Prompts for approval" },
        { id: "autoEdit", name: "Auto Edit", description: "Auto-approves edit tools" },
        { id: "yolo", name: "YOLO", description: "Auto-approves all tools" },
        { id: "plan", name: "Plan", description: "Read-only mode" },
      ],
      currentModeId: "default",
    },
    models: {
      availableModels: [
        { modelId: "auto", name: "Auto", description: "Let Gemini CLI decide the best model for the task: gemini-3.1-pro-preview, gemini-3.8-flash" },
        { modelId: "gemini-3.1-pro-preview", name: "gemini-3.1-pro-preview" },
        { modelId: "gemini-3-flash-preview", name: "gemini-3-flash-preview" },
        { modelId: "gemini-2.5-pro", name: "gemini-2.5-pro" },
        { modelId: "gemini-3.8-flash", name: "gemini-3.8-flash" },
        { modelId: "gemini-3.5-flash-lite", name: "gemini-3.5-flash-lite" },
      ],
      currentModelId: "auto",
    },
  };

  it("reads modes and models off the legacy fields, so a model is written with session/set_model", () => {
    const cfg = acpSessionConfig(GEMINI);
    expect(cfg.modes.map((m) => m.id)).toEqual(["default", "autoEdit", "yolo", "plan"]);
    expect(cfg.currentModeId).toBe("default");
    expect(cfg.models.map((m) => m.id)).toEqual(["auto", "gemini-3.1-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    expect(cfg.currentModelId).toBe("auto");
    expect(cfg.modelConfigId).toBeNull();
    expect(cfg.modeConfigId).toBeNull();
  });

  it("maps Plan to `plan`, Build back to `default`, and offers no Ask", () => {
    const { modes } = acpSessionConfig(GEMINI);
    expect(acpPlanMode(modes)?.id).toBe("plan");
    expect(acpBuildMode(modes, "default")?.id).toBe("default");
    expect(acpAskMode(modes)).toBeNull();
    expect(acpPlanMode(modes.filter((m) => m.id !== "plan"))).toBeNull();
  });
});
