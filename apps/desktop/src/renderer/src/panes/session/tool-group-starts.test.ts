import { expect, it } from "vitest";
import { groupDelegationStarts, groupTranscript, type ToolBlock } from "./tool-group";

const call = (id: string, name: string, input: Record<string, unknown> = {}, done = true): ToolBlock =>
  ({ kind: "tool", toolUseId: id, name, input, result: done ? { content: "ok", isError: false } : null, ts: 0 });

const grouped = (blocks: ToolBlock[]) => groupDelegationStarts(groupTranscript(blocks, 0, false));

it("folds consecutive Claude sub-agent launches and the wait after them into one line", () => {
  const items = grouped([
    call("a", "Task", { description: "Security review" }, false), call("b", "Task", { description: "Docs check" }, false),
    call("c", "Task", { description: "Test coverage" }, false), call("w", "realm-agent__agent_wait", {}, false),
  ]);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ kind: "delegation-starts", count: 3 });
  expect((items[0] as { rows: unknown[] }).rows).toHaveLength(4);
});

it("folds running and settled Realm starts alike, and leaves a lone start as its own line", () => {
  expect(grouped([call("a", "realm-agent__agent_start", {}, false), call("b", "realm-agent__agent_start")])[0]).toMatchObject({ kind: "delegation-starts", count: 2 });
  expect(grouped([call("a", "realm-agent__agent_start")])[0]).toMatchObject({ kind: "block" });
});
