import { z } from "zod";
import { LayoutSchema } from "./layout";
import { SpaceGroupsSchema } from "./groups";
import { IdSchema } from "./ids";
export { IdSchema } from "./ids";

/** Every persisted row carries these two. Exported so a schema that lives in its own file — a
 *  machine's, whose source, status and actions are far more than an entity's worth of contract —
 *  still ages with the rest rather than inlining its own pair. */
export const Timestamps = { createdAt: z.number().int(), updatedAt: z.number().int() };
export const HexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, "expected #rrggbb");

export const ProfileSchema = z.object({
  id: IdSchema, name: z.string().min(1), icon: z.string(), color: z.string(),
  sortOrder: z.number().int(),
  /** The Electron session partition this profile's browser panes use — its own cookie jar, site data
   *  and cache. Fixed when the profile is made and never edited: the first profile of a home keeps
   *  `persist:browser`, the jar every pane shared before profiles were separate, so the sign-ins made
   *  then survive; every other profile has `persist:browser-<id>`. Reordering profiles must not move
   *  anybody's cookies, which is why this is stored rather than derived from the order. */
  browserPartition: z.string(),
  ...Timestamps,
});
export type Profile = z.infer<typeof ProfileSchema>;

export const SpaceSchema = z.object({
  id: IdSchema, profileId: IdSchema, name: z.string().min(1), icon: z.string(), color: HexColorSchema,
  sortOrder: z.number().int(), folderPath: z.string(),
  /** The space's pane groups — several named split arrangements, one of them active. Nullable only
   *  for the same reason `layout` is: a space nobody has opened yet has never had one written. */
  groups: SpaceGroupsSchema.nullable(),
  /** DERIVED, never stored independently: the active group's layout. Kept on Space so every reader
   *  that only ever wanted "what is on screen" (the sidebar glyph, the pane host) is unchanged by
   *  groups existing. Writing it (`spaces.setLayout`) replaces the ACTIVE group's layout. */
  layout: LayoutSchema.nullable(), activeItemId: IdSchema.nullable(), ...Timestamps,
});
export type Space = z.infer<typeof SpaceSchema>;

/**
 * A user-generated (AI-prompted) or uploaded icon, saved once per profile and reusable by any space
 * under it (Space icon picker's "Generated"/"Uploaded" sections) — `Space.icon = "asset:" + id`
 * (`parseSpaceIcon`, presets.ts) points at one of these. `dataText` is a base64 data URL for an
 * uploaded raster image, or raw sanitized SVG markup for a generated icon (`mime` disambiguates).
 */
export const IconAssetKindSchema = z.enum(["image", "generated"]);
export type IconAssetKind = z.infer<typeof IconAssetKindSchema>;
export const IconAssetSchema = z.object({
  id: IdSchema, profileId: IdSchema, kind: IconAssetKindSchema, mime: z.string(), dataText: z.string(),
  /** The description that produced it — null for uploads. */
  prompt: z.string().nullable(), createdAt: z.number().int(),
});
export type IconAsset = z.infer<typeof IconAssetSchema>;

export const ProjectSchema = z.object({
  id: IdSchema, spaceId: IdSchema, name: z.string().min(1), rootPath: z.string(),
  defaultBranch: z.string().default("main"), ...Timestamps,
});
export type Project = z.infer<typeof ProjectSchema>;

/** `diff` (Plan 7 W3) is the one kind whose `refId` is not a session or terminal — it is an
 *  ENVIRONMENT id: a diff is a view of a checkout, and several sessions may share one.
 *  `space-page` (Plan 12 W3) follows that precedent: its `refId` is the SPACE id itself — the pane is
 *  the space's own page (General/Memory/Skills/Connections/Sessions/History), one per space.
 *  `documents` (Plan 17 W1) takes the `diff` route for the same reason: a document workspace is a view
 *  of a CHECKOUT, so several sessions sharing an environment share its documents. Its `refId` is a
 *  `document_workspaces` row id, and that row carries the environment.
 *  `machine` (Plan 25 W3) sits beside `browser` because it is its sibling: a live remote surface with
 *  a durable row behind it, whose `refId` is a `machines` row id. Deliberately NOT the reserved
 *  `simulator`, which `Icon.tsx` maps to a phone and which `device-ax.ts` speaks about specifically.
 *  A machine is not a phone.
 *  `agents` (v2) is a session's Agents tab — its sub-agents and the composer that hands work out. Its
 *  `refId` is the SESSION's id, because the tab is a view of that one session; the session's own
 *  item is still the one `findByRefId` answers for the id (`ItemsStore` skips this kind), so nothing
 *  that looks a session's item up can be handed its tab instead.
 *  `app-view` (v2) is a view an MCP server drew for one tool call (MCP Apps), opened as a tab of its
 *  session's side pane. Its `refId` is the VIEW's id — an `app_views` row, which names the session.
 *  `computer` (Teams v2) is a teammate's computer: where it works, its state, and the sessions it
 *  started, as a tab of its home session's side pane. Its `refId` is the TEAMMATE's id, never the home
 *  session's, so `findByRefId` on a session id can never be handed this tab.
 *  `viewer` is the App pane: a quiet app Realm launched, shown as a picture (`viewer.ts`). Its `refId`
 *  is the pane's own, since the app it shows lives only as long as its process does. */
export const ItemKindSchema = z.enum(["session", "terminal", "browser", "machine", "simulator", "artifact", "context", "diff", "documents", "agents", "outputs", "app-view", "space-page", "library-page", "connections-page", "code-review-page", "settings-page", "profile-page", "schedules-page", "you-page", "review", "computer", "viewer", "pull-request"]);
export type ItemKind = z.infer<typeof ItemKindSchema>;

/**
 * Sentinel refIds for the sidebar's destination pages (Plan 12 W4: `library-page`, `connections-page`).
 *
 * These pages are identified by their KIND — there is no space, session or environment row behind them —
 * but every item must carry a refId and the RPC validates it as an id, so each page kind gets one
 * well-known ULID. They are valid per `IdSchema` yet unmintable by `newId()`: their timestamp component
 * is all zeros (1970), which a ULID generated today can never carry.
 *
 * One page item per SPACE, not per app: an item lives in a space's layout, and that `spaceId` is the
 * vantage the page's scope groups ("This space" / "From <profile>" / "Everywhere") are computed from.
 */
export const PAGE_REF_IDS = {
  "library-page": "00000000000000000000000001",
  "connections-page": "00000000000000000000000002",
  "settings-page": "00000000000000000000000004",
  // Plan 14 W2. The page shows the VANTAGE space's profile — the profile is derived live from
  // `item.spaceId`, never stored in the item, so a space moved between profiles moves its page's
  // subject with it (and a page can never keep editing a profile its space has left).
  "profile-page": "00000000000000000000000005",
  // Scheduled tasks. Space-scoped like the rest: a schedule names the space its runs are created in,
  // so the page's vantage is the space its item lives in.
  "schedules-page": "00000000000000000000000006",
  // …07 was a page since removed. Not reused: a home from before pages were overlays may still hold
  // rows carrying it, and a sentinel is only a sentinel while it names one page.
  /** The person, not a space or a profile: your name and picture, the figures every session adds
   *  up to, and the rhythm of the days you used Realm. Read from every space, so the vantage space
   *  an overlay carries is only where it was opened from. */
  "you-page": "00000000000000000000000008",
  /** Pull requests on GitHub, through the person's own `gh` (v2) — the rail's place where
   *  Notifications was. Its own sentinel rather than the retired page's …003: a row an older build
   *  left under that id is pruned as a page item, and must not come back as this one. */
  "code-review-page": "00000000000000000000000009",
} as const;
export type DestinationPageKind = keyof typeof PAGE_REF_IDS;

export const ItemSchema = z.object({
  id: IdSchema, spaceId: IdSchema, kind: ItemKindSchema, title: z.string(),
  sortOrder: z.number().int(), pinned: z.boolean(),
  /**
   * Shelved: the row keeps existing but leaves the space list, the pinned grid and the command
   * palette, and shows only in the sidebar's "Archived" section (where unarchiving it is one click).
   *
   * `pinned`'s exact opposite, and deliberately the same shape — a flag on the ITEM, not on the
   * session — because the thing being put away is the sidebar row, and `items.list` is the one query
   * every listing already goes through. Only session rows are offered the gesture today (archiving a
   * destination page or a session-owned terminal means nothing), but nothing in the column is
   * session-specific, so widening it is a UI change alone.
   */
  archived: z.boolean(), refId: IdSchema,
  /** A browser's page icon (`isFaviconDataUrl`), read from its `browsers` row, so every place that
   *  draws the item — a tab, a sidebar row, a pane bar — can draw the page's own mark. Absent for
   *  every other kind, and for a browser whose page has offered none: both draw the kind's glyph. */
  favicon: z.string().optional(),
  /** The sidebar section a session is filed under (`items.setSection`), named by the person; absent or
   *  null for the plain list. A section is only its name on the items in it, as a teammate's group is,
   *  so it goes away when the last session leaves it. Kept while the row is pinned or archived. */
  section: z.string().nullable().optional(),
  ...Timestamps,
});
export type Item = z.infer<typeof ItemSchema>;

/** A section's name as a person types it: trimmed, and no longer than a teammate group's. */
export const SECTION_NAME_MAX = 60;
export const SectionNameSchema = z.string().trim().min(1).max(SECTION_NAME_MAX);

/**
 * The largest favicon Realm keeps, in bytes. A favicon is a 16 or 32px picture: twenty popular sites
 * measured from 549 bytes (x.com) to 31KB (Notion's five-size ICO). Bounded at all because it rides on
 * every item list the sidebar draws, and an "icon" past this is a full-size image no tab has a use for.
 */
export const FAVICON_MAX_BYTES = 32 * 1024;
/** What a favicon may be: the formats main recognises by their own bytes (browser-host.ts). */
export const FAVICON_TYPES = ["image/png", "image/x-icon", "image/gif", "image/jpeg", "image/webp", "image/svg+xml"] as const;

/**
 * Is this a favicon as Realm keeps one: the picture itself, base64 in a `data:` URL of one of
 * `FAVICON_TYPES`, no bigger than `FAVICON_MAX_BYTES`. Never the address it came from — main fetched it
 * on the pane's own session, so drawing it makes no request from the window (whose CSP admits no
 * remote image), and a restored tab draws it before its page has loaded again.
 */
export function isFaviconDataUrl(s: string): boolean {
  const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(s);
  if (!m || m[2] === "" || !(FAVICON_TYPES as readonly string[]).includes(m[1]!)) return false;
  return m[2]!.length <= Math.ceil(FAVICON_MAX_BYTES / 3) * 4;
}

/**
 * A browser pane's persisted half (Plan 11 W1). The row carries only what a restart needs — the last
 * committed `url`, its page `title` and its `favicon` (`isFaviconDataUrl`, '' when none is known); the
 * live `WebContentsView` (history, session state beyond the `persist:browser` partition's own disk
 * cache) belongs to Electron main and dies with the pane.
 * `url: ""` = never navigated (the pane opens on its empty state, not about:blank).
 * `incognito` = an incognito tab: its page lives in an in-memory jar main keeps, and its row holds no
 * url, title or favicon, only its place in the layout until the next launch deletes it.
 */
export const BrowserSchema = z.object({
  id: IdSchema, spaceId: IdSchema, url: z.string(), title: z.string(), favicon: z.string(), incognito: z.boolean(), ...Timestamps,
});
export type Browser = z.infer<typeof BrowserSchema>;

/**
 * A page a profile's browser panes have shown (Plan 26 W7c) — what the address field suggests. Per
 * profile and keyed on the address, so `visits` is how often and `lastVisitAt` how recently: the two
 * things a suggestion is ranked by, in that order. `favicon` is the icon the page last showed, as the
 * `browsers` row keeps one ('' when none was seen).
 */
export const BrowserHistoryPageSchema = z.object({
  url: z.string(), title: z.string(), visits: z.number().int().positive(), lastVisitAt: z.number().int(), favicon: z.string(),
});
export type BrowserHistoryPage = z.infer<typeof BrowserHistoryPageSchema>;

/**
 * A document workspace's persisted half (Plan 17 W1) — the tab strip, so a restart reopens what was
 * open. Modelled on `BrowserSchema`: the row carries only what a restart needs, and everything live
 * (buffer text, dirty state, undo history, cursor) belongs to the renderer and dies with the pane.
 *
 * `openPaths` are RELATIVE to the environment's root, never absolute. Three reasons, in order of how
 * badly each bites: a worktree that moves on disk keeps its tabs; the DB never accrues absolute paths
 * carrying the user's home directory; and a relative path is the only shape that can be range-checked
 * for containment when it comes back in over RPC (see `resolveInRoot`) — an absolute path arriving
 * from a client is indistinguishable from an escape attempt.
 *
 * `activePath` must be a member of `openPaths` or null, enforced server-side rather than trusted from
 * the client: a stale active tab renders as an empty pane with no obvious way back.
 */
export const DocumentWorkspaceSchema = z.object({
  id: IdSchema, spaceId: IdSchema, environmentId: IdSchema,
  openPaths: z.array(z.string()), activePath: z.string().nullable(),
  /** The tabs pinned before the Library's divider, each a member of `openPaths`, in pin order. */
  pinnedPaths: z.array(z.string()).optional(), ...Timestamps,
});
export type DocumentWorkspace = z.infer<typeof DocumentWorkspaceSchema>;

/** What `documents.list` returns for the pane's file picker: one entry per child of a directory. */
export const DocumentEntrySchema = z.object({
  /** Relative to the environment root, `/`-separated — the same shape `openPaths` uses. */
  path: z.string(), name: z.string(), isDir: z.boolean(),
  /** Bytes; 0 for directories. The picker greys out files past the editable ceiling. */
  size: z.number().int(),
});
export type DocumentEntry = z.infer<typeof DocumentEntrySchema>;

/**
 * The four editors' file types, decided by extension (Plan 17). `unsupported` is a real member, not an
 * error case: the picker still lists such a file and the pane shows a clear "not editable here" state
 * rather than opening an empty text buffer over a binary.
 *
 * `html` and `pdf` (Plan 22) are PREVIEW kinds, not editors: an `.html` file is an interactive study
 * guide rendered in a sandboxed frame (with a Source view behind it), a `.pdf` is a problem set or a
 * slide deck shown read-only beside the session working on it. Neither goes through the Markdown or
 * sheet models.
 *
 * `code` is the plain-text lane: a source file opened to be EDITED rather than rendered. It is its
 * own member and not a flavour of `doc` because the two disagree about every decision downstream —
 * `doc` is rich text through tiptap, where a stray newline is a paragraph and the bytes on disk are
 * the editor's business; `code` is bytes, exactly, and an editor that reflows them has corrupted a
 * file. Widening the enum is safe: `agent_kind`-style, no persisted row re-parses.
 *
 * `video` is a movie played in Realm's own player, never read as bytes and never handed to the OS.
 *
 * `notebook` is a Jupyter `.ipynb`, read as cells and outputs rather than as the JSON it is stored in.
 */
export const DocumentKindSchema = z.enum(["doc", "sheet", "slides", "latex", "html", "pdf", "preview", "code", "video", "notebook", "board", "unsupported"]);
export type DocumentKind = z.infer<typeof DocumentKindSchema>;

/**
 * Where work happens, split out of Session (Plan 7 W1) so that several sessions can share one checkout
 * and W2 has somewhere to hang a worktree, a branch and a port block.
 *
 * - `primary`  — the space's own folder. Exactly one per space; Realm never removes it.
 * - `checkout` — an existing working copy Realm did not create (a project root). The record can be
 *                forgotten; the directory is the user's and is never touched.
 * - `worktree` — a `git worktree` Realm created and may remove, with W2's dirty/unpushed prompts.
 */
export const EnvironmentKindSchema = z.enum(["primary", "checkout", "worktree"]);
export type EnvironmentKind = z.infer<typeof EnvironmentKindSchema>;

export const EnvironmentSchema = z.object({
  id: IdSchema, spaceId: IdSchema,
  /** Absolute checkout path. Authoritative: `Session.cwd` is read off this. */
  path: z.string(),
  /** Null until something has actually asked git — W1 never populates it. */
  branch: z.string().nullable(),
  kind: EnvironmentKindSchema,
  /** First port of the environment's reserved block (W2). Always null in W1. */
  portBlockStart: z.number().int().nullable(),
  ...Timestamps,
});
export type Environment = z.infer<typeof EnvironmentSchema>;

/**
 * Why a checkpoint exists (Plan 7 W4).
 *
 * - `turn`        — taken automatically just BEFORE a message reaches the agent. Restoring it undoes
 *                   that turn and everything after it, which is what "go back to before I asked for
 *                   this" means.
 * - `pre-restore` — the state a restore was about to overwrite, captured by the restore itself. This
 *                   is what makes an accidental restore undoable, and it is the one kind retention
 *                   protects from pruning.
 * - `manual`      — the user asked for one.
 */
export const CheckpointKindSchema = z.enum(["turn", "pre-restore", "manual", "design"]);
export type CheckpointKind = z.infer<typeof CheckpointKindSchema>;

/**
 * One captured workspace state. The `ref` is the only thing keeping the objects alive; the row is
 * the index over them. Delete the row without the ref and the objects leak; delete the ref without
 * the row and `restore` finds nothing — which is why `CheckpointService` only ever does both.
 */
export const CheckpointSchema = z.object({
  id: IdSchema,
  environmentId: IdSchema,
  /** The session whose turn produced it, or null for a checkpoint taken outside any session. */
  sessionId: IdSchema.nullable(),
  kind: CheckpointKindSchema,
  /** One line naming the turn — the first line of the user's message, or why the checkpoint was taken. */
  label: z.string(),
  /** `refs/realm/checkpoints/<environmentId>/<id>`. Invisible to `git branch`, `git log` and `git status`. */
  ref: z.string(),
  /** The captured state. A design checkpoint’s ref also pins the edit’s after state. */
  commitSha: z.string(),
  /** Commit HEAD was on; null in a repository with no commits yet. */
  headSha: z.string().nullable(),
  /** The branch ref HEAD was on, or null when detached. Restore will not move a HEAD that has left it. */
  headRef: z.string().nullable(),
  /**
   * Realm's own transcript position when this was captured: the `seq` of the newest stored session
   * event at that moment. Null for a checkpoint taken outside any session, and for every row written
   * before conversation rewind existed — which is the honest answer for those, not a zero. A restore
   * truncates the transcript to this seq, so a row without one restores files only.
   *
   * `.default(null)` rather than a bare `.nullable()` so that a row written by an older build — which
   * has no such column at all — still parses. The alternative, a required field, would turn every
   * pre-existing checkpoint into a parse error on the first read after upgrade.
   */
  sessionSeq: z.number().int().nullable().default(null),
  /**
   * Where the PROVIDER's conversation stood, in whatever form that provider's adapter can later hand
   * back to it. Opaque here on purpose: only the adapter that wrote it may interpret it, because the
   * shape is the provider's and not Realm's (Claude stores a chain-entry UUID; another agent that
   * gains a truncating resume will store something else entirely). Null when the session's agent
   * cannot be rewound at all — see `AGENT_CONVERSATION_REWIND`. Defaulted for the same
   * older-row reason as `sessionSeq` above.
   */
  providerCursor: z.string().nullable().default(null),
  createdAt: z.number().int(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

/**
 * Every agent Realm can run. `acp:*` members all ride the ONE generic `AcpAdapter` — the prefix is a
 * promise about the protocol, not just a naming habit, and a kind without it needs its own adapter.
 *
 * Widening only: a new member is a compile error in each of the exhaustive `Record<AgentKind, …>`
 * tables (13 of them) and nothing else. `agent_kind TEXT NOT NULL` carries no CHECK constraint and the
 * read path never re-parses, so no persisted row can start failing.
 */
export const AgentKindSchema = z.enum([
  "claude", "codex", "acp:gemini", "acp:cursor",
  // Plan 18: every one of these answered a live ACP `initialize` on 2026-09-01 (see the plan's table).
  "acp:opencode", "acp:copilot", "acp:goose", "acp:qwen", "acp:grok", "acp:fx",
  // DeepSeek Harness (`dsh`), added 2026-09-03. It is NOT in the ACP registry — it ships its own ACP
  // bundle (`@deepseek-ai/dsh-acp`, runnable as `@deepseek-ai/dsh-acp-demo`), which is why Plan 18's
  // registry sweep did not find it. Registered like any other ACP kind, but deliberately reduced:
  // its server is automation-only (see AGENT_NOTES), so Realm shows a turn's answer whole rather
  // than streaming it. Better a harness that says what it cannot do than one that is missing.
  "acp:deepseek",
  // OpenHands, added 2026-09-08. In the ACP registry and a good citizen on the wire — its
  // `initialize` (measured, 1.16.0) answers protocolVersion 1, `loadSession: true`, and
  // `mcpCapabilities {http: true, sse: true}`, so Realm's gateway entry reaches it unmodified.
  // Registered despite its CLI being in maintenance-only (see AGENT_NOTES): the ACP server it
  // publishes works today, and the successor the vendor points at — Agent Canvas — is an ACP
  // CLIENT, a peer of Realm rather than an agent Realm could host.
  "acp:openhands",
  // Hermes Agent (Nous Research), added 2026-09-09 — and the first kind here registered from the
  // vendor's DOCUMENTATION rather than from a live handshake, because the CLI is not on this
  // machine and its ACP mode is a separate install step (`uv pip install -e '.[acp]'` inside the
  // install checkout) that Realm has no business performing on someone's behalf. Every entry it
  // gets below cites the doc it came from and nothing is inferred; what that buys is that the day a
  // user runs the installer, the harness works with no code change, and until then the probe says
  // "not installed" and the picker says how to fix it. What it costs is that the wire behaviour is
  // unverified — so if a table here is wrong, it is wrong in the direction of a capability Realm
  // offers and the agent refuses, which is why `AGENT_NOTES` says the ACP extra out loud.
  "acp:hermes",
  // Antigravity (`agy`), added 2026-12-03: Google's successor to the Gemini CLI for personal Google
  // AI plans. `agy acp` (1.5.23) answered `initialize`, `session/new` and a full prompt turn live.
  "acp:antigravity",
  "fake",
]);
export type AgentKind = z.infer<typeof AgentKindSchema>;

/** A project on another computer, as its own server lists it. `environmentId` names a checkout of it
 *  there, or is null for the project's own folder. */
export const HostProjectSchema = z.object({ id: IdSchema, name: z.string().min(1), path: z.string(), environmentId: IdSchema.nullable().default(null) });
export type HostProject = z.infer<typeof HostProjectSchema>;

/**
 * How a session came to exist when something other than the user's own click created it (Plan 13 W1)
 * — the seam W2's Tasks lens filters on. `agent_run`/`browser_agent_run` are the two delegation
 * tools; `user-dispatch` is W2's ⌘⇧↩ composer gesture (the one origin with no parent agent);
 * `review` is W3's reviewer recipe (the diff pane's "Request review" or the `agent_review` tool —
 * `sessionId` is the requesting session for the tool path, null for the user's click); `fork` is
 * Plan 16 W3's "Fork from here" — `sessionId` is the ANCESTOR session the fork carried context from,
 * which that fork leaves byte-untouched; `import` is a transcript carried in from an agent CLI's own
 * store (`ImportService`), whose `sessionId` is null because nothing dispatched it — it already
 * existed; `session_open` is a session an agent opened beside itself for the USER to work in
 * (`realm-workspace`'s tool) — `sessionId` is that agent's, and the session is nobody's child: it has
 * a pane and a row of its own, and reports to no one; `side_chat` is a session opened beside another in
 * that session's own checkout, in Plan, carrying its conversation so far (`ForkService.sideChat`). A session the user created normally has no dispatch origin at all (`dispatchedBy: null`), which is why this is
 * nullable rather than having a "user" member: absence IS the ordinary case, and no backfill invents
 * one.
 */
export const DispatchKindSchema = z.enum(["agent_run", "browser_agent_run", "user-dispatch", "review", "fork", "import", "run", "session_open", "side_chat"]);
export type DispatchKind = z.infer<typeof DispatchKindSchema>;
export const DispatchedBySchema = z.object({
  /** The delegating session, or null for an origin with no parent agent (`user-dispatch`). */
  sessionId: IdSchema.nullable(),
  kind: DispatchKindSchema,
});
export type DispatchedBy = z.infer<typeof DispatchedBySchema>;
/** Where a fork or side chat came from: the source session, and how far its transcript had got. */
export const ForkedFromSchema = z.object({ sessionId: IdSchema, seq: z.number().int() });
export type ForkedFrom = z.infer<typeof ForkedFromSchema>;
/** `moving`: the session is being moved to another place to run (`session-move.ts`). Its engine is
 *  stopped and messages wait until the move commits or fails. */
/** `Session.host` for the Mac this server runs on. */
export const LOCAL_HOST = "local";
export const SessionStatusSchema = z.enum(["idle", "running", "waiting_permission", "error", "ended", "moving"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;
export const SessionSchema = z.object({
  id: IdSchema, spaceId: IdSchema, projectId: IdSchema.nullable(), agentKind: AgentKindSchema,
  model: z.string().nullable(), effort: z.string().nullable(), permissionMode: z.string(),
  /**
   * Fast mode: the user has ASKED for the quicker path on this session.
   *
   * A request, never a report. Whether it is actually serving is the harness's answer and arrives on
   * the `usage` event (`fastMode`) — a plan that does not include it, a model that cannot run it, or
   * a rate-limit cooldown all leave this `true` and that `off`. The UI must read the second one to
   * say what is happening, or it will show a switch that claims something the agent is not doing.
   */
  fastMode: z.boolean(),
  /** The environment this session runs in. Several sessions may share one. */
  environmentId: IdSchema,
  /** Derived from the environment's `path`, not stored on the session — read-only for every consumer. */
  cwd: z.string(), status: SessionStatusSchema, providerSessionId: z.string().nullable(),
  title: z.string(), lastEventSeq: z.number().int(),
  /**
   * How far this user has READ the transcript, against `lastEventSeq`'s how far it has been WRITTEN.
   *
   * The gap between the two is the only thing that can answer "what is new since I was last here",
   * and with a daemon that keeps working while the app is closed that gap is no longer a few seconds
   * — it is however long you were away.
   *
   * 0 means never opened, which is a claim about the future rather than the past: the first open
   * stamps it, and until then the rules that read it draw nothing rather than declaring a whole
   * transcript unread.
   */
  seenSeq: z.number().int(),
  /** The item of the session's own terminal side panel, once it has been opened at least once (W4).
   *  That item is hidden from every item listing — the terminal belongs to the session, not the space. */
  terminalItemId: IdSchema.nullable(),
  /** Set when a delegation tool (or W2's dispatch gesture) created this session; null for every
   *  session the user created themselves. Recorded at creation, never rewritten. */
  dispatchedBy: DispatchedBySchema.nullable(),
  /** Set on a fork made from the session as it was (`forkNow`) and on a side chat; null otherwise,
   *  and on a fork from a checkpoint, whose source `dispatchedBy` names. */
  forkedFrom: ForkedFromSchema.nullable().optional(),
  /** The teammate (teammates.ts) this session belongs to: its home session, or a session it or one of
   *  its sessions started. Null for the person's own sessions. */
  teammateId: IdSchema.nullable().default(null),
  /** This is the teammate's home session — its chat — which the sidebar draws as the teammate. */
  teammateHome: z.boolean().default(false),
  /**
   * When the conversation last moved: a prompt went out, or the agent answered or finished a turn.
   * What every list of sessions is ordered by.
   *
   * Not `updatedAt`, which moves on every write to the row — a resume's init, a status, a cursor, a
   * rename — and so moved a row just for being opened. Nothing a reader does moves this one.
   */
  activityAt: z.number().int(),
  /** The account its agent runs on (`accounts.ts`); null or absent is the CLI's own default account. */
  accountId: z.string().nullable().optional(),
  /** The computer its turns run on: `LOCAL_HOST` for the Mac this server runs on, or the id of a cloud
   *  host. Defaulted, so a row from before the field still parses. */
  host: z.string().default(LOCAL_HOST),
  /** On another computer, the project there its turns run in, by that computer's ids; null or absent
   *  is that computer's own folder for the space. The path is the computer's, for display. */
  hostProject: HostProjectSchema.nullable().optional(),
  ...Timestamps,
});
export type Session = z.infer<typeof SessionSchema>;

/** How far a checklist (TodoWrite's, or a Codex plan) has got: the event it was read from, the steps
 *  completed and the steps in all. */
export const PlanProgressSchema = z.object({
  seq: z.number().int().positive(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

/**
 * A session as `sessions.listAll` lists it: what every reader of the whole home's list draws or
 * routes by (a row's title and status, its space, its read mark, whose child or teammate it is, and
 * when it last moved), and nothing a session's own pane reads. That list is every session in every
 * profile, read at boot and on every reconnect, so each field it carries is paid once per session in
 * the home; the rest come with the session itself (`sessions.get`, `sessions.list`).
 */
export const SessionListRowSchema = SessionSchema.pick({
  id: true, spaceId: true, agentKind: true, status: true, title: true, lastEventSeq: true, seenSeq: true,
  dispatchedBy: true, teammateId: true, teammateHome: true, activityAt: true, host: true, createdAt: true, updatedAt: true,
}).extend({
  /** A running session's newest checklist, counted (`planProgressOf`), so a window opened mid-turn can
   *  say how far it has got. Absent on every other row. */
  progress: PlanProgressSchema.optional(),
});
export type SessionListRow = z.infer<typeof SessionListRowSchema>;
/** A session's list row: `SessionListRowSchema`'s fields of it, and nothing else on the wire. */
export const sessionListRow = (s: Session): SessionListRow => ({
  id: s.id, spaceId: s.spaceId, agentKind: s.agentKind, status: s.status, title: s.title, lastEventSeq: s.lastEventSeq, seenSeq: s.seenSeq,
  dispatchedBy: s.dispatchedBy, teammateId: s.teammateId, teammateHome: s.teammateHome, activityAt: s.activityAt, host: s.host, createdAt: s.createdAt, updatedAt: s.updatedAt,
});

/**
 * A message the user typed while a turn was running and chose not to interrupt it with.
 *
 * Not a `user_message` yet, and that is the point: the transcript records what an agent was actually
 * asked, so a queued message earns its line there when it goes OUT, not when it is written. Until
 * then it lives in the prompter as a chip the user can drop or send now.
 *
 * `attachments` rides along because a queued message keeps the files it was composed with, and those
 * are paths on disk — a file moved between queueing and draining degrades exactly as it does for any
 * other attachment. `mentions` and `elements` are deliberately absent from the WIRE shape: they are
 * resolved against the session's live state at send time (`resolveMentions`), so the queue carries
 * them server-side and shows the prompter only what it draws.
 */
export const QueuedPromptSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  attachments: z.array(z.object({ path: z.string(), mime: z.string() })),
  ts: z.number(),
  afterGroupId: IdSchema.optional(),
  deferredStatus: z.enum(["waiting", "ready", "retry"]).optional(),
  /** Someone is editing it (`sessions.holdQueued`): the queue will not send it, nor anything behind
   *  it, until the edit is saved or let go. Every window draws it, so a second window shows the hold
   *  rather than offering a Send now the server would only have to refuse. Defaulted, so a payload
   *  from before the field still parses. */
  held: z.boolean().default(false),
  /** The model, level and fast mode it was queued with, which its turn runs on whatever the picker
   *  says by then. Absent from a server that did not keep them. */
  model: z.string().nullable().optional(),
  effort: z.string().nullable().optional(),
  fastMode: z.boolean().optional(),
  /** Another session's agent sent it, so the prompter can keep it apart from the person's own. Absent
   *  on the person's messages and Realm's, and from a server that did not say. */
  from: z.object({ sessionId: z.string(), title: z.string(), teammateId: z.string().optional() }).optional(),
  /** The person queued it before Realm last restarted, or it was sent to a sub-agent that was stopped
   *  before it began. It never goes by itself: it waits for them to send or remove it. */
  restored: z.literal(true).optional(),
  /** Another agent left it for the chat to read (`team_message` with `kind: "fyi"`). It starts no turn:
   *  it goes with whichever comes next, or when the person sends it. */
  fyi: z.literal(true).optional(),
});
export type QueuedPrompt = z.infer<typeof QueuedPromptSchema>;
/** The model, level and fast mode the session's running turn went out on, beside its queue: a queued
 *  row names what it runs on against this as well as against the picker, which may have moved since. */
export const QueueTurnSchema = z.object({ model: z.string().nullable(), effort: z.string().nullable(), fastMode: z.boolean() });
export type QueueTurn = z.infer<typeof QueueTurnSchema>;
