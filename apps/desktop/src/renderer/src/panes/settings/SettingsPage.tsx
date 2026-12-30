import { PageScroll, useDissolve } from "../../components/ScrollFades";
import { Icon } from "@realm/ui";
import { SearchField } from "../../components/SearchField";
import { useFindShortcut } from "../../components/use-find-shortcut";
import { useEffect, useId, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useApp } from "../../state/store";
import type { PaneProps } from "../registry";
import { ImportPanel } from "../../components/settings/ImportPanel";
import { UsagePanel } from "./usage/UsagePanel";
import { RamPanel } from "./RamPanel";
import { StoragePanel } from "./StoragePanel";
import { DevicesPanel } from "./DevicesPanel";
import { KeybindingsPanel } from "../../components/settings/KeybindingsPanel";
import { PageRail } from "../../components/page-nav";
import { usePageSection } from "../../components/page-entrance";
import { SETTINGS_INDEX, searchSettings, settingPlace, settingsTabLabel, tabAvailable, visibleSettingsGroups, type SettingEntry, type SettingsTab } from "./settings-index";
import { AppearanceTab } from "./AppearanceTab";
import { ArchivedTab } from "./ArchivedTab";
import { ComputerUseTab } from "./ComputerUseTab";
import { DictationTab } from "./DictationTab";
import { EnginesTab } from "./EnginesTab";
import { GeneralTab } from "./GeneralTab";
import { NotificationsTab } from "./NotificationsTab";
import { PermissionsTab } from "./PermissionsTab";
import { SignInsTab } from "./SignInsTab";

export { engineVersionLabel } from "./EnginesTab";

/**
 * The Settings page (Plan 12 W6, Universe screenshot 5) — a `settings-page` destination on W4's
 * sentinel convention, reached from the bottom-left gear and the palette. Pages down the
 * `.page-rail`, under a heading per kind of question (`SETTINGS_GROUPS`), with a search over every
 * row above them.
 *
 * The pane's `item` goes unused: nothing here has a per-space vantage —
 * engines, app preferences and TCC grants are facts about the machine and the app, not a space.
 */

/** How long a row a search landed on keeps its mark: long enough to find on a page that scrolled to
 *  it, short enough that it is gone before anyone reads it as a state. */
const FOUND_MS = 1600;

export function SettingsPage({ focused = false }: PaneProps) {
  // In the store so an opener can land on a tab — the browser pane's "Browser settings" opens Sign-ins.
  // A page this OS has nothing for (settings-index.ts `tabAvailable`) — asked for by name, or kept
  // from another machine — opens General instead.
  const askedTab = useApp((s) => s.settingsPageTab);
  const tab = tabAvailable(askedTab) ? askedTab : "general";
  const setTab = useApp((s) => s.setSettingsPageTab);
  usePageSection(tab);
  const [query, setQuery] = useState("");
  /** The row a search result asked for, held until its page has rendered it. */
  const [landing, setLanding] = useState<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const lists = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  useFindShortcut(searchField, focused);
  useDissolve(lists);
  useDissolve(lists, "x");
  const ids = useId();
  // Read once for the whole page: Devices draws it, Notifications draws a row only with a phone paired,
  // and the search finds that row only then. `remote.changed` keeps it current from here.
  const refreshRemote = useApp((s) => s.refreshRemote);
  useEffect(() => { void refreshRemote(); }, [refreshRemote]);
  const phonesPaired = useApp((s) => (s.remote?.phones.length ?? 0) > 0);
  const results = query.trim() === "" ? null : searchSettings(query, { phonesPaired });

  const open = (next: SettingsTab) => { setQuery(""); setTab(next); };
  const jump = (entry: SettingEntry) => {
    open(entry.tab);
    setLanding(entry.page ? null : entry.id);
  };
  const openSetting = (id: string) => { const entry = SETTINGS_INDEX.find((e) => e.id === id); if (entry) jump(entry); };
  useLanding(page, landing, setLanding);

  return (
    <div className="page settings-page-pane" ref={page}>
      <div className="page-body">
        <PageRail label="Settings" back>
        <div className="page-rail settings-rail">
          {/* Above the pages it searches, because it answers the question the rail cannot: which page
              is that switch on. Enter takes the first result; Escape gives the page back. */}
          <SearchField ref={searchField} className="settings-search" aria-label="Search settings" placeholder="Search settings"
            value={query} spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results?.[0]) { e.preventDefault(); jump(results[0]); }
              if (e.key === "Escape" && query !== "") { e.preventDefault(); e.stopPropagation(); setQuery(""); }
            }} />
          <div className="settings-rail-lists" ref={lists}>
            {/* One fieldset per heading, all one radio group: the name is what makes them one
                choice, so the arrow keys still walk the whole rail. While a search is showing,
                nothing is checked — the column is not any of these pages, and a lit tab over a list
                of results would say it was. */}
            {visibleSettingsGroups().map((g) => (
              <fieldset key={g.label} className="page-rail-list" aria-labelledby={`${ids}-${g.label}`}>
                <span className="page-rail-head" id={`${ids}-${g.label}`}>{g.label}</span>
                {g.tabs.map((t) => {
                  const on = results === null && tab === t.id;
                  return (
                    <label key={t.id} className="settings-tab page-rail-tab" data-selected={on || undefined}>
                      <input type="radio" name="settings-page-tab" value={t.id} checked={on} onChange={() => open(t.id)} />
                      <Icon name={t.icon} size={16} className="page-rail-glyph" />
                      {t.label}
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </div>
        </div>
        </PageRail>
        {/* Both ends dissolve, but only when there is something under them — and only over the
            column. The rail is a sibling of the wrapper rather than a thing under a band: a blurred
            tab row reads as a rendering fault, and it is the one row that has to stay legible while
            the content beneath it scrolls. Keyed by what it shows, because a scroll position belongs
            to a page: one scroller for all of them opened General as far down as Appearance had been
            left, which a jump to a row near the bottom of a page made the usual case. */}
        <PageScroll key={results === null ? tab : "results"}>
          {/* The page names the section it shows, as Codex's does — "Sign-ins" over sign-ins. "Settings"
              is already the pane bar's word and the column's, and a third copy of it here was the one
              heading on the page that said nothing about what was under it. */}
          <header className="page-head">
            <div className="page-title"><h1>{results !== null ? "Search" : settingsTabLabel(tab)}</h1></div>
          </header>
          {results !== null ? <SearchResults query={query.trim()} results={results} onPick={jump} /> : (
            <>
              {tab === "general" && <GeneralTab />}
              {tab === "appearance" && <AppearanceTab />}
              {tab === "keys" && <KeybindingsPanel />}
              {tab === "notifications" && <NotificationsTab />}
              {tab === "dictation" && <DictationTab />}
              {tab === "devices" && <DevicesPanel onOpenSetting={openSetting} />}
              {tab === "engines" && <EnginesTab />}
              {tab === "usage" && <UsagePanel />}
              {tab === "ram" && <RamPanel />}
              {tab === "signins" && <SignInsTab />}
              {tab === "permissions" && <PermissionsTab />}
              {tab === "computer-use" && <ComputerUseTab />}
              {tab === "import" && <ImportPanel />}
              {tab === "archived" && <ArchivedTab />}
              {tab === "storage" && <StoragePanel />}
            </>
          )}
        </PageScroll>
      </div>
    </div>
  );
}

/**
 * What a search found: each row's label and where it lives, in place of the page.
 *
 * A list of places rather than the controls themselves. Drawing a row's real control here would mean
 * running its page — the Usage page reads a time range on mount, the Engines page probes every CLI —
 * for the sake of a row someone may only have been looking for. A result is one click from the real
 * thing, which then shows itself where it always is.
 */
function SearchResults({ query, results, onPick }: { query: string; results: SettingEntry[]; onPick: (entry: SettingEntry) => void }) {
  if (results.length === 0) return <p className="env-empty">No setting matches “{query}”.</p>;
  return (
    <ul className="settings-list settings-results" aria-label="Matching settings">
      {results.map((r) => (
        <li key={r.id} className="settings-row settings-result">
          <button type="button" className="settings-result-hit" aria-label={`${r.label}, in ${settingPlace(r)}`} onClick={() => onPick(r)}>
            <span className="settings-row-name">{r.label}</span>
            <span className="settings-result-place">{settingPlace(r)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const FOCUSABLE = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), summary";

/**
 * Landing on a row a search result named, once its page has drawn it.
 *
 * Some rows arrive a beat after their page does — the budget waits on the Usage page's read, the
 * shortcuts on the keymap file — so a row that is not there yet is watched for rather than given up
 * on, for as long as a slow read could reasonably take. On arrival: a row folded behind a disclosure
 * is opened (a jump that ends on a closed summary has not found anything), the row is brought into
 * the column, its control takes focus so the keyboard carries on from there, and it wears an accent
 * edge for a moment so the eye does too.
 */
function useLanding(page: RefObject<HTMLDivElement | null>, landing: string | null, setLanding: Dispatch<SetStateAction<string | null>>) {
  const found = useRef<{ el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => () => { if (found.current) clearTimeout(found.current.timer); }, []);
  useEffect(() => {
    const root = page.current?.querySelector<HTMLElement>(".page-content");
    if (!landing || !root) return;
    const landed = () => setLanding(null);
    const land = (): boolean => {
      const el = root.querySelector<HTMLElement>(`[data-setting="${landing}"]`);
      if (!el) return false;
      const fold = el instanceof HTMLDetailsElement ? el : el.querySelector<HTMLDetailsElement>(":scope > details");
      if (fold && !fold.open) fold.open = true;
      // A row inside a disclosure inside another (Appearance's More rows) needs every one of them open.
      for (let d = el.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
      const row = el.closest<HTMLElement>(".settings-row, .sp-row, .sp-engine");
      el.scrollIntoView?.({ block: row ? "center" : "start" });
      const control = el.querySelector<HTMLElement>(FOCUSABLE);
      if (control) control.focus({ preventScroll: true });
      else { el.tabIndex = -1; el.focus({ preventScroll: true }); }
      if (row) {
        if (found.current) { clearTimeout(found.current.timer); delete found.current.el.dataset.found; }
        row.dataset.found = "";
        found.current = { el: row, timer: setTimeout(() => { delete row.dataset.found; found.current = null; }, FOUND_MS) };
      }
      landed();
      return true;
    };
    if (land()) return;
    const watch = new MutationObserver(() => { if (land()) watch.disconnect(); });
    watch.observe(root, { childList: true, subtree: true });
    const giveUp = setTimeout(() => { watch.disconnect(); landed(); }, 4000);
    return () => { watch.disconnect(); clearTimeout(giveUp); };
  }, [page, landing, setLanding]);
}
