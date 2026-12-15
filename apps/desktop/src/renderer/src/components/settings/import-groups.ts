import type { ImportMatch, ImportNewSpace, ImportProject } from "@realm/contracts";

/**
 * How the import preview files sessions: one group per place they will go, decided once per group.
 *
 * A session the matcher placed in an existing space is in that space's group. One with no space but
 * a project folder is in its project's group, which the user can make a space for or leave in the
 * catch-all. The rest (scratch, the home folder, a folder of repos) go to the catch-all.
 */
export type GroupRow = { key: string; match: ImportMatch; project: ImportProject | null };

/** A destination the user can pick: a real space, or a profile's catch-all (made on import). */
export type Target = { spaceId: string | null; profileId: string | null };
/** A project group's decision: make a space in its folder, or send it to a target like any group. */
export type Choice = Target | { create: true };

export type ImportGroup<T extends GroupRow> = {
  key: string;
  rows: T[];
  /** The catch-all's profile, which is also where a new space for this group goes. */
  profileId: string | null;
} & (
  | { kind: "space"; spaceId: string }
  | { kind: "project"; root: string; name: string; git: boolean;
    /** Repos inside this one whose sessions are filed here, and how many each holds. */
    nested: { root: string; name: string; rows: number }[];
    /** The outer project this one was split out of, so it can be put back. */
    splitFrom: string | null }
  | { kind: "catch-all" }
);

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

/** Sessions grouped, the biggest first within each kind: existing spaces, then projects, then the
 *  catch-all. `split` holds the nested repos the user chose to file on their own. */
export function groupByProject<T extends GroupRow>(rows: readonly T[], split: ReadonlySet<string>): ImportGroup<T>[] {
  const groups = new Map<string, ImportGroup<T>>();
  for (const row of rows) {
    const profileId = row.match.fallbackProfileId;
    const p = row.project;
    if (row.match.spaceId) {
      const key = `space:${row.match.spaceId}`;
      const g = groups.get(key) ?? { key, rows: [], profileId, kind: "space" as const, spaceId: row.match.spaceId };
      g.rows.push(row); groups.set(key, g);
    } else if (p) {
      const own = p.nested !== null && split.has(p.nested);
      const root = own ? p.nested! : p.root;
      const key = `project:${profileId ?? ""}:${root}`;
      const g = groups.get(key) ?? { key, rows: [], profileId, kind: "project" as const, root, name: baseName(root), git: p.git, nested: [], splitFrom: own ? p.root : null };
      g.rows.push(row); groups.set(key, g);
      if (g.kind === "project" && !own && p.nested) {
        const n = g.nested.find((x) => x.root === p.nested);
        if (n) n.rows++; else g.nested.push({ root: p.nested, name: baseName(p.nested), rows: 1 });
      }
    } else {
      const key = `catch-all:${profileId ?? ""}`;
      const g = groups.get(key) ?? { key, rows: [], profileId, kind: "catch-all" as const };
      g.rows.push(row); groups.set(key, g);
    }
  }
  const rank = { space: 0, project: 1, "catch-all": 2 } as const;
  return [...groups.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.rows.length - a.rows.length);
}

/**
 * What a group does when the user has not said. Not every folder deserves a space, and no size
 * threshold says which do, so only a git repo with several sessions starts as a new space: a repo is
 * a project by its own account, and one session is as likely an errand as a project.
 */
export function defaultChoice(group: ImportGroup<GroupRow>): Choice {
  if (group.kind === "space") return { spaceId: group.spaceId, profileId: null };
  if (group.kind === "project" && group.git && group.rows.length >= 2 && group.profileId) return { create: true };
  return { spaceId: null, profileId: group.profileId };
}

/** The choice as `import.apply` takes it. */
export function wireTarget(group: ImportGroup<GroupRow>, choice: Choice): Target & { newSpace?: ImportNewSpace } {
  if ("create" in choice) {
    if (group.kind !== "project") return { spaceId: null, profileId: group.profileId };
    return { spaceId: null, profileId: group.profileId, newSpace: { root: group.root, name: group.name } };
  }
  return choice;
}
