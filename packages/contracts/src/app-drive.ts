import { z } from "zod";
import { IdSchema } from "./ids";

/**
 * Who sent a message from Realm's window: the person, or an agent driving the window.
 *
 * An agent with the `realm-app` tools presses keys and clicks in Realm's own window over CDP, and
 * input dispatched that way arrives in the page with `isTrusted: true`, exactly like the person's.
 * So the window cannot tell from the event who pressed Enter in a prompter. Main can: it is the one
 * dispatching. Around every act it tells the renderer, through `APP_DRIVE_GLOBAL`, which session is
 * driving (`begin`) and when the act is over (`end`).
 *
 * The invariant: a message the window sends is the person's (`byPerson`) only when the person's own
 * input came after the last agent act. From an agent's first act until the person next presses a key
 * or the pointer, everything the window sends carries `drivenBy`: the driving session's id. The server
 * then records it as that session's message (`from`), never as the person's, so it cannot start a
 * turn that passes a person-turn gate.
 *
 * The agent cannot write the global, set `drivenBy`, or end the lease: it has no script in the page,
 * only input, and input it sends arrives while main has the act marked. Input from the person ends
 * the lease, so a person typing after a drive is the person again. One race is left, on the safe
 * side: a real key pressed during an act's few milliseconds counts as the agent's.
 */
export const APP_DRIVE_GLOBAL = "__realmAppDrive";

/** The longest one act is marked for in the renderer, should main never get to say it ended: after
 *  this the person's input ends the lease again. Longer than any act's deadline. */
export const APP_DRIVE_ACT_MAX_MS = 120_000;

/** The driving session, on a window RPC that would otherwise be the person's. */
export const DrivenBySchema = IdSchema;

/**
 * A message that is not the person's, as the Mac forwards it to the computer that runs a hosted
 * session (`sessions.send`'s `relayed`). That computer stamps what arrives as the person's unless told
 * otherwise, so this says otherwise — for every message Realm or an agent wrote (schedules, goal
 * continuations, delegation, teammates' notes, another session's), not only an agent's window drive.
 * The fields are the transcript's marks for who wrote it; `from.sessionId` is the Mac's id. Like
 * `drivenBy`, it can only take a message away from the person, never give one to them.
 */
export const RelayedSenderSchema = z.object({
  // Uncapped, as the Mac's own titles and the message's text are: a cap here would refuse the whole send.
  from: z.object({ sessionId: z.string(), title: z.string(), teammateId: z.string().optional() }).optional(),
  goal: z.enum(["continuation", "budget"]).optional(),
  scheduled: z.object({ task: z.string(), note: z.string(), scheduleId: z.string().optional() }).optional(),
  /** An agent typed it into the prompter while driving the Mac's window; only with `from`. */
  windowDrive: z.literal(true).optional(),
  /** Its sender on the Mac is blocked on the answer, so it needs a turn of its own; only with `from`. */
  awaited: z.literal(true).optional(),
});
export type RelayedSender = z.infer<typeof RelayedSenderSchema>;
