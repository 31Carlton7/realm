/** What the column groups a space's sessions by, from "Group sessions by" in its "···" menu. */
export const SESSION_GROUPINGS = ["project", "host", "teammate"] as const;
export type SessionGrouping = (typeof SESSION_GROUPINGS)[number];

/** The words the menu names each grouping by. */
export const SESSION_GROUPING_LABEL: Record<SessionGrouping, string> = {
  project: "Project",
  host: "Where it runs",
  teammate: "Teammate",
};

export function isSessionGrouping(v: unknown): v is SessionGrouping {
  return typeof v === "string" && (SESSION_GROUPINGS as readonly string[]).includes(v);
}
