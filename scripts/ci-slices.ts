import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * How CI splits the suite over its test jobs (`--shard` in .github/workflows/build-desktop.yml).
 *
 * Vitest splits by file count and never by time, so whichever slice drew the slowest files set how long
 * every pull request waited. Here each file goes to the slice with the least work so far, slowest first.
 * Only a file well over the usual second or two is worth a line in SLOW: add one when a file passes 10 s,
 * and split a file that passes two minutes, since one file cannot run in two slices. A wrong or missing
 * time only makes a slice longer: every file still runs in exactly one.
 */

/** Seconds a file takes on the Linux runners, from the job logs. */
export const SLOW: Record<string, number> = {
  "apps/server/src/sessions/turn-media-cells-after-write.test.ts": 141,
  "apps/server/src/sessions/turn-media-cells-test-run-open.test.ts": 141,
  "apps/server/src/delegation/agent-run.test.ts": 83,
  "apps/server/src/sessions/turn-media-cells-after-settle.test.ts": 71,
  "apps/desktop/src/renderer/src/panes/documents/documents-home.test.tsx": 44,
  "apps/desktop/src/renderer/src/panes/session/session-pane.test.tsx": 32,
  "packages/adapters/src/codex/codex-adapter.test.ts": 22,
  "apps/desktop/src/renderer/src/panes/settings/settings-page.test.tsx": 21,
  "apps/server/src/remote/gateway.test.ts": 18,
  "apps/server/src/hosts/subagent-cards-two-homes.test.ts": 18,
  "apps/server/src/teammates/service.test.ts": 18,
  "apps/server/src/sessions/turn-media-integration.test.ts": 17,
  "apps/server/src/simulators/agent-tools.test.ts": 17,
  "apps/server/src/hosts/router-two-homes.test.ts": 17,
  "apps/desktop/src/renderer/src/panes/settings/settings-appearance.test.tsx": 14,
  "apps/server/src/mcp/gateway.test.ts": 14,
  "apps/desktop/src/renderer/src/state/store.test.ts": 14,
  "apps/server/src/sessions/move-integration.test.ts": 13,
  "apps/server/src/db/database.test.ts": 13,
  "apps/server/src/machines/qemu-manager.test.ts": 12,
  "apps/desktop/src/renderer/src/panes/session/transcript-window.test.tsx": 12,
  "apps/server/src/sessions/service.test.ts": 11,
  "apps/desktop/src/renderer/src/components/sidebar/sidebar.test.tsx": 11,
  "packages/adapters/src/acp/acp-adapter.test.ts": 11,
  "apps/desktop/src/renderer/src/components/command-palette.test.tsx": 10,
};

/** What any other file takes with its setup, on average. */
const USUAL = 2.2;

const secondsOf = (file: string) => SLOW[file] ?? USUAL;

/** The files of every slice. Each job works this out for itself, so it depends on nothing but the names. */
export function slices(files: string[], count: number): string[][] {
  const out = Array.from({ length: count }, () => ({ files: [] as string[], seconds: 0 }));
  const slowestFirst = [...files].sort((a, b) => secondsOf(b) - secondsOf(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const file of slowestFirst) {
    const least = out.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    least.files.push(file);
    least.seconds += secondsOf(file);
  }
  return out.map((s) => s.files);
}

export class CiSlices extends BaseSequencer {
  private path(spec: TestSpecification): string {
    return relative(this.ctx.config.root, spec.moduleId).replaceAll("\\", "/");
  }

  override async shard(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const mine = new Set(slices(specs.map((s) => this.path(s)), count)[index - 1]);
    return specs.filter((s) => mine.has(this.path(s)));
  }

  /** Slow files start first, so none is still running alone when the rest of its slice is done. */
  override async sort(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(specs);
    return this.ctx.config.shard ? sorted.sort((a, b) => secondsOf(this.path(b)) - secondsOf(this.path(a))) : sorted;
  }
}
