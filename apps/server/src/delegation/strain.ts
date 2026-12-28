import { AGENT_META, type AgentKind, type MemoryPressure, type PlanLimits } from "@realm/contracts";

/**
 * What a new sub-agent adds to: its lead's open runs, the whole tree's, how deep it sits, the Mac's
 * memory and the plan it spends from. Realm warns on these instead of refusing a sub-agent: `words` is
 * the line the spawn result carries, or null when there is nothing to say.
 */
export type Strain = {
  running: number;
  treeRunning: number;
  depth: number;
  memory: MemoryPressure;
  plan: { label: string; percent: number } | null;
  words: string | null;
};

export const STRAIN_TREE_RUNNING = 10;
export const STRAIN_DEPTH = 3;
export const STRAIN_PLAN_PERCENT = 80;

export function strainWords(s: Omit<Strain, "words">, onMac: number): string | null {
  const lines: string[] = [];
  const agents = `${onMac} agent${onMac === 1 ? "" : "s"} running`;
  if (s.memory === "warn") lines.push(`Memory is tight (${agents}). Start more only if they are needed.`);
  if (s.memory === "critical") lines.push(`Memory is critical (${agents}). New sub-agents wait for the Mac before they start; start more only if they are needed.`);
  if (s.plan && s.plan.percent >= STRAIN_PLAN_PERCENT) lines.push(`Your ${s.plan.label}; each sub-agent spends from it.`);
  if (s.depth >= STRAIN_DEPTH) lines.push(`This agent is ${s.depth} levels below the session the user is in.`);
  if (s.treeRunning > STRAIN_TREE_RUNNING) lines.push(`${s.treeRunning} sub-agents are running in this tree.`);
  return lines.length > 0 ? lines.join(" ") : null;
}

/** The fullest window of the plan this kind runs on, as "Claude plan is at 86% of its 5-hour window".
 *  Codex lists one row per login, freshest first; the first is the one a new child is most likely on. */
export function planStrain(kind: AgentKind, plans: readonly PlanLimits[]): Strain["plan"] {
  const row = plans.find((p) => p.agentKind === kind);
  let top: { label: string; utilization: number } | null = null;
  for (const w of row?.windows ?? []) {
    if (w.utilization !== null && (top === null || w.utilization > top.utilization)) top = { label: w.label, utilization: w.utilization };
  }
  if (!top) return null;
  const percent = Math.round(top.utilization);
  return { label: `${AGENT_META[kind].label} plan is at ${percent}% of its ${top.label} window`, percent };
}
