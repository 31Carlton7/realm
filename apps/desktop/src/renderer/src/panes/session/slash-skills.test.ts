import { expect, it } from "vitest";
import { externalSkillRow, skillRow } from "../../state/store.test-fakes";
import { SLASH_SKILL_CAP, indexSlashSkills, slashSkillGroups } from "./slash-skills";

const claude = (id: string, extra = {}) => externalSkillRow(id, { kind: "user", key: "claude", label: "~/.claude/skills", root: "/home/.claude/skills" }, extra);

/* The live check (`slash-skills-live.mjs`) proves the list in the app with a handful of skills. What it
   cannot see is a machine with hundreds: the cap, and the order the issue asked for at that size. */
it("puts skills on in this space first, groups the rest by source, and caps what it draws", () => {
  const skills = [
    ...Array.from({ length: 300 }, (_, i) => claude(`claude.tool-${String(i).padStart(3, "0")}`)),
    skillRow("zeta-notes", { enabled: false }),
    skillRow("alpha-review", { enabled: true }),
    skillRow("broken", { valid: false, enabled: true }),
  ];
  const all = slashSkillGroups(indexSlashSkills(skills), "");
  expect(all.groups.map((g) => g.label)).toEqual(["On in this space", "Realm skills", "Claude skills"]);
  expect(all.shown[0]!.id).toBe("alpha-review");
  expect(all.shown.some((s) => s.id === "broken")).toBe(false);
  expect(all.shown).toHaveLength(SLASH_SKILL_CAP);
  expect(all.more).toBe(302 - SLASH_SKILL_CAP);
});

it("ranks a typed word on the name before the description, and still finds a skipped-letter name", () => {
  const skills = [
    skillRow("ui-design", { enabled: false, description: "Build interfaces" }),
    skillRow("notes", { enabled: false, description: "Write ui copy" }),
    skillRow("unrelated", { enabled: false, description: "Nothing here" }),
  ];
  const index = indexSlashSkills(skills);
  expect(slashSkillGroups(index, "ui").shown.map((s) => s.id)).toEqual(["ui-design"]);
  expect(slashSkillGroups(index, "copy").shown.map((s) => s.id)).toEqual(["notes"]);
  expect(slashSkillGroups(index, "uidsn").shown.map((s) => s.id)).toEqual(["ui-design"]);
  expect(slashSkillGroups(index, "qqq").shown).toEqual([]);
  // Two letters search names only, and a match that is not on a name lights nothing unasked.
  expect(slashSkillGroups(index, "ui").named).toBe(true);
  expect(slashSkillGroups(index, "co").shown).toEqual([]);
  expect(slashSkillGroups(index, "copy").named).toBe(false);
});
