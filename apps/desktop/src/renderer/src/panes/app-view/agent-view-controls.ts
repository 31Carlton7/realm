import { AGENT_VIEW_SEND_MESSAGE, AgentViewActionSchema, agentViewTextRefusal } from "@realm/contracts";

export type AgentViewActionDeps = {
  /** The view page the message came from: the frame's own address. */
  url: string;
  /** Spends the person's real click or key press in that page (main/agent-view-gestures.ts). */
  spendGesture: (url: string) => Promise<boolean>;
  /** Whether the session can take a message here: not archived, not a shared page. */
  canTake: () => boolean;
  /** Whether a card is waiting for the person: a permission, a question, a plan or a sign-in. */
  cardWaiting: () => boolean;
  /** Settings ▸ Views can send messages. Off, a send fills the prompter. */
  sends: () => boolean;
  /** What is in the session's prompter now. */
  draft: () => string;
  fill: (text: string) => void;
  send: (text: string) => Promise<void>;
};

export type AgentViewActionResult = { done: "filled" | "sent" } | { refused: string } | null;

/**
 * One fill or send a view asked for. A message that is not one, or with anything more in it, is dropped.
 * The gesture is spent before anything else is looked at, so one click allows one action whatever the
 * view asks; with none to spend the action is dropped without a word, so a view that asks in a loop
 * draws nothing. A refusal after that says why, in a quiet line under the view.
 */
export async function agentViewAction(message: unknown, d: AgentViewActionDeps): Promise<AgentViewActionResult> {
  const m = AgentViewActionSchema.safeParse(message);
  if (!m.success) return null;
  if (!(await d.spendGesture(d.url))) return null;
  if (!d.canTake()) return null;
  const refusal = agentViewTextRefusal(m.data.text);
  if (refusal) return { refused: `Realm did not use the view's text: ${refusal}.` };
  if (m.data.type !== AGENT_VIEW_SEND_MESSAGE || !d.sends()) {
    // After a draft that is a command or a shell line, the view's text would become part of it.
    if (/^\s*[/!]/.test(d.draft())) return { refused: "Realm did not use the view's text: the prompter holds a command, and the text would become part of it." };
    d.fill(m.data.text);
    return { done: "filled" };
  }
  if (d.cardWaiting()) return { refused: "The view's message was not sent: the session is waiting for your answer on a card." };
  try {
    await d.send(m.data.text);
    return { done: "sent" };
  } catch (e) {
    return { refused: e instanceof Error ? e.message : "The view's message was not sent." };
  }
}
