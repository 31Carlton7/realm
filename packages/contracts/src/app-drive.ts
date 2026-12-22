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
