import { expect, it } from "vitest";
import { relayedOf, relayedSender } from "./router";

it("tells the host a sender is blocked on the answer, so the message keeps a turn of its own there", () => {
  // THE MUTANT: leave `awaited` behind, and the host answers it together with everybody else's.
  const from = { sessionId: "s1", title: "@cto" };
  const relayed = relayedOf({ text: "which one?", attachments: [], from, awaited: true });
  expect(relayedSender(relayed!)).toEqual({ from, awaited: true });
  expect(relayedSender({ awaited: true })).toEqual({});
});
