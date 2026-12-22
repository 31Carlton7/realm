// Live check against the real `codex app-server`: a web search must reach the transcript as a finished
// WebSearch call with its query and readable hits, not as a failure holding the item's JSON.
// Requires a logged-in `codex` CLI. Writes every event to LIVE_OUT (default ./codex-web-search-live.json).
// Run: pnpm --filter @realm/adapters exec tsx scripts/live-codex-web-search.ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent } from "@realm/contracts";
import { CodexAdapter } from "../src/codex/codex-adapter";

const out = process.env.LIVE_OUT ?? join(process.cwd(), "codex-web-search-live.json");
const adapter = new CodexAdapter();
const h = adapter.start({ cwd: mkdtempSync(join(tmpdir(), "codex-ws-")), mcpServers: [], model: process.env.REALM_SMOKE_MODEL ?? null, permissionMode: "default", onLog: () => {} });
const timer = setTimeout(() => { console.error("timeout"); void h.dispose().then(() => process.exit(2)); }, 180_000);

await h.send({ text: "Use your web search tool once to find the current stable release of Node.js, then answer in one line.", attachments: [] });
const events: SessionEvent[] = [];
for await (const e of h.events) {
  if (e.type === "assistant_delta") continue;
  events.push(e);
  if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny");
  if (e.type === "status" && (e.payload.status === "idle" || e.payload.status === "ended") && events.some((x) => x.type === "assistant_text")) break;
}
clearTimeout(timer);
await h.dispose();

const calls = events.filter((e): e is Extract<SessionEvent, { type: "tool_call" }> => e.type === "tool_call" && e.payload.name === "WebSearch");
const ids = [...new Set(calls.map((c) => c.payload.toolUseId))];
const checks = ids.map((id) => {
  const last = calls.filter((c) => c.payload.toolUseId === id).at(-1)!;
  const result = events.find((e): e is Extract<SessionEvent, { type: "tool_result" }> => e.type === "tool_result" && e.payload.toolUseId === id);
  const content = typeof result?.payload.content === "string" ? result.payload.content : "";
  return {
    id,
    input: last.payload.input,
    named: Boolean(last.payload.input.query || last.payload.input.url),
    settled: result !== undefined,
    ok: result?.payload.isError === false,
    readable: content.length > 0 && !content.trimStart().startsWith("{"),
    preview: content.slice(0, 160),
  };
});
const pass = checks.length > 0 && checks.every((c) => c.named && c.settled && c.ok && c.readable);
writeFileSync(out, JSON.stringify({ pass, checks, events }, null, 2));
console.log(JSON.stringify({ pass, searches: checks.length, checks }, null, 2));
console.log(pass ? "LIVE OK" : "LIVE FAILED", "→", out);
process.exit(pass ? 0 : 1);
