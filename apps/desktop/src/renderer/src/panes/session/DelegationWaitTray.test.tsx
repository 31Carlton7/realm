import { cleanup, render, screen } from "@testing-library/react";
import type { DelegationGroup } from "@realm/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { DelegationWaitTray } from "./DelegationWaitTray";

afterEach(cleanup);

const group: DelegationGroup = {
  id: "g", status: "waiting", startedAt: Date.now() - 65_000, completedAt: null, elapsedMs: 0,
  members: [{ sessionId: "child-1", title: "child-1", outcome: null, summary: null }],
};

describe("a wait in the transcript", () => {
  it("keeps its title whole in the name and tooltip while the text is whole, and gives up its lead words first", () => {
    render(
      <StoreContext.Provider value={createAppStore(fakeApi({}))}>
        <DelegationWaitTray leadId="lead" group={group} />
      </StoreContext.Provider>,
    );
    const head = screen.getByRole("region", { name: "Waiting on 1 sub-agent" }).querySelector(".delegation-wait-head strong")!;
    // THE MUTANT: the lead words outside `.delegation-wait-lead`, so a narrow pane has nothing to drop
    // and the title goes back to "Waiting on 1…".
    expect(head.querySelector(".delegation-wait-lead")?.textContent).toBe("Waiting on ");
    expect(head.textContent).toBe("Waiting on 1 sub-agent");
    // The tooltip is the title's words, and only while the column cuts them short: no `title` to show
    // over a title that is whole.
    expect(head.getAttribute("data-tip")).toBe("clipped");
    expect(head.querySelector("[data-tip-text]")?.textContent).toBe("Waiting on 1 sub-agent");
    expect(head.hasAttribute("title")).toBe(false);
  });
});
