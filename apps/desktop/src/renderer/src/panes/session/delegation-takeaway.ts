import type { DelegationGroup } from "@realm/contracts";
import { reportSummary } from "../agents-tab/subagent-state";

type Member = DelegationGroup["members"][number];

/** A verdict an author puts on its own first line. The card says it ahead of the takeaway. */
export const REPORT_VERDICT = /^\*\*(Passed|Done|[1-9][0-9]* to fix)\*\*[ \t]*\r?\n+/;

/** The member's verdict word, when its report opens with one. */
export function memberVerdict(member: Member): string | null {
  return member.outcome === "done" ? member.summary?.match(REPORT_VERDICT)?.[1] ?? null : null;
}

/** One plain sentence with the result. A group stored before the server sent `takeaway` falls back to
 *  the first sentence of its clipped summary. */
export function memberTakeaway(member: Member): string {
  if (member.takeaway) return member.takeaway;
  const plain = reportSummary((member.summary ?? "").replace(REPORT_VERDICT, ""));
  return /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
}

/** The takeaway without a leading "Done." when the label beside it already says Done. */
export function withoutLabel(text: string, label: string | null): string {
  if (!label) return text;
  const word = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`^${word}\\s*[.:-]\\s*`, "i"), "");
}
