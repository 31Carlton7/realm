import { displayKeyChord, type BrowserMenuState } from "@realm/contracts";
import type { MenuItem } from "../../components/Menu";
import { capabilities } from "../../platform";

/**
 * The browser pane's ⋯ menu (Plan 26 W7b), as `Menu` rows. Each row hands `pick` the choice it
 * names, and the pane runs it. The menu keeps clear of the page under it as every anchored surface
 * does (`use-anchored-popover.ts`), since the page's native view paints over anything drawn there.
 *
 * Left out on purpose: importing another browser's cookies or passwords (Plan 26 D3 — it would hand
 * every agent the user's real sessions, the boundary the partition exists to keep).
 */

export type BrowserMenuChoice =
  | { kind: "open-incognito" }
  | { kind: "open-external" }
  | { kind: "find" }
  | { kind: "print" }
  | { kind: "zoom"; step: "in" | "out" | "reset" }
  | { kind: "device"; preset: DeviceSize | null }
  | { kind: "screenshot" }
  | { kind: "annotate" }
  | { kind: "save-download"; id: string }
  | { kind: "show-download"; id: string }
  | { kind: "history"; index: number }
  | { kind: "clear-data" }
  | { kind: "share-signin"; profileId: string }
  | { kind: "settings" };

export type DeviceSize = "phone" | "tablet" | "desktop";

/** Device size's rows, in the order a layout is usually checked at. The widths are main's
 *  (`DEVICE_PRESETS`); they are printed here because a row that says "iPhone" and not how wide is a
 *  row that has to be tried to be understood. */
export const DEVICE_ROWS: readonly { id: DeviceSize; label: string }[] = [
  { id: "phone", label: "iPhone · 390px" },
  { id: "tablet", label: "iPad · 820px" },
  { id: "desktop", label: "Desktop · 1440px" },
];

export type BrowserMenuInput = BrowserMenuState & {
  /** The pane has a page. With none, everything that acts on a page is drawn and disabled. */
  hasPage: boolean;
  /** The preset the page is shown at, or null when it fits the pane. */
  device: DeviceSize | null;
  /** The page it is on, as the History submenu names it: its title, or its address without one. */
  current: string;
};

const percent = (factor: number) => `${Math.round(factor * 100)}%`;

export function browserMenuItems(s: BrowserMenuInput, pick: (choice: BrowserMenuChoice) => void): MenuItem[] {
  const page = s.hasPage;
  const atActualSize = Math.abs(s.zoom - 1) < 0.001;
  const row = (label: string, choice: BrowserMenuChoice, more: Partial<Extract<MenuItem, { onSelect: () => void }>> = {}): MenuItem =>
    ({ label, onSelect: () => pick(choice), ...more });
  return [
    row("Open in incognito tab", { kind: "open-incognito" }, { disabled: !page }),
    row(`Open in ${s.defaultBrowser ?? "default browser"}`, { kind: "open-external" }, { disabled: !page }),
    { kind: "separator" },
    // Shown with its shortcut, which the pane binds whether the keyboard is in the page or the chrome.
    row("Find in page…", { kind: "find" }, { disabled: !page, kbd: displayKeyChord("mod+f") }),
    row("Print…", { kind: "print" }, { disabled: !page }),
    { kind: "separator" },
    row("Zoom out", { kind: "zoom", step: "out" }, { disabled: !(page && s.canZoomOut) }),
    // The level rides on the row that names it: "Actual size (125%)" says where the page is and what
    // the row would undo, and at 100% there is nothing to undo.
    row(`Actual size (${percent(s.zoom)})`, { kind: "zoom", step: "reset" }, { disabled: !page || atActualSize }),
    row("Zoom in", { kind: "zoom", step: "in" }, { disabled: !(page && s.canZoomIn) }),
    // Beside zoom, because both are how the page is shown rather than what it is. Ticked like a choice
    // of one: the pane, or one of three widths.
    { kind: "submenu", label: "Device size", disabled: !page, items: [
      row("Fit the pane", { kind: "device", preset: null }, { checked: s.device === null }),
      { kind: "separator" },
      ...DEVICE_ROWS.map((d) => row(d.label, { kind: "device", preset: d.id }, { checked: s.device === d.id })),
    ] },
    { kind: "separator" },
    row("Take a screenshot", { kind: "screenshot" }, { disabled: !page }),
    row("Pin elements to send together", { kind: "annotate" }, { disabled: !page }),
    { kind: "separator" },
    { kind: "submenu", label: "Downloads", items: downloadRows(s, row) },
    { kind: "submenu", label: "History", disabled: !page, items: historyRows(s, row) },
    { kind: "separator" },
    // Each profile has its own cookie jar (Plan 27 Phase 2), and this copies the page's site's sign-in
    // into another profile's. Offered only where there IS another profile: with one, the row is not
    // drawn at all rather than drawn disabled, since nothing could ever enable it. Neither it nor the
    // clear is drawn in an incognito tab: its sign-ins must not reach a jar that is kept, and closing
    // the last incognito tab is its clear.
    // A share hands a sign-in to another profile and a clear signs the profile out of every site, so
    // both are the person's to press, never an agent's (`noAgent`).
    ...(!s.incognito && s.shareTargets.length > 0 ? [{ kind: "submenu" as const, label: "Share this site's sign-in with", disabled: !page,
      items: s.shareTargets.map((p) => row(p.name, { kind: "share-signin", profileId: p.id }, { noAgent: "browser sign-in share" })) }] : []),
    // The confirm that follows names the consequence; the ellipsis says there is one to read.
    ...(s.incognito ? [] : [row("Clear browsing data…", { kind: "clear-data" }, { noAgent: "clear browsing data" })]),
    row("Browser settings", { kind: "settings" }),
  ];
}

type Row = (label: string, choice: BrowserMenuChoice, more?: Partial<Extract<MenuItem, { onSelect: () => void }>>) => MenuItem;

/**
 * What this pane blocked, then what it saved. The verbs keep the two apart: a blocked file can be
 * SAVED, the same consent the download bar's button gives and so the person's alone, and a saved one
 * can be SHOWN in the Finder.
 */
function downloadRows(s: BrowserMenuInput, row: Row): MenuItem[] {
  const blocked = [...s.blocked].reverse().map((b) => row(`Save ${b.name}`, { kind: "save-download", id: b.id }, { noAgent: "blocked download" }));
  const saved = [...s.saved].reverse().map((d) => row(`Show ${d.name} in ${capabilities().fileManager}`, { kind: "show-download", id: d.id }));
  if (blocked.length === 0 && saved.length === 0) return [{ label: "Nothing downloaded in this pane", onSelect: () => {}, disabled: true }];
  return [...blocked, ...(blocked.length > 0 && saved.length > 0 ? [{ kind: "separator" } as const] : []), ...saved];
}

/**
 * This pane's own trail, newest at the top: the pages ahead of it (farthest first), the page it is on
 * — ticked, and not a row to choose — then the pages behind it, nearest first. Both halves come from
 * `historyTrail`, the back/forward menu's own reading of the view.
 */
function historyRows(s: BrowserMenuInput, row: Row): MenuItem[] {
  return [
    ...[...s.forward].reverse().map((r) => row(r.label, { kind: "history", index: r.index })),
    { label: s.current || "This page", onSelect: () => {}, checked: true, disabled: true },
    ...s.back.map((r) => row(r.label, { kind: "history", index: r.index })),
  ];
}
