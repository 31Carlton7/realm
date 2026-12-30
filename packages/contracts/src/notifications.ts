import { z } from "zod";
import { IdSchema } from "./ids";

/**
 * Notification categories (Plan 12 W5) — the kinds of things that waited on the user. A union, not
 * free text, so every surface (feed grouping, settings toggles, dedup keys) agrees on the vocabulary;
 * extensible by adding a member here and teaching NotificationsService to write it.
 *
 * - `permission`      — a session entered `waiting_permission` (one row per request; pending until the
 *                       request is answered, from ANY surface).
 * - `session_done`    — a session's turn settled (running → idle/ended/error). The server writes one for
 *                       every settle it tells (`NOTIFICATIONS_SESSION_DONE_KEY`) — it cannot know renderer focus — and the renderer immediately marks
 *                       the row read when the settled session was the focused pane, so only unfocused
 *                       settles surface as unread. See NotificationsService's doc comment.
 * - `mcp_health`      — a hub connection entered `error`/`circuit_open`. One open row per server until
 *                       it recovers (the dedup collapse).
 * - `agent_probe`     — a CLI that probed available before now probes unavailable.
 * - `worktree_hazard` — a worktree removal or checkpoint restore was REFUSED on a stale
 *                       acknowledgement (the tree moved under an open confirmation).
 * - `review_done`     — a requested review settled (Plan 13 W3): the reviewer's verdict is on the diff
 *                       pane. Terminal like `session_done` (born acted); `refId` is the ENVIRONMENT.
 * - `run_blocked`     — a durable run stopped and wants a human (a draft to sign off, a login wall).
 *                       NON-terminal, so it rides the dedup collapse: one open row per stuck run,
 *                       resolved by `runs.approve` however the answer arrives. `refId` is the RUN.
 * - `run_done`        — a durable run reached a terminal state. Terminal like `session_done` (born
 *                       acted); `refId` is the RUN, so a retried run reuses its unread row rather
 *                       than double-counting an outcome the user never saw.
 * - `budget`          — this month's agent spend crossed one of the user's configured thresholds
 *                       (usage.ts). Terminal (born acted): a ceiling being crossed is news, not a
 *                       task. `refId` is `<YYYY-MM>:<threshold>`, so each threshold announces itself
 *                       once per calendar month and the next month starts clean — the dedup key IS
 *                       the "don't tell me again" rule, rather than a flag stored somewhere else.
 * - `pr_merged`       — a watched pull request merged. Born acted; `refId` is its `prKey`.
 * - `pr_checks_failed`— a watched pull request's checks failed at a head. Born acted; `refId` is
 *                       `<prKey>@<headSha>`, so each push that fails is told once and a re-run that
 *                       fails again at the same head is not.
 * - `agent_note`      — an agent asked to tell the person something (`notify_user`). Born acted; the
 *                       row's title is the session it came from and its body is the agent's words.
 *                       No `refId`: every note is its own row.
 */
export const NOTIFICATION_CATEGORIES = ["permission", "session_done", "mcp_health", "agent_probe", "worktree_hazard", "review_done", "run_blocked", "run_done", "budget", "pr_merged", "pr_checks_failed", "agent_note"] as const;
export const NotificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

/**
 * One durable feed row. `refId` is the category's own reference — a permission requestId (which may be
 * a broker-minted `bperm_…`, hence plain string), an MCP server id, an agent kind, an environment id —
 * and, paired with `category`, the dedup key. `readAt` is about the USER (they saw it);
 * `actedAt` is about the WORLD (the underlying condition resolved — permission answered, server
 * recovered). A pending permission row is exactly `category: "permission", actedAt: null`.
 */
export const NotificationSchema = z.object({
  id: IdSchema,
  category: NotificationCategorySchema,
  spaceId: IdSchema.nullable(),
  sessionId: IdSchema.nullable(),
  refId: z.string().nullable(),
  title: z.string(),
  body: z.string().nullable(),
  createdAt: z.number().int(),
  readAt: z.number().int().nullable(),
  actedAt: z.number().int().nullable(),
});
export type Notification = z.infer<typeof NotificationSchema>;

/**
 * Settings key for the per-category off switches (stored as a string[] of disabled categories —
 * default-on polarity, like the skills disabled set). GLOBAL, because the feed is global: the sidebar
 * row lives above the space section and its count spans every space. A disabled category stops NEW
 * rows only; existing rows stay listed — they happened while the category was on, and a pending
 * permission row that vanished on a toggle would hide a question an agent is still blocked on.
 * The settings UI for these toggles is W6's; the service honors the key already.
 */
export const NOTIFICATIONS_DISABLED_KEY = "notifications.disabledCategories";

/**
 * Settings key for the desktop (OS) notification switch — the feed's last hop. Boolean, default-ON
 * when absent, the same polarity the category set uses.
 *
 * It gates the OS surface ONLY: with it off the feed still fills, the sidebar pill still counts, and
 * every category toggle still means what it meant. What stops is the toast and the dock badge — the
 * two things that can interrupt a user who is not looking at Realm. Rows the categories already
 * suppressed never reach here at all, so this is a narrowing of that set, never a widening.
 */
export const NOTIFICATIONS_DESKTOP_KEY = "notifications.desktop";
/**
 * When a session finishing is a `session_done` row: once its work is DONE (the default), or after
 * every turn. Done means the turn settled and nothing will start another turn of it on its own — no
 * sub-agent of it still running, no goal on it still active, no message waiting in its queue, no
 * teammate still on what it asked — and a sub-agent's own finish is its lead's to tell, as a teammate's
 * turn is the asker's. A failure or an end is told in both. Anything but
 * "turn" reads as "done", so an unset key is the default.
 */
export const NOTIFICATIONS_SESSION_DONE_KEY = "notifications.sessionDone";
export type SessionDoneWhen = "done" | "turn";
export function sessionDoneWhen(raw: unknown): SessionDoneWhen { return raw === "turn" ? "turn" : "done"; }
/**
 * Where a notification is RELAYED beyond this Mac, for the moments an agent needs a person who is
 * not at the keyboard: an iMessage handle (phone number or Apple ID email, sent through the `mac`
 * CLI's Messages bridge) and a Slack incoming-webhook URL. Either empty means "don't". Only the
 * categories a person has to come back for are relayed — a permission waiting, a session that
 * finished or failed — never MCP health or probe chatter.
 */
export const NOTIFICATIONS_IMESSAGE_KEY = "notifications.relay.imessage";
export const NOTIFICATIONS_SLACK_WEBHOOK_KEY = "notifications.relay.slackWebhook";
/** The categories that leave the machine. A relay is an interruption; these are the ones worth it. */
export const RELAYED_CATEGORIES: readonly NotificationCategory[] = ["permission", "session_done", "run_blocked"];

/**
 * Settings keys for the audible half of a desktop notification: whether a posted toast also plays a
 * cue, and how loud (0…1). Both NARROW the desktop switch rather than standing beside it — a cue is
 * only ever played to accompany a toast main actually posted, so with `NOTIFICATIONS_DESKTOP_KEY`
 * off there is no interruption for a sound to be part of.
 *
 * Default ON, at half volume: the cue inherits an opt-in the user already made, it can only sound
 * while Realm is in the background, and a cue nobody ever hears is a cue nobody ever finds in
 * Settings to keep. Half volume because the synthesiser's own output stage is generous and a cue
 * heard hundreds of times should sit under the room, not on top of it.
 */
export const NOTIFICATIONS_SOUND_KEY = "notifications.sound";

/**
 * Approval popups: a request an agent is blocked on, drawn as a card in the window's bottom-right
 * corner when its own card is not on screen. Default ON; off keeps the request in its transcript and
 * in Needs you only, as before the popups.
 */
export const NOTIFICATIONS_APPROVAL_POPUPS_KEY = "notifications.approvalPopups";
export const NOTIFICATIONS_SOUND_VOLUME_KEY = "notifications.soundVolume";
export const DEFAULT_NOTIFICATION_SOUND_VOLUME = 0.5;
