import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { Markdown } from "./Markdown";
import { Transcript } from "./Transcript";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";
import { TeammateMentions, markTeammates, teammateHandles } from "./teammate-mentions";
import { readStyles } from "../../test-utils/read-styles";

afterEach(cleanup);

const team = [{ id: "t1", handle: "review", lead: false, icon: { shape: "circle", color: "blue" } }, { id: "t2", handle: "design-lead", lead: true, icon: { shape: "drop", color: "green" } }] as const;
const handles = teammateHandles(team);
const tokens = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = markTeammates(html, handles);
  return [...el.querySelectorAll("[data-teammate]")].map((t) => [t.getAttribute("data-teammate"), t.textContent]);
};

describe("a teammate named in a reply", () => {
  it("is its icon and its name, with the words round it left alone", () => {
    const { container } = render(<TeammateMentions.Provider value={handles}><Markdown text="Should I send both to @review? Or **@design-lead**'s chat." /></TeammateMentions.Provider>);
    const [first, second] = container.querySelectorAll(".msg-token[data-kind=teammate]");
    expect(first!.querySelector(".msg-token-sigil")).not.toBeNull();
    expect([first!.textContent, second!.textContent]).toEqual(["@review", "@design-lead"]);
    expect(container.textContent!.trim()).toBe("Should I send both to @review? Or @design-lead's chat.");
  });

  it("copies as its @handle: the @ is the token's own text, see-through under the mark", () => {
    const { container } = render(<TeammateMentions.Provider value={handles}><Markdown text="Ask @review." /></TeammateMentions.Provider>);
    const token = container.querySelector("[data-teammate]")!;
    expect(token.textContent).toBe("@review");
    expect(token.querySelector(".msg-token-sigil")!.textContent).toBe("@");
  });

  it("is three elements: the token, its sigil and its name", () => {
    /* A long chat names teammates hundreds of times, and a return to it restyles and lays out every
       element again. The mutant: the mark back as an SVG in the sigil, seven elements more each. */
    const el = document.createElement("div");
    el.innerHTML = markTeammates("<p>Ask @review.</p>", handles);
    expect(el.querySelector("p")!.querySelectorAll("*").length).toBe(3);
  });

  it("wears its own icon, written once on a rule for its id rather than drawn in each token", () => {
    const el = document.createElement("div");
    el.innerHTML = markTeammates("<p>Ask @review and @review.</p>", handles);
    expect(el.querySelectorAll("svg, img").length).toBe(0);
    const rules = [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n").split("\n");
    expect(rules.filter((r) => r.includes('[data-teammate="t1"]'))).toHaveLength(2);
    expect(readStyles()).toContain("background: var(--teammate-mark) center / 14px no-repeat");
  });

  it("hands back the HTML it was given when it names nobody", () => {
    const html = "<p>Mail me@review or ask @nobody.<br/>Then wait.</p>";
    expect(markTeammates(html, handles)).toBe(html);
  });

  it("is anyone's handle in any case, and @lead for the Lead", () => {
    expect(tokens("<p>@Review, @lead.</p>")).toEqual([["t1", "@review"], ["t2", "@lead"]]);
  });

  it("is nobody else's name, an address, a package, a link or code", () => {
    expect(tokens("<p>@nobody me@review @review/ui @review.dev @reviewer @review_2 <a href='#x'>@review</a> <code>@review</code></p><pre>@review</pre>")).toEqual([]);
  });

  it("opens its chat beside this one, by click and by Return", async () => {
    const store = createAppStore(fakeApi());
    const peekSession = vi.fn(async () => {});
    store.setState({ peekSession, teammates: { s1: [{ ...team[0], homeSessionId: "home1" }] } } as never);
    const { container } = render(<StoreContext.Provider value={store}><TeammateMentions.Provider value={handles}><Markdown text="Ask @review" /></TeammateMentions.Provider></StoreContext.Provider>);
    const token = container.querySelector("[data-teammate]")!;
    fireEvent.click(token.querySelector(".msg-token-sigil")!);
    fireEvent.keyDown(token, { key: "Enter" });
    expect(peekSession.mock.calls).toEqual([["home1"], ["home1"]]);
  });

  it("is drawn once the team names it, even while the reply is still streaming", () => {
    const reply = (text: string, value: typeof handles) => <TeammateMentions.Provider value={value}><Markdown text={text} streaming /></TeammateMentions.Provider>;
    const { container, rerender } = render(reply("Ask @review.\n\nThen", new Map()));
    expect(container.querySelector("[data-teammate]")).toBeNull();
    rerender(reply("Ask @review.\n\nThen wait", handles));
    expect(container.querySelector("[data-teammate]")?.textContent).toBe("@review");
  });

  it("is the words as written in the terminal view, where nothing is drawn", () => {
    const blocks: Block[] = [{ kind: "assistant", messageId: "m1", text: "Should I send both to @review?", streaming: false, ts: 0 }];
    const transcript = { blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null } as TranscriptModel;
    const teammates = [{ ...team[0], name: "Review", homeSessionId: "home1" }] as never;
    const { container } = render(<Transcript transcript={transcript} sessionStatus="idle" onDecide={() => {}} face="terminal" teammates={teammates} />);
    expect(container.querySelector(".msg-token")).toBeNull();
    expect(container.textContent).toContain("Should I send both to @review?");
  });
});
