#!/usr/bin/env node
// A stand-in for `agy -p "/usage" --output-format json`. FAKE_AGY picks the answer: `limits` (agy
// 1.5.30's shape), `signed-out` (a line on stderr and a failing exit), or `hang` (never answers).
// FAKE_AGY_FILE names a JSON file of the same settings ({ mode, weeklyLeft, fiveHourLeft }), read on
// every run, so a live check can change the answer while the app runs.
import { readFileSync } from "node:fs";
const file = process.env.FAKE_AGY_FILE ? JSON.parse(readFileSync(process.env.FAKE_AGY_FILE, "utf8")) : {};
const mode = file.mode ?? process.env.FAKE_AGY ?? "limits";
if (mode === "hang") setInterval(() => {}, 1000);
else if (mode === "signed-out") { process.stderr.write("Not signed in. Run agy to sign in.\n"); process.exit(1); }
else {
  const reset = new Date(Date.now() + 3 * 3600_000).toISOString();
  process.stdout.write(JSON.stringify({
    conversation_id: "", status: "SUCCESS", num_turns: 0,
    usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
    command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: file.weeklyLeft ?? 0.62, reset_time: reset },
      { id: "gemini-5h", window: "5h", remaining_fraction: file.fiveHourLeft ?? 0.9, reset_time: reset },
    ] }] } },
  }));
}
