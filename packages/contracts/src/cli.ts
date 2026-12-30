import type { AgentKind } from "./entities";

/**
 * How each agent's CLI actually gets onto a machine, structured.
 *
 * `AGENT_CLI_COMMANDS` (presets.ts) already carries the install command as prose for copying. This
 * table carries the same fact in the shape the update checker needs — a method plus the one
 * identifier that method looks a version up by — and `installCommand()` below regenerates that prose
 * from it. `cli.test.ts` asserts the two agree for every kind, so the copyable string and the string
 * Realm would run can never drift apart.
 *
 * `null` means Realm has no install route for the kind and must offer no button: `fake` is compiled
 * in, and any future kind whose install method cannot be established belongs here rather than
 * getting a guessed package name.
 */
export type InstallRoute =
  /** A global npm package. `pkg` is the registry name, which is also its `latest` lookup key. */
  | { method: "npm"; pkg: string }
  /** A Homebrew formula. `formula` is the name, which is also its formulae.brew.sh lookup key. */
  | { method: "brew"; formula: string }
  /**
   * A vendor install script piped into a shell. `command` is verbatim from the vendor's own docs
   * (flag order included — it is not normalized, because the string a user copies should be the
   * string the vendor published). `host` is the domain the script is fetched from, so the UI can
   * name who is about to run code on the machine.
   */
  | { method: "script"; host: string; command: string }
  /**
   * A `uv` tool install. `pkg` is the PyPI name, which is also its lookup key; `python` pins the
   * interpreter when the package demands one.
   *
   * `pip install` is deliberately not the route offered for a Python CLI. A `pip install -g`
   * equivalent does not exist — a bare `pip install` lands in whatever environment happens to be
   * active, which for a user with a project venv open is the wrong one and for a user with none is a
   * system Python that macOS marks externally managed. `uv tool install` is the vendor's own
   * documented route and the only one that puts the CLI on PATH without asking which Python was
   * meant.
   */
  | { method: "uv"; pkg: string; python?: string }
  /**
   * The CLI's OWN updater. `command` is the subcommand it publishes, verbatim.
   *
   * Never an install route — you cannot run `claude update` before there is a claude — so this only
   * ever comes back from `updatePlan`. It outranks every other method when the binary has one,
   * because the vendor's updater knows how that particular copy was laid down and Realm does not:
   * a native install under ~/.local/bin, a Homebrew keg and an npm global all take the same
   * `claude update`, and Realm classifies the first of those as `unknown` and refuses.
   */
  | { method: "self"; command: string }
  /**
   * OpenAI's own Codex package, fetched by Realm itself into a folder Realm owns (`codex-download.ts`).
   * Not a command line at all, so `display` is the words shown in place of one. Never in
   * AGENT_INSTALL_ROUTES: it is what Codex gets on a computer with no npm (`codexInstallRoute`).
   */
  | { method: "download"; host: string; display: string };

/** The channel OpenAI's own installer reads for the newest Codex. Public JSON, nothing about the user. */
export const CODEX_CHANNEL_URL = "https://releases.openai.com/codex/channels/latest";

export const CODEX_DOWNLOAD_ROUTE = { method: "download", host: "openai.com", display: "Download Codex from openai.com" } as const satisfies InstallRoute;

/** The build of OpenAI's Codex package for this computer, or null where OpenAI publishes none Realm can
 *  run (Windows, and any other system or chip). */
export function codexDownloadTarget(platform: string, arch: string): string | null {
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
  if (!cpu) return null;
  if (platform === "darwin") return `${cpu}-apple-darwin`;
  if (platform === "linux") return `${cpu}-unknown-linux-musl`;
  return null;
}

/** The version off the channel document's `tag_name` ("rust-v0.180.0"). Strictly x.y.z: the answer
 *  goes into a URL and a folder name, so anything else is no answer. */
export function parseCodexChannel(body: unknown): string | null {
  const tag = (body as { tag_name?: unknown } | null)?.tag_name;
  if (typeof tag !== "string") return null;
  return /^rust-v(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag)?.[1] ?? null;
}

/**
 * Every kind's route. Each entry's identifier comes from the same source as its
 * `AGENT_CLI_COMMANDS[kind].install` prose — the provider's own install docs — and nothing here is
 * inferred from a binary name.
 */
export const AGENT_INSTALL_ROUTES = {
  claude: { method: "npm", pkg: "@anthropic-ai/claude-code" },
  codex: { method: "npm", pkg: "@openai/codex" },
  "acp:gemini": { method: "npm", pkg: "@google/gemini-cli" },
  "acp:cursor": { method: "script", host: "cursor.com", command: "curl https://cursor.com/install -fsS | bash" },
  "acp:opencode": { method: "npm", pkg: "opencode-ai" },
  "acp:copilot": { method: "npm", pkg: "@github/copilot" },
  "acp:goose": { method: "brew", formula: "block-goose-cli" },
  "acp:qwen": { method: "npm", pkg: "@qwen-code/qwen-code" },
  "acp:grok": { method: "npm", pkg: "@xai-official/grok" },
  "acp:fx": { method: "script", host: "fx.sh", command: "curl -fsSL https://fx.sh/setup.sh | bash" },
  // The ACP server package, not the `dsh` launcher — see AGENT_CLI_COMMANDS for why this install
  // fails today against the published registry.
  "acp:deepseek": { method: "npm", pkg: "@deepseek-ai/dsh-acp-demo" },
  // `--python 3.12` is not a preference: openhands 1.16.0 declares `requires-python == 3.12.*`, so
  // on a machine whose default interpreter is anything else uv resolves nothing without it.
  "acp:openhands": { method: "uv", pkg: "openhands", python: "3.12" },
  // The vendor's own one-liner, verbatim from the README's "Quick Install" (2026-09-09). A script
  // route rather than a uv or pip one even though Hermes is Python: the installer lays down uv, a
  // pinned Python, Node, ripgrep and ffmpeg beside the package, and `uv tool install hermes` would
  // be a different and unsupported install of a subset. Realm's rule is the vendor's route.
  "acp:hermes": { method: "script", host: "hermes-agent.nousresearch.com", command: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash" },
  "acp:antigravity": { method: "script", host: "antigravity.google", command: "curl -fsSL https://antigravity.google/cli/install.sh | bash" },
  fake: null,
} as const satisfies Record<AgentKind, InstallRoute | null>;

/** The command that puts the CLI on the machine, or null when there is no route. */
export function installCommand(route: InstallRoute | null): string | null {
  if (!route) return null;
  if (route.method === "npm") return `npm install -g ${route.pkg}`;
  if (route.method === "brew") return `brew install ${route.formula}`;
  if (route.method === "uv") return `uv tool install${route.python ? ` --python ${route.python}` : ""} ${route.pkg}`;
  // `self` is not an install route and AGENT_INSTALL_ROUTES never holds one; the guard is here so
  // that a caller which passed an update plan by mistake gets nothing rather than `claude update`
  // offered as the way to install claude.
  if (route.method === "self") return null;
  if (route.method === "download") return route.display;
  return route.command;
}

/**
 * The command that moves an installed CLI to `version`, or null when Realm must not offer one.
 *
 * npm installs are pinned to the exact version the check found rather than `@latest`, so the command
 * the user reads before clicking is the command whose outcome the UI just promised — with `@latest`
 * a publish landing between the check and the click would install a version nobody agreed to.
 *
 * Script routes get null: re-running a vendor's install script does update the CLI, but there is no
 * channel to learn what version it would land on (see `updateChannel`), so Realm would be offering
 * an update it cannot claim is one.
 */
export function updateCommand(route: InstallRoute | null, version: string): string | null {
  if (!route) return null;
  // A self-updater takes no version: it resolves "latest" itself, at the moment it runs, and there
  // is no flag on any of the five that pins one. That is also why it does not need `version` to be
  // non-empty — the pinning argument above is an argument about npm, not about updating.
  if (route.method === "self") return route.command;
  // Realm fetches whatever the channel names when it runs, so there is no version to put in words.
  if (route.method === "download") return route.display;
  if (!version) return null;
  if (route.method === "npm") return `npm install -g ${route.pkg}@${version}`;
  if (route.method === "brew") return `brew upgrade ${route.formula}`;
  // Re-installing at the pinned version, not `uv tool upgrade`, for the same reason npm is pinned
  // above: `upgrade` resolves latest when it runs, so the version the user agreed to on the button
  // is not necessarily the one they get. `uv tool install` is idempotent over an existing tool.
  if (route.method === "uv") return `uv tool install${route.python ? ` --python ${route.python}` : ""} ${route.pkg}==${version}`;
  return null;
}

/**
 * Where a route's "what is the newest version" answer comes from, or null when it has none.
 *
 * Both endpoints are public, unauthenticated, single-GET JSON, and neither carries anything about the
 * user — same standing as MODEL_CATALOG_URL.
 */
export function updateChannel(route: InstallRoute | null): { url: string; kind: "npm" | "brew" | "pypi" | "codex" } | null {
  if (!route) return null;
  if (route.method === "download") return { url: CODEX_CHANNEL_URL, kind: "codex" };
  // `@openai%2Fcodex` — the form npm's own registry API documents for a scoped name. Measured
  // 2026-09-05, the registry also answers 200 to the raw slash and to a fully percent-encoded name,
  // so this is a matter of sending the documented URL rather than of the other forms being broken.
  if (route.method === "npm") return { url: `https://registry.npmjs.org/${route.pkg.replace("/", "%2F")}/latest`, kind: "npm" };
  if (route.method === "brew") return { url: `https://formulae.brew.sh/api/formula/${route.formula}.json`, kind: "brew" };
  if (route.method === "uv") return { url: `https://pypi.org/pypi/${route.pkg}/json`, kind: "pypi" };
  return null;
}

/** `{ version }` off a registry `latest` document. Anything else reads as "no answer" rather than
 *  throwing — an update check may never be able to fail its caller. */
export function parseNpmLatest(body: unknown): string | null {
  const v = (body as { version?: unknown } | null)?.version;
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** `versions.stable` off a formulae.brew.sh formula document. Measured 2026-09-05 against the public
 *  API: `versions` is `{ stable: "1.49.0", head: "HEAD", bottle: true }`. `head` is deliberately
 *  ignored — it is the literal string "HEAD", not a version, and `brew install` lands stable. */
export function parseBrewFormula(body: unknown): string | null {
  const v = (body as { versions?: { stable?: unknown } } | null)?.versions?.stable;
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** `info.version` off a PyPI project document. Measured 2026-09-08 against the public JSON API:
 *  `https://pypi.org/pypi/openhands/json` answers `info: { version: "1.16.0", … }`. The releases map
 *  beside it is deliberately ignored — it is keyed by every version ever published, in no order. */
export function parsePypiLatest(body: unknown): string | null {
  const v = (body as { info?: { version?: unknown } } | null)?.info?.version;
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/**
 * The version number inside whatever a `--version` flag printed.
 *
 * Every CLI decorates it differently. Measured 2026-09-05 across five installed CLIs: claude prints
 * `2.1.258 (Claude Code)`, codex `codex-cli 0.146.0`, cursor-agent a calendar version with a commit
 * suffix `2026.07.25-e42b078`, opencode a bare `1.18.13`, fx a bare `0.0.7`. At least one dot is
 * required so a lone digit in a product name (`gpt-5-codex`) is not mistaken for a version; the first
 * match wins, because every observed format puts the version after any name and before any build
 * decoration.
 */
export function parseVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return /\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?/.exec(raw)?.[0] ?? null;
}

const segments = (v: string): number[] => v.split(".").map((s) => Number.parseInt(s, 10) || 0);

/**
 * Orders two release versions: negative when `a` is older, positive when newer, 0 when equal.
 *
 * Hand-rolled rather than reached for from `semver`, which is not a dependency of this repo and would
 * be the wrong tool anyway: two of the five CLIs measured print versions semver rejects outright —
 * cursor-agent's calendar-and-commit `2026.07.25-e42b078` and claude's `2.1.258 (Claude Code)`.
 *
 * Numeric segment compare with missing segments read as 0, so `1.2` and `1.2.0` are the same release.
 * A prerelease suffix orders BELOW the same numbers without one (`1.2.0-rc.1` < `1.2.0`), which is
 * semver's rule and the one that matters here: it stops an installed release candidate from reading
 * as newer than the stable build that superseded it. Two prereleases of the same version compare
 * lexically — good enough, because Realm only ever asks "is the registry strictly ahead of me".
 */
export function compareVersions(a: string, b: string): number {
  const [aCore = "", aPre = ""] = a.split("-", 2);
  const [bCore = "", bPre = ""] = b.split("-", 2);
  const as = segments(aCore);
  const bs = segments(bCore);
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const d = (as[i] ?? 0) - (bs[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (aPre === bPre) return 0;
  if (aPre === "") return 1;
  if (bPre === "") return -1;
  return aPre < bPre ? -1 : 1;
}

/** True only when `latest` is a real version strictly ahead of a real `installed`. An unparseable
 *  version on either side answers false: "we cannot tell" must never render as "update available". */
export function isNewerVersion(installed: string | null | undefined, latest: string | null | undefined): boolean {
  const a = parseVersion(installed);
  const b = parseVersion(latest);
  if (!a || !b) return false;
  return compareVersions(a, b) < 0;
}

/**
 * The oldest `claude` the Agent SDK will run a session on. The SDK sends MCP servers inside the
 * `initialize` request and ends the session when the reply has no `mcp_servers_applied`, which
 * 2.1.326 was the first to send (SDK 0.3.355; 2.1.325 refused, checked Dec 22 2026). Every Realm
 * session passes MCP servers, so an older CLI on PATH fails every turn.
 */
export const CLAUDE_MIN_VERSION = "2.1.326";

/**
 * How the installed binary got onto the machine, as far as its resolved path can prove.
 *
 * `unknown` is the honest majority answer — a downloaded binary, a vendor install script, or a
 * package manager Realm does not classify all land there — and it is not a failure state. It only
 * means Realm will not run an update command for that binary.
 */
export type InstallProvenance = "npm" | "pnpm" | "brew" | "uv" | "realm" | "unknown";

/**
 * The Homebrew formula a kind is published under, where one exists.
 *
 * Separate from `AGENT_INSTALL_ROUTES` because a route is the way Realm INSTALLS a CLI (one canonical
 * choice) and this is a way it may already BE installed. Both `codex` and `claude` ship a formula
 * alongside their npm package, and a user who used `brew install` should be updated with
 * `brew upgrade` — the refusal was correct that npm would leave a second copy, and wrong that the
 * only answer was to do nothing.
 */
const BREW_FORMULA: Partial<Record<AgentKind, string>> = { codex: "codex", claude: "claude-code" };

/**
 * The self-update subcommand each CLI publishes, where it publishes one.
 *
 * Every entry was READ OFF THE INSTALLED BINARY'S OWN `--help` on 2026-09-08, not off a docs page:
 *   claude        `update|upgrade  Check for updates and install if …`
 *   codex         `update          Update Codex to the latest version`
 *   acp:cursor    `update          Update Cursor Agent to the latest version`
 *   acp:opencode  `upgrade [target] upgrade opencode to the latest or a specific version`
 *   acp:fx        `upgrade         Upgrade 𝒇x on the selected release channel`
 * `grok` and `gemini` were probed the same way and have no such command, so they are absent rather
 * than guessed at. `acp:goose`, `acp:qwen`, `acp:copilot` and `acp:deepseek` were not installed on
 * the machine this was measured on and are absent for the same reason: an update command that turns
 * out not to exist fails in front of the user, which is worse than the package route it replaced.
 *
 * Kept apart from AGENT_INSTALL_ROUTES because these are not install routes: `claude update` cannot
 * put claude on a machine, and a kind can have both (claude has an npm route AND its own updater).
 */
const SELF_UPDATE: Partial<Record<AgentKind, string>> = {
  claude: "claude update",
  codex: "codex update",
  "acp:cursor": "cursor-agent update",
  "acp:opencode": "opencode upgrade",
  "acp:fx": "fx upgrade",
  // The one entry here NOT read off an installed binary: Hermes is not on this machine (see
  // AgentKindSchema), and `hermes update` is from its README's own command list — "Update to the
  // latest version". Named rather than left out because the alternative is worse than for the
  // others: its install route is a script, so with no self-updater the row would offer nothing at
  // all, and a `curl | bash` re-run is exactly what `updateCommand` refuses to call an update.
  "acp:hermes": "hermes update",
  // Read off agy 1.5.23's own `--help` (2026-12-03): `update  Update CLI`.
  "acp:antigravity": "agy update",
};

/** Does this kind's CLI update itself? The one question the "is there anything newer" machinery does
 *  not need to have answered — see `updatePlan`. */
export function selfUpdatePlan(kind: AgentKind): InstallRoute | null {
  const command = SELF_UPDATE[kind];
  return command ? { method: "self", command } : null;
}

/**
 * Can Realm run an update for this install, and with what?
 *
 * The rule is match the PROVENANCE, not the route: an npm install updates with npm, a Homebrew one
 * with Homebrew. What this used to do was compare provenance against the canonical route and refuse
 * on any mismatch, which meant a perfectly ordinary `brew install codex` got a permanent "there is a
 * newer version and Realm will not fetch it" — correct about npm, and unhelpful about everything.
 *
 * `unknown` still refuses, and that is not laziness: a binary Realm cannot attribute to a package
 * manager is one where every upgrade command is a guess, and guessing wrong installs a second copy.
 */
export function updatePlan(route: InstallRoute | null, provenance: InstallProvenance, kind: AgentKind): InstallRoute | null {
  // A copy Realm downloaded is updated by downloading again, never by `codex update`: that would ask
  // npm or brew to replace a copy neither of them put there.
  if (provenance === "realm") return kind === "codex" ? CODEX_DOWNLOAD_ROUTE : null;
  // The vendor's own updater first, whatever the provenance says. It is the only method that is
  // right for every way its CLI can have been installed, and the provenance rule below exists
  // precisely because Realm's other methods are not.
  const own = selfUpdatePlan(kind);
  if (own) return own;
  if (provenance === "brew") {
    const formula = route?.method === "brew" ? route.formula : BREW_FORMULA[kind];
    return formula ? { method: "brew", formula } : null;
  }
  if (provenance === "npm" || provenance === "pnpm") return route?.method === "npm" ? route : null;
  if (provenance === "uv") return route?.method === "uv" ? route : null;
  return null;
}

/**
 * Whether Realm may offer to run `route`'s update command against a binary of this provenance.
 *
 * The rule is "do not update what you did not install, by a method that did not install it". Running
 * `npm install -g` against a Homebrew-installed CLI does not upgrade it — it drops a second copy into
 * the npm prefix and whichever comes first on PATH wins, which is a confusing machine and a support
 * problem Realm would have created. npm and pnpm are interchangeable here only in that both put the
 * package under a global `node_modules`; an `npm install -g` over a pnpm global install is still a
 * second copy, so pnpm is refused too.
 */
export function canRunUpdate(route: InstallRoute | null, provenance: InstallProvenance, kind?: AgentKind): boolean {
  // `kind` is optional so existing callers keep compiling; without it the old route-matching rule
  // stands, which is the conservative answer rather than a different one.
  if (kind !== undefined) return updatePlan(route, provenance, kind) !== null;
  if (!route) return false;
  if (route.method === "npm") return provenance === "npm";
  if (route.method === "brew") return provenance === "brew";
  if (route.method === "uv") return provenance === "uv";
  return false;
}

/** Why an update Realm found cannot be applied for the user, in the user's terms. Null when it can. */
export function updateRefusal(route: InstallRoute | null, provenance: InstallProvenance, kind?: AgentKind): string | null {
  if (kind !== undefined && selfUpdatePlan(kind)) return null;
  if (!route || canRunUpdate(route, provenance, kind)) return null;
  if (route.method === "script") return "Realm can't update this one — its installer is a script from the vendor, and re-running it gives no way to confirm which version you'd land on.";
  const want = route.method === "npm" ? "npm" : route.method === "uv" ? "uv" : "Homebrew";
  const have = provenance === "brew" ? "Homebrew" : provenance === "unknown" ? "something other than a package manager Realm recognises" : provenance;
  return `Installed with ${have}, so Realm won't update it with ${want} — that would leave a second copy on your PATH instead of upgrading this one.`;
}

/**
 * One agent CLI's whole situation on this machine, as the Settings engines list and the install card
 * read it.
 *
 * `action` is the only field a button should branch on, and the two are deliberately independent:
 *
 *   - `updateAvailable` true with `action: "none"` — Realm found a newer version and must not apply
 *     it (see `refusal`). Telling the user an update exists and refusing to run it is more useful
 *     than hiding either half.
 *   - `updateAvailable` false with `action: "update"` — the CLI ships its own updater, which resolves
 *     latest at the moment it runs, from a channel Realm may not watch (for cursor-agent, the only
 *     channel there is). Nothing newer is KNOWN, which is not the same as up to date. The button is
 *     offered; it must not be labelled as though an update were waiting.
 */
export type CliStatus = {
  kind: AgentKind;
  installed: boolean;
  /** Raw, exactly as the CLI printed it — `parseVersion` is for comparing, not for showing. */
  version: string | null;
  /** The PATH entry the binary was found at, null when it is not installed or was not resolved. */
  binPath: string | null;
  /** Claude only: the copy Realm runs is the one it carries (the Agent SDK's), which is on no PATH,
   *  so no `claude` command a person could type reaches it. */
  bundled?: boolean;
  /** Claude only: the `claude` on PATH that Realm passed over for its own copy because it is older
   *  than CLAUDE_MIN_VERSION, with the command that updates it (null when Realm cannot tell how it
   *  was installed). Absent whenever nothing was passed over. */
  skipped?: { binPath: string; version: string; command: string | null };
  provenance: InstallProvenance;
  /** Newest published version, null when the CLI is absent, has no channel, or the lookup failed. */
  latest: string | null;
  updateAvailable: boolean;
  action: "install" | "update" | "none";
  /** The exact command `action` would run, shown before it runs. Null when `action` is `"none"`. */
  command: string | null;
  /** Why an available update is not offered as a button. Null whenever there is nothing to explain. */
  refusal: string | null;
};

/** A running install or update, answered the moment it starts. `command` is the exact string that is
 *  now running, echoed back so a caller can prove the command it showed is the command it got. */
export type CliJobStart = { id: string; kind: AgentKind; action: "install" | "update"; command: string };

/** One chunk of a running job's output, stdout and stderr interleaved in the order they arrived. */
export type CliJobOutput = { id: string; kind: AgentKind; chunk: string };

/** A finished job. `ok` is the only field a UI should branch on; `code` and `error` are what it
 *  shows. By the time this arrives the probe and version check have already been re-run, so a client
 *  that refetches on it reads the machine as it is now. */
export type CliJobEnd = { id: string; kind: AgentKind; ok: boolean; code: number | null; error: string | null };
