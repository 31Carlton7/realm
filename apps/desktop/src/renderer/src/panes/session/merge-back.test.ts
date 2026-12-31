import { describe, expect, it } from "vitest";
import { fenceAgentOutput } from "@realm/contracts";
import { mergeBackNote } from "./merge-back";

/** The message `ForkService.mergeBack` queues into the source. */
const sent = (what: "fork" | "side chat", title: string, summary: string) =>
  fenceAgentOutput(`From ${what} ${title}:\n\n${summary}`, `the result a ${what} brought back`);

describe("mergeBackNote", () => {
  it("reads a fork's note: who it is from, the note, and its first line", () => {
    const from = { title: "Theme try 2" };
    expect(mergeBackNote(sent("fork", "Theme try 2", "The dark theme works.\n\nBranch: realm/theme-try-2"), from)).toEqual({
      what: "fork", title: "Theme try 2", note: "The dark theme works.\n\nBranch: realm/theme-try-2", firstLine: "The dark theme works.",
    });
  });

  it("reads a side chat's note", () => {
    expect(mergeBackNote(sent("side chat", "Side chat: Build", "Use the queue."), { title: "Side chat: Build" })?.what).toBe("side chat");
  });

  it("is not a merge back when the sender's title is not the one in the note", () => {
    expect(mergeBackNote(sent("fork", "Theme try 2", "x"), { title: "Another" })).toBeNull();
  });

  it("is not a merge back for another session's fenced message or plain words", () => {
    const from = { title: "T" };
    expect(mergeBackNote(fenceAgentOutput("From fork T:\n\nx"), from)).toBeNull();
    expect(mergeBackNote("From fork T:\n\nx", from)).toBeNull();
  });
});
