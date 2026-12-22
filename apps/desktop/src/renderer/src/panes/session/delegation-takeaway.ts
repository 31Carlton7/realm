import { REPORT_VERDICT, reportTakeaway, type DelegationGroup } from "@realm/contracts";
import { reportSummary } from "../agents-tab/subagent-state";

type Member = DelegationGroup["members"][number];

/** The member's verdict word, when its report opens with one. */
export function memberVerdict(member: Member): string | null {
  return member.outcome === "done" ? member.summary?.match(REPORT_VERDICT)?.[1] ?? null : null;
}

/** One plain sentence with the result. A group stored before the server sent `takeaway` reads it from
 *  its clipped summary as the server would, with the markup taken out. */
export function memberTakeaway(member: Member): string {
  return member.takeaway || reportSummary(reportTakeaway(member.summary ?? "") ?? "");
}

/** The takeaway without a leading "Done." when the label beside it already says Done. */
export function withoutLabel(text: string, label: string | null): string {
  if (!label) return text;
  const word = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`^${word}\\s*[.:-]\\s*`, "i"), "");
}
