import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, session } from "../../state/store.test-fakes";
import { Transcript } from "./Transcript";
import { reduceAll } from "./transcript-model";

const SID = "01JC0000000000000000000001";
const CHECKPOINT = "01JC0000000000000000000002";

async function mount(payload: Record<string, unknown>) {
  const api = fakeApi({ sessions: [session(SID, "s1")] });
  const store = createAppStore(api); await store.getState().boot();
  const { container } = render(<StoreContext.Provider value={store}>
    <Transcript transcript={reduceAll([sessionEvent("design_edit", { checkpointId: CHECKPOINT, label: "Make it a pill", ...payload } as never)])}
      sessionStatus="idle" onDecide={() => {}} sessionId={SID} />
  </StoreContext.Provider>);
  return container;
}

afterEach(() => cleanup());

describe("a design edit in the transcript", () => {
  it("draws only the applied line for an event from before the element fields", async () => {
    const c = await mount({});
    expect(c.querySelectorAll(".msg-design-edit")).toHaveLength(1);
    expect(c.querySelector(".msg-design-log")).toBeNull();
    expect(screen.getByText("Make it a pill")).toBeTruthy();
  });

  it("draws Selected and a line per property change above the applied line", async () => {
    const c = await mount({
      element: { name: "Button", selector: "button" }, file: "src/components/Hero.tsx",
      changes: [{ prop: "Text", from: "Get started", to: "Start free trial" }, { prop: "Radius", from: "6", to: "10" }],
    });
    const rows = [...c.querySelectorAll(".msg-design-log .msg-design-edit")].map((r) => r.textContent);
    expect(rows).toEqual(["Selected Button in Hero", "TextGet startedStart free trial", "Radius610"]);
    expect(c.querySelectorAll(".msg-design-log .was")).toHaveLength(2);
    expect(c.querySelector(".msg-design-log + .msg-design-edit")?.textContent).toBe("Applied design edit Make it a pill");
  });

  it("says just Selected when the page named no file and nothing changed", async () => {
    const c = await mount({ element: { name: "Div", selector: "div" } });
    expect([...c.querySelectorAll(".msg-design-log .msg-design-edit")].map((r) => r.textContent)).toEqual(["Selected Div"]);
  });
});
