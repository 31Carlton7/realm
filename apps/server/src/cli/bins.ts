import type { AgentKind } from "@realm/contracts";

/**
 * The binary each agent kind runs as, and the environment variable that repoints it.
 *
 * `defaultAdapters()` reads its ACP specs' `bin` from here rather than restating them, so pointing an
 * adapter at a stub binary points the CLI manager's provenance lookup at the same one. Claude and
 * Codex resolve their own defaults inside their probes (`probeClaude`, `probeCodex`) from the same two
 * env vars; `provenance.test.ts` pins those names by proving an override moves both. The first run's
 * sign-in (`agents/signin-service.ts`) resolves through here too, so an override reaches every place
 * that would run the CLI — a live check's stub included.
 *
 * Claude's default has a step this table cannot hold: with no override and no `claude` on PATH, the
 * probe falls back to the copy the Agent SDK carries inside Realm (`bundledClaude`). That copy is on no
 * PATH, which is how `CliService` tells it apart.
 *
 * `fake` is null: the scripted dev adapter is compiled in and has no binary to find.
 */
const AGENT_BINS = {
  claude: { env: "REALM_CLAUDE_BIN", bin: "claude" },
  codex: { env: "REALM_CODEX_BIN", bin: "codex" },
  "acp:cursor": { env: "REALM_CURSOR_BIN", bin: "cursor-agent" },
  "acp:gemini": { env: "REALM_GEMINI_BIN", bin: "gemini" },
  "acp:opencode": { env: "REALM_OPENCODE_BIN", bin: "opencode" },
  "acp:copilot": { env: "REALM_COPILOT_BIN", bin: "copilot" },
  "acp:goose": { env: "REALM_GOOSE_BIN", bin: "goose" },
  "acp:qwen": { env: "REALM_QWEN_BIN", bin: "qwen" },
  "acp:grok": { env: "REALM_GROK_BIN", bin: "grok" },
  "acp:fx": { env: "REALM_FX_BIN", bin: "fx" },
  "acp:deepseek": { env: "REALM_DEEPSEEK_BIN", bin: "dsh-acp-demo" },
  // `openhands`, not the `openhands-acp` console script uv also installs: that second entry point is
  // broken in 1.16.0 (`ModuleNotFoundError: No module named 'openhands_cli.acp'`, measured), while
  // the `acp` SUBCOMMAND of the main binary is the one the vendor documents and the one that works.
  "acp:openhands": { env: "REALM_OPENHANDS_BIN", bin: "openhands" },
  // `hermes`, not the `hermes-acp` launcher its ACP extra also installs: the vendor documents the
  // two as equivalent entry points and names `hermes` with args `["acp"]` as the fallback any host
  // should configure, so the main binary is what Realm spawns and what its provenance lookup finds.
  "acp:hermes": { env: "REALM_HERMES_BIN", bin: "hermes" },
  // Its installer puts `agy` in ~/.local/bin, which the app's login-shell PATH already carries.
  "acp:antigravity": { env: "REALM_ANTIGRAVITY_BIN", bin: "agy" },
  fake: null,
} as const satisfies Record<AgentKind, { env: string; bin: string } | null>;

/** Every kind that runs a binary at all — which is every kind but the compiled-in `fake`. The
 *  overload exists so an adapter spec, whose `bin` is a plain string, does not have to widen it. */
type BinnedKind = Exclude<AgentKind, "fake">;

/** What Realm would spawn for `kind` right now, override included. Null only for `fake`. */
export function agentBin(kind: BinnedKind, env?: NodeJS.ProcessEnv): string;
export function agentBin(kind: AgentKind, env?: NodeJS.ProcessEnv): string | null;
export function agentBin(kind: AgentKind, env: NodeJS.ProcessEnv = process.env): string | null {
  const entry = AGENT_BINS[kind];
  if (!entry) return null;
  const override = env[entry.env];
  return override && override.trim() !== "" ? override : entry.bin;
}
