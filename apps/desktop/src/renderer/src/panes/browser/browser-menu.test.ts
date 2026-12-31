import { describe, expect, it } from "vitest";
import type { MenuItem } from "../../components/Menu";
import { browserMenuItems as buildMenu, type BrowserMenuChoice, type BrowserMenuInput } from "./browser-menu";

const input = (over: Partial<BrowserMenuInput> = {}): BrowserMenuInput => ({
  zoom: 1, canZoomIn: true, canZoomOut: true, back: [], forward: [], blocked: [], saved: [], shareTargets: [], incognito: false, defaultBrowser: null,
  hasPage: true, current: "Sign in", device: null, ...over,
});

/** The rows as drawn, each with what pressing it hands the pane (`choice`) and whether it is live. */
type Row = { label?: string; enabled: boolean; checked?: boolean; noAgent?: string; submenu?: Row[]; choice?: BrowserMenuChoice };
const read = (items: MenuItem[]): Row[] => items.map((it): Row => {
  if (it.kind === "separator") return { enabled: false };
  if (it.kind === "header" || it.kind === "field") return { label: it.label, enabled: false };
  if (it.kind === "submenu") return { label: it.label, enabled: !it.disabled, submenu: read(it.items) };
  let choice: BrowserMenuChoice | undefined;
  picked = (c) => { choice = c; };
  it.onSelect();
  return { label: String(it.label), enabled: !it.disabled, ...(it.checked !== undefined ? { checked: it.checked } : {}), ...(it.noAgent ? { noAgent: it.noAgent } : {}), ...(choice ? { choice } : {}) };
});
let picked: (c: BrowserMenuChoice) => void = () => {};
const browserMenuItems = (s: BrowserMenuInput) => buildMenu(s, (c) => picked(c));
const rows = (items: MenuItem[]): Row[] => read(items);
const byLabel = (items: MenuItem[], label: string) => rows(items).find((r) => r.label === label)!;
/** Every live row's choice, submenus included. */
const choices = (list: Row[]): BrowserMenuChoice[] => list.flatMap((r) => [...(r.choice && r.enabled ? [r.choice] : []), ...(r.submenu ? choices(r.submenu) : [])]);

describe("browserMenuItems", () => {
  it("lists the browser's controls in the order a browser's menu does — and no cookie import", () => {
    const labels = rows(browserMenuItems(input())).map((r) => r.label ?? "—");
    expect(labels).toEqual([
      "Open in incognito tab", "Open in default browser", "—", "Find in page…", "Print…", "—", "Zoom out", "Actual size (100%)", "Zoom in", "Device size", "—",
      "Take a screenshot", "Pin elements to send together", "—", "Downloads", "History", "—", "Clear browsing data…", "Browser settings",
    ]);
    // Plan 26 D3: importing another browser's cookies or passwords would hand every agent the user's
    // real sessions. It is not offered, disabled or otherwise.
    expect(JSON.stringify(browserMenuItems(input()))).not.toMatch(/import|password/i);
  });

  it("every live row hands the pane something it knows how to run", () => {
    const all = choices(rows(browserMenuItems(input({
      zoom: 1.5,
      back: [{ index: 0, label: "Home" }], forward: [{ index: 2, label: "Docs" }],
      blocked: [{ id: "bd_1", name: "week-3.pdf", ts: 1 }], saved: [{ id: "sd_1", name: "report.pdf", path: "/p/report.pdf", ts: 2 }],
      shareTargets: [{ id: "pSchool", name: "School" }],
    }))));
    expect(all.map((c) => c.kind)).toEqual(expect.arrayContaining([
      "open-incognito", "open-external", "find", "print", "zoom", "device", "screenshot", "annotate", "save-download", "show-download", "history", "clear-data", "share-signin", "settings",
    ]));
    expect(all).toEqual(expect.arrayContaining([
      { kind: "zoom", step: "in" }, { kind: "zoom", step: "out" }, { kind: "zoom", step: "reset" },
      { kind: "save-download", id: "bd_1" }, { kind: "show-download", id: "sd_1" },
      { kind: "history", index: 0 }, { kind: "history", index: 2 }, { kind: "share-signin", profileId: "pSchool" },
    ]));
  });

  it("keeps an agent off the rows that hand out or wipe the person's sign-ins, or save what a page pushed", () => {
    /* THE mutant: drop a `noAgent`. An agent driving Realm's window could then share a site's sign-in
       into another profile, clear every site's sign-in, or save a download the browser blocked. */
    const list = rows(browserMenuItems(input({
      blocked: [{ id: "bd_1", name: "week-3.pdf", ts: 1 }], shareTargets: [{ id: "pSchool", name: "School" }],
    })));
    const marked = (l: Row[]): string[] => l.flatMap((r) => [...(r.noAgent ? [r.label!] : []), ...(r.submenu ? marked(r.submenu) : [])]);
    expect(marked(list)).toEqual(["Save week-3.pdf", "School", "Clear browsing data…"]);
  });

  it("names the Mac's default browser when main knows it, and needs a page to open", () => {
    expect(byLabel(browserMenuItems(input({ defaultBrowser: "Google Chrome" })), "Open in Google Chrome")).toMatchObject({ choice: { kind: "open-external" }, enabled: true });
    expect(byLabel(browserMenuItems(input({ hasPage: false })), "Open in default browser").enabled).toBe(false);
    // Offered in an incognito tab too: it is the user's own press, and main writes no history for it.
    expect(choices(rows(browserMenuItems(input({ incognito: true }))))).toContainEqual({ kind: "open-external" });
  });

  it("offers to share this site's sign-in with each OTHER profile — the profile is what the row answers with", () => {
    const items = browserMenuItems(input({ shareTargets: [{ id: "pWork", name: "Work" }, { id: "pSchool", name: "School" }] }));
    const share = byLabel(items, "Share this site's sign-in with");
    expect(share.enabled).toBe(true);
    expect(share.submenu!.map((r) => [r.label, r.choice])).toEqual([
      ["Work", { kind: "share-signin", profileId: "pWork" }], ["School", { kind: "share-signin", profileId: "pSchool" }],
    ]);
    // It sits with the other things about the browser's data, just above Clear browsing data.
    const labels = rows(items).map((r) => r.label ?? "—");
    expect(labels.indexOf("Share this site's sign-in with")).toBe(labels.indexOf("Clear browsing data…") - 1);
    // A blank tab has no site whose sign-in could be shared.
    expect(byLabel(browserMenuItems(input({ hasPage: false, shareTargets: [{ id: "pWork", name: "Work" }] })), "Share this site's sign-in with").enabled).toBe(false);
  });

  it("in an incognito tab, keeps Open in incognito tab and draws neither the share nor the clear", () => {
    const items = browserMenuItems(input({ incognito: true, shareTargets: [{ id: "pWork", name: "Work" }] }));
    const labels = rows(items).map((r) => r.label);
    expect(labels).toContain("Open in incognito tab");
    expect(labels).not.toContain("Share this site's sign-in with");
    expect(labels).not.toContain("Clear browsing data…");
    expect(choices(rows(items))).not.toContainEqual({ kind: "clear-data" });
    expect(byLabel(items, "Open in incognito tab").choice).toEqual({ kind: "open-incognito" });
  });

  it("with one profile there is no other to share with, and the row is not drawn at all", () => {
    expect(rows(browserMenuItems(input())).some((r) => r.label === "Share this site's sign-in with")).toBe(false);
  });

  it("with no page, only what is not about a page stays live", () => {
    const items = browserMenuItems(input({ hasPage: false }));
    for (const label of ["Open in incognito tab", "Find in page…", "Print…", "Zoom out", "Zoom in", "Device size", "Take a screenshot", "Pin elements to send together", "History"]) {
      expect(byLabel(items, label).enabled, label).toBe(false);
    }
    expect(byLabel(items, "Clear browsing data…").enabled).toBe(true);
    expect(byLabel(items, "Browser settings").enabled).toBe(true);
  });

  it("names the zoom level on the row that would undo it, and holds each end of the ladder", () => {
    const zoomed = browserMenuItems(input({ zoom: 1.25 }));
    expect(byLabel(zoomed, "Actual size (125%)").enabled).toBe(true);
    // At 100% there is nothing to reset.
    expect(byLabel(browserMenuItems(input()), "Actual size (100%)").enabled).toBe(false);
    const top = browserMenuItems(input({ zoom: 5, canZoomIn: false }));
    expect(byLabel(top, "Zoom in").enabled).toBe(false);
    expect(byLabel(top, "Zoom out").enabled).toBe(true);
  });

  it("Downloads: saves what was blocked, shows what was saved, newest first — or says there is nothing", () => {
    const items = browserMenuItems(input({
      blocked: [{ id: "bd_1", name: "old.pdf", ts: 1 }, { id: "bd_2", name: "new.pdf", ts: 2 }],
      saved: [{ id: "sd_1", name: "report.pdf", path: "/p/report.pdf", ts: 3 }],
    }));
    expect(byLabel(items, "Downloads").submenu!.map((r) => r.label ?? "—")).toEqual(["Save new.pdf", "Save old.pdf", "—", "Show report.pdf in Finder"]);
    const empty = byLabel(browserMenuItems(input()), "Downloads").submenu!;
    expect(empty).toEqual([{ label: "Nothing downloaded in this pane", enabled: false }]);
  });

  it("History: the pages ahead, the page it is on — ticked, not choosable — then the pages behind", () => {
    const items = browserMenuItems(input({
      back: [{ index: 1, label: "Docs" }, { index: 0, label: "Home" }],
      forward: [{ index: 3, label: "Pricing" }, { index: 4, label: "Contact" }],
      current: "Sign in",
    }));
    const history = byLabel(items, "History").submenu!;
    expect(history.map((r) => [r.label, r.enabled ? r.choice : null, r.checked ?? false])).toEqual([
      ["Contact", { kind: "history", index: 4 }, false], ["Pricing", { kind: "history", index: 3 }, false],
      ["Sign in", null, true],
      ["Docs", { kind: "history", index: 1 }, false], ["Home", { kind: "history", index: 0 }, false],
    ]);
  });
});

describe("Device size (Plan 26 W7e)", () => {
  it("offers the pane, then a phone, a tablet and a desktop, each saying how wide it is — one ticked", () => {
    const rows = (device: BrowserMenuInput["device"]) => byLabel(browserMenuItems(input({ device })), "Device size").submenu!
      .map((r) => r.label ? `${r.checked ? "✓ " : ""}${r.label}` : "—");
    expect(rows(null)).toEqual(["✓ Fit the pane", "—", "iPhone · 390px", "iPad · 820px", "Desktop · 1440px"]);
    expect(rows("tablet")).toEqual(["Fit the pane", "—", "iPhone · 390px", "✓ iPad · 820px", "Desktop · 1440px"]);
  });

  it("each row answers with the preset it names, and Fit the pane with none", () => {
    expect(byLabel(browserMenuItems(input()), "Device size").submenu!.map((r) => r.choice ?? null)).toEqual([
      { kind: "device", preset: null }, null, { kind: "device", preset: "phone" }, { kind: "device", preset: "tablet" }, { kind: "device", preset: "desktop" },
    ]);
  });
});
