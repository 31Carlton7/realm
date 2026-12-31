import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/* Every menu row only the person may press, by the source line that draws it. app-drive.ts refuses
   an agent's click, focus or key on anything under `[data-no-agent]`, and Menu sets that attribute
   from `noAgent` (or `danger`). A row that loses its mark here becomes pressable by an agent, so
   this list is the review: a mark removed fails, and a new person-only row belongs on it. */
const ROWS: { file: string; row: string; mark: string }[] = [
  { file: "components/sidebar/space-menu.tsx", row: `label: "Delete space…"`, mark: `noAgent: "space deletion"` },
  { file: "components/sidebar/ItemContextMenu.tsx", row: "destinations.map((sp) => ({ label: sp.name", mark: `noAgent: "move to space"` },
  { file: "components/sidebar/ItemContextMenu.tsx", row: `label: "Delete"`, mark: "danger: true" },
  { file: "components/sidebar/ItemContextMenu.tsx", row: "<strong>Really delete?</strong>", mark: "danger: true" },
  { file: "components/PanelBar.tsx", row: `label: "Delete"`, mark: "danger: true" },
  { file: "components/PanelBar.tsx", row: "<strong>Really delete?</strong>", mark: "danger: true" },
  { file: "components/PaneTabs.tsx", row: "Really delete ${menuTab.title}?", mark: "danger: true" },
  { file: "components/file-menu.ts", row: `label: "Share…"`, mark: `noAgent: "share"` },
  { file: "components/file-menu.ts", row: `label: "Remove from Library"`, mark: "danger: true" },
  { file: "components/viewer/MediaViewer.tsx", row: `label: "Share…"`, mark: `noAgent: "share"` },
  { file: "components/settings/SkillsPanel.tsx", row: `inherited ? "Move to this space…" : "Move to profile…"`, mark: `noAgent: "skill reach"` },
  { file: "components/settings/bundled-update.tsx", row: `label: "Update to Realm’s version…"`, mark: `noAgent: "replaces an edited skill"` },
  { file: "components/settings/ScriptsPanel.tsx", row: `label: "Remove…"`, mark: "danger: true" },
  { file: "panes/library/SkillViewer.tsx", row: `inherited ? "Move to this space…" : "Move to profile…"`, mark: `noAgent: "skill reach"` },
  { file: "panes/space/SpaceSkills.tsx", row: `inherited ? "Move to this space…" : "Move to profile…"`, mark: `noAgent: "skill reach"` },
  { file: "panes/documents/shown-file.ts", row: `label: "Share…"`, mark: `noAgent: "share"` },
  { file: "panes/session/PathMenu.tsx", row: `label: "Share…"`, mark: `noAgent: "share"` },
  { file: "panes/session/SessionPane.tsx", row: `label: "Share as web page…"`, mark: `noAgent: "session share"` },
  { file: "components/session-actions.tsx", row: `"Making a PDF…" : "Share"`, mark: `noAgent: "session share"` },
  { file: "components/session-actions.tsx", row: "label: sp.name", mark: `noAgent: "move to space"` },
  { file: "components/session-actions.tsx", row: `label: "Delete"`, mark: "danger: true" },
  { file: "components/session-actions.tsx", row: "<strong>Really delete?</strong>", mark: "danger: true" },
  { file: "panes/session/MachineChip.tsx", row: "label: h.name", mark: `noAgent: "computer choice"` },
  { file: "panes/session/MachineChip.tsx", row: `label: "Add a computer…"`, mark: `noAgent: "computer choice"` },
  { file: "panes/session/Composer.tsx", row: `label: "Select in Realm"`, mark: `noAgent: "element picker"` },
  { file: "panes/session/Composer.tsx", row: "label: `Move to ${sp.name}`", mark: `noAgent: "move to space"` },
  { file: "panes/session/Composer.tsx", row: "label: m.label, icon: <ModeMark", mark: `noAgent: "session mode"` },
  { file: "panes/session/Composer.tsx", row: "label: m.label, checked: current === m.id", mark: `noAgent: "permission mode"` },
  { file: "panes/teammate/TeammateHead.tsx", row: `label: "Make Lead"`, mark: `noAgent: "team lead"` },
  { file: "panes/teammate/TeammateHead.tsx", row: `label: "Not the Lead"`, mark: `noAgent: "team lead"` },
  { file: "panes/teammate/TeammateHead.tsx", row: `label: "Archive"`, mark: `noAgent: "teammate archive"` },
  { file: "panes/schedules/SchedulesPage.tsx", row: `label: "Run now"`, mark: `noAgent: "scheduled run"` },
  { file: "panes/schedules/SchedulesPage.tsx", row: `label: "Resume"`, mark: `noAgent: "scheduled run"` },
  { file: "panes/schedules/SchedulesPage.tsx", row: `label: "Delete task…"`, mark: "danger: true" },
  { file: "panes/schedules/SchedulesPage.tsx", row: "Really delete ${schedule.title}?", mark: "danger: true" },
  { file: "panes/schedules/ScheduleRunPicker.tsx", row: "label: m.label, checked: m.id === mode", mark: `noAgent: "permission mode"` },
  { file: "panes/code-review/PrColumn.tsx", row: `label: "Sign in again in a terminal…"`, mark: `noAgent: "GitHub sign-in"` },
  { file: "panes/connections/ConnectionDetail.tsx", row: `label: "Sign out"`, mark: `noAgent: "connection sign-out"` },
  { file: "panes/connections/ConnectionDetail.tsx", row: `label: "Every space"`, mark: `noAgent: "connection reach"` },
  { file: "panes/connections/ConnectionDetail.tsx", row: "label: spaceName", mark: `noAgent: "connection reach"` },
  { file: "panes/settings/FailoverPanel.tsx", row: "label: AGENT_META[k].label", mark: `noAgent: "failover engine"` },
  { file: "panes/settings/FailoverPanel.tsx", row: "label: `Remove ${meta.label}`", mark: "danger: true" },
  { file: "panes/settings/CloudAccountsSection.tsx", row: `label: "Disconnect"`, mark: `noAgent: "cloud account"` },
  { file: "panes/settings/CloudAccountsSection.tsx", row: `label: "Remove"`, mark: "danger: true" },
  { file: "panes/settings/ComputersSection.tsx", row: `label: "Remove"`, mark: "danger: true" },
  { file: "panes/settings/EngineAccounts.tsx", row: `label: "Remove…"`, mark: "danger: true" },
  { file: "panes/settings/PasswordsSection.tsx", row: `label: "Add password…"`, mark: `noAgent: "saved password"` },
  { file: "panes/settings/PasswordsSection.tsx", row: `noAgent: "import passwords"`, mark: `noAgent: "import passwords"` },
  { file: "panes/settings/PasswordsSection.tsx", row: `label: "Remove"`, mark: "danger: true" },
  { file: "panes/simulator/SimulatorBar.tsx", row: `label: "Paste this Mac's clipboard into the device"`, mark: `noAgent: "clipboard"` },
  { file: "panes/simulator/SimulatorBar.tsx", row: `label: "Copy the device's clipboard"`, mark: `noAgent: "clipboard"` },
  { file: "panes/simulator/SimulatorBar.tsx", row: `label: "Open the clipboard's link on the device"`, mark: `noAgent: "clipboard"` },
  { file: "panes/simulator/SimulatorBar.tsx", row: "${permission} for ${app.name}`", mark: `noAgent: "device permission"` },
  { file: "panes/simulator/SimulatorBar.tsx", row: `label: "Launch with this Mac's webcam"`, mark: `noAgent: "webcam"` },
  { file: "panes/machine/MachineBar.tsx", row: "overflow.map((a): MenuItem =>", mark: "noAgent: a.noAgent" },
  { file: "panes/machine/MachineBar.tsx", row: `noAgent: on ?`, mark: `"machine stop"` },
  { file: "panes/machine/MachineBar.tsx", row: "title={a.title}", mark: "data-no-agent={a.noAgent}" },
  { file: "panes/machine/MachineBar.tsx", row: `label: "Paste into this machine"`, mark: `noAgent: "clipboard"` },
  { file: "panes/browser/browser-menu.ts", row: `{ kind: "share-signin", profileId: p.id }`, mark: `noAgent: "browser sign-in share"` },
  { file: "panes/browser/browser-menu.ts", row: `row("Clear browsing data…"`, mark: `noAgent: "clear browsing data"` },
  { file: "panes/browser/browser-menu.ts", row: `{ kind: "save-download", id: b.id }`, mark: `noAgent: "blocked download"` },
];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = (file: string) => readFileSync(join(root, file), "utf8");

describe("menu rows only the person may press", () => {
  it.each(ROWS)("$file: $row keeps $mark", ({ file, row, mark }) => {
    const lines = source(file).split("\n").filter((line) => line.includes(row));
    expect(lines.length, `no line draws ${row} any more; update this list`).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain(mark);
  });

  it("a password's row menu marks every row it draws, submenus included", () => {
    const text = source("panes/settings/PasswordsSection.tsx");
    expect(text).toContain("it.kind === \"submenu\" ? { ...it, items: marked(it.items) }");
    expect(text).toContain("{ ...it, noAgent }");
    expect(text).toContain("items={marked(items)}");
  });
});
