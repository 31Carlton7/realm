#!/usr/bin/env node
// A stand-in for `agy -p "/usage" --output-format json`. FAKE_AGY picks the answer: `limits` (agy
// 1.5.30's shape), `signed-out` (a line on stderr and a failing exit), or `hang` (never answers).
const mode = process.env.FAKE_AGY ?? "limits";
if (mode === "hang") setInterval(() => {}, 1000);
else if (mode === "signed-out") { process.stderr.write("Not signed in. Run agy to sign in.\n"); process.exit(1); }
else {
  const reset = new Date(Date.now() + 3 * 3600_000).toISOString();
  process.stdout.write(JSON.stringify({
    conversation_id: "", status: "SUCCESS", num_turns: 0,
    usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
    command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: Number(process.env.FAKE_AGY_WEEKLY_LEFT ?? 0.62), reset_time: reset },
      { id: "gemini-5h", window: "5h", remaining_fraction: Number(process.env.FAKE_AGY_5H_LEFT ?? 0.9), reset_time: reset },
    ] }] } },
  }));
}
