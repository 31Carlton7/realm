import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { Markdown } from "./Markdown";
import { TeammateMentions, markTeammates, teammateHandles } from "./teammate-mentions";

afterEach(cleanup);

const team = [{ id: "t1", handle: "review", lead: false }, { id: "t2", handle: "design-lead", lead: true }];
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
    expect(first!.querySelector("svg.msg-token-mark")).not.toBeNull();
    expect([first!.textContent, second!.textContent]).toEqual(["@review", "@design-lead"]);
    expect(container.textContent!.trim()).toBe("Should I send both to @review? Or @design-lead's chat.");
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
    fireEvent.click(token.querySelector("svg")!);
    fireEvent.keyDown(token, { key: "Enter" });
    expect(peekSession.mock.calls).toEqual([["home1"], ["home1"]]);
  });
});
