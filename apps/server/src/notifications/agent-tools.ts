import { z } from "zod";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { NOTIFICATIONS_DESKTOP_KEY, type Session } from "@realm/contracts";
import { err, ok, parseArgs } from "../mcp/tool-result";
import type { SettingsStore } from "../store/settings";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import type { NotificationsService } from "./service";

/** How many notes one session may send in any hour. A teammate or a schedule working alone needs a
 *  few (started, stuck, done); more than that is a session talking to itself through the person. */
export const NOTIFY_LIMIT = 5;
export const NOTIFY_WINDOW_MS = 60 * 60_000;

export type NotifyToolsDeps = {
  notifications: Pick<NotificationsService, "agentNote">;
  sessions: { get(id: string): Session | null };
  settings: Pick<SettingsStore, "get">;
  now?: () => number;
};

const Args = z.object({ message: z.string().trim().min(1).max(300) }).strict();

const TOOLS: Tool[] = [{
  name: "notify_user",
  description: `Send the user a notification from this session, through Realm's own notifications: a Mac notification when Realm is not the app in front, titled with this session's name. Clicking it opens this session. For something the user should come back for while you work alone (blocked, finished, a result to look at), not for progress. At most ${NOTIFY_LIMIT} an hour per session. Does nothing if the user has turned agent notes off in Settings ▸ Notifications, and says so.`,
  inputSchema: {
    type: "object",
    properties: { message: { type: "string", description: "what to tell the user, in one or two sentences (at most 300 characters)" } },
    required: ["message"],
    additionalProperties: false,
  },
}];

/** `notify_user`: an agent raising a notification on purpose, as a finished turn or a waiting card
 *  already does on its own. It writes the same row those do, so the person's category switch, the
 *  desktop switch and a click opening the session all hold. */
export function createNotifyTools(d: NotifyToolsDeps): WorkspaceToolGroup {
  const now = d.now ?? Date.now;
  const sent = new Map<string, number[]>();
  return {
    tools: TOOLS,
    handlers: {
      notify_user: async (ctx, raw) => {
        const parsed = parseArgs(Args, raw);
        if ("error" in parsed) return parsed.error;
        const session = d.sessions.get(ctx.sessionId);
        if (!session) return err("this session no longer exists.");
        const t = now();
        const recent = (sent.get(session.id) ?? []).filter((at) => t - at < NOTIFY_WINDOW_MS);
        if (recent.length >= NOTIFY_LIMIT) {
          const minutes = Math.ceil((recent[0]! + NOTIFY_WINDOW_MS - t) / 60_000);
          return err(`Not sent: this session has sent ${NOTIFY_LIMIT} notifications in the last hour. The next can go in ${minutes} min; put anything else in your reply.`);
        }
        if (!d.notifications.agentNote(session, parsed.value.message)) {
          return ok("Not sent: the user has turned off agent notes in Settings ▸ Notifications, so nothing was shown. Put it in your reply instead.");
        }
        sent.set(session.id, [...recent, t]);
        if (d.settings.get(NOTIFICATIONS_DESKTOP_KEY) === false) {
          return ok("Recorded, but the user has turned off notifications outside Realm in Settings ▸ Notifications, so no Mac notification showed.");
        }
        return ok("Sent. It shows as a Mac notification when Realm is not the app in front; clicking it opens this session.");
      },
    },
  };
}
