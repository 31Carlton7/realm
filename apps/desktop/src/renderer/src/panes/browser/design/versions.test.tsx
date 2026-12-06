// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesignElement } from "@realm/contracts";

const calls: Array<[string, unknown]> = [];
let versions = [
  { id: "a", label: "Make it a pill", createdAt: 1, applied: true },
  { id: "b", label: "Bluer", createdAt: 2, applied: false },
];
vi.mock("../../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === "browsers.designVersions") return versions;
      if (method === "browsers.designRestore") return { restored: true };
      return { ok: true };
    },
  }),
}));
import { Versions } from "./Versions";
import { Inspector } from "./Inspector";

const element: DesignElement = {
  selector: "main > div > a", url: "http://localhost:3000/", text: "Start", rect: { x: 0, y: 0, w: 168, h: 44 }, parents: ["body"], source: null,
  styles: {
    type: { family: "Inter", size: "15px", weight: "600", leading: "20px", tracking: "0px" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
    spacing: { padding: "12px 20px", margin: "0px" },
    shape: { radius: "10px", border: ["0px none", "0px none", "0px none", "0px none"] },
  },
};
const run = { sessionId: "s1", kind: "claude" as const, model: "Opus 5.5", file: "Hero.tsx", elapsedMs: 6000 };
const onRestore = vi.fn(), onError = vi.fn();

afterEach(() => { cleanup(); calls.length = 0; vi.clearAllMocks(); });

describe("the inspector's Versions", () => {
  it("lists the versions the session made and moves between them with undo and redo", async () => {
    const { container } = render(<Versions sessionId="s1" applying={false} onRestore={onRestore} onError={onError} />);
    await waitFor(() => expect(container.textContent).toContain("v3"));
    const pills = [...container.querySelectorAll(".dm-v-pill")].map((p) => [p.textContent, p.hasAttribute("data-on")]);
    expect(pills).toEqual([["Original", false], ["v2", true], ["v3", false]]);
    fireEvent.click(screen.getByLabelText("Undo design edit"));
    await waitFor(() => expect(onRestore).toHaveBeenCalled());
    expect(calls).toContainEqual(["browsers.designRestore", { sessionId: "s1", direction: "undo" }]);
  });
  it("shows the run in flight as the next version, and holds undo while it runs", async () => {
    const { container } = render(<Versions sessionId="s1" applying onRestore={onRestore} onError={onError} />);
    await waitFor(() => expect(container.textContent).toContain("v4"));
    expect((screen.getByLabelText("Undo design edit") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the running card", () => {
  it("counts every agent editing and puts the selected element's own first", () => {
    const other = { ...run, sessionId: "s2", kind: "codex" as const, model: "GPT-5.5", file: "Pricing.tsx", elapsedMs: 72_000 };
    const { container } = render(<Inspector element={element} runs={[other, run]} sessionId="s1" />);
    expect(container.querySelector(".dm-running-c")?.textContent).toBe("2");
    const rows = [...container.querySelectorAll(".dm-ra")];
    expect(rows.map((r) => r.querySelector(".dm-ra-t")?.textContent)).toEqual(["Link · Hero.tsx", "Pricing.tsx"]);
    expect(rows[0]?.hasAttribute("data-on")).toBe(true);
    expect(rows[1]?.querySelector(".dm-ra-m")?.textContent).toBe("1m 12s");
  });
  it("is absent when nothing is running", () => {
    const { container } = render(<Inspector element={element} runs={[]} sessionId="s1" />);
    expect(container.querySelector(".dm-running")).toBeNull();
  });
});
