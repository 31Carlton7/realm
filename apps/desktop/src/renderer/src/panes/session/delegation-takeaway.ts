import { REPORT_VERDICT, reportTakeaway, type DelegationGroup } from "@realm/contracts";
import { reportSummary } from "../agents-tab/subagent-state";

type Member = DelegationGroup["members"][number];

/** The member's verdict word, when its report opens with one. */
export function memberVerdict(member: Member): string | null {
  return member.outcome === "done" ? member.summary?.match(REPORT_VERDICT)?.[1] ?? null : null;
}

/** One plain sentence with the result, with the markup taken out. A group stored before the server sent
 *  `takeaway` reads it from its clipped summary as the server would. */
export function memberTakeaway(member: Member): string {
  return reportSummary(member.takeaway || reportTakeaway(member.summary ?? "") || "");
}

/** The takeaway without a leading "Done." when the label beside it already says Done. */
export function withoutLabel(text: string, label: string | null): string {
  if (!label) return text;
  const word = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`^${word}\\s*[.:-]\\s*`, "i"), "");
}

/** The takeaway as a row shows it: without the label beside it, and opening on a capital, since an
 *  older report's sentence after "Short answer:" often starts lowercase. A file name stays as written. */
export function shownTakeaway(member: Member, label: string | null): string {
  const text = withoutLabel(memberTakeaway(member), label);
  return /^[a-z]+(?![\w.\/-])/.test(text) ? text[0]!.toUpperCase() + text.slice(1) : text;
}
