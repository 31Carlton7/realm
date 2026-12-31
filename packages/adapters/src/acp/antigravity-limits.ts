import { windowLabelForMinutes, type SessionEventPayload } from "@realm/contracts";
import { obj, str } from "../bag";
import { execProbe } from "../probe-children";
import { spawnTarget } from "../spawn-target";

type Reading = SessionEventPayload<"rate_limit">;

const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
const WINDOW_MINUTES: Record<string, number> = { weekly: 10080, "5h": 300 };

/** How long `agy -p "/usage"` may take before it is ended. It answers from the account, not a model. */
export const ANTIGRAVITY_USAGE_TIMEOUT_MS = 15_000;

/**
 * Antigravity's plan limits off `agy -p "/usage" --output-format json`, or null when the output is
 * not that answer (an older agy without the command, a sign-in prompt, anything else).
 *
 * Measured on agy 1.5.30: the command runs no conversation (`conversation_id` is empty, `num_turns`
 * and every token count 0). It lists model groups, each with a weekly and a 5-hour bucket, and gives
 * what is LEFT (`remaining_fraction`), so the bar is one minus it. The group's name leads the label
 * only when there is more than one group, since one group is just the account's plan.
 */
export function antigravityLimitsReading(stdout: string): Reading | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { return null; }
  const groups = list(obj(obj(obj(parsed).command).data).groups);
  const several = groups.length > 1;
  const windows = groups.flatMap((g) => list(g.buckets).flatMap((b) => {
    const left = b.remaining_fraction;
    if (typeof left !== "number" || !Number.isFinite(left)) return [];
    const kind = str(b.window);
    const label = WINDOW_MINUTES[kind] ? windowLabelForMinutes(WINDOW_MINUTES[kind]) : str(b.name) || kind || "Plan";
    const reset = Date.parse(str(b.reset_time));
    return [{
      id: str(b.id) || `${str(g.name)}:${kind}`,
      label: several && str(g.name) ? `${str(g.name)} ${label.toLowerCase()}` : label,
      utilization: Math.min(100, Math.max(0, (1 - left) * 100)),
      resetsAt: Number.isFinite(reset) ? reset : null,
    }];
  }));
  if (windows.length === 0) return null;
  const spent = windows.find((w) => w.utilization >= 100);
  return {
    subscriptionType: null, organization: null, windows,
    alert: spent ? "exceeded" : "none", alertWindow: spent?.id ?? null,
    unavailable: null, detail: null,
  };
}

/** Asks agy for its plan limits, or null when agy is not installed. A run that fails, times out or answers something else is
 *  `unreadable`, with the CLI's own first line where it printed one. */
export async function readAntigravityLimits(bin: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = ANTIGRAVITY_USAGE_TIMEOUT_MS): Promise<Reading | null> {
  const t = spawnTarget(bin, ["-p", "/usage", "--output-format", "json"], { env });
  let out = "";
  let said = "";
  try {
    out = (await execProbe(t.command, t.args, { timeout: timeoutMs, env, ...t.options })).stdout;
  } catch (e) {
    const { code, stdout, stderr } = e as { code?: unknown; stdout?: unknown; stderr?: unknown };
    if (code === "ENOENT") return null;
    out = typeof stdout === "string" ? stdout : "";
    said = typeof stderr === "string" ? stderr : "";
  }
  const reading = antigravityLimitsReading(out);
  if (reading) return reading;
  const line = (said || out).split("\n").map((l) => l.trim()).find(Boolean) ?? null;
  return {
    subscriptionType: null, organization: null, windows: [], alert: "none", alertWindow: null,
    unavailable: "unreadable", detail: line && line.length <= 200 ? line : null,
  };
}
