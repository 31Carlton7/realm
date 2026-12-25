import { planLabel } from "@realm/contracts";

/** What a dollar on the Usage page and a teammate's meter is. Worded for the plan the reader is actually on, where Realm knows it. */
export function basisLine(claudePlan: string | null): string {
  const plan = planLabel("claude", claudePlan);
  return plan
    ? `Priced at API list rates. On ${plan} that is what the work would have cost, not what you pay.`
    : "Priced at API list rates — what the work would have cost, not a bill.";
}
