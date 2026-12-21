import { Icon } from "@realm/ui";
import { DEFAULT_KEYBINDINGS, ownerOfTab } from "@realm/contracts";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { useAppStoreMaybe, type AppState, type NewTabTool } from "../../state/store";
import { PageIcon } from "../../components/PageIcon";
import { EmptyState } from "../../components/EmptyState";
import { useDissolve } from "../../components/ScrollFades";
import { SIDE_TOOLS, sideToolChord, sideToolOffered } from "../../components/side-tools";

/** A page this space's profile went to — a row of the history (`browsers.recent`), as this page draws it:
 *  with the icon it last showed, when it showed one. */
export type RecentVisit = { url: string; title: string; favicon?: string };

/** A printed chord as its keycaps: each modifier symbol, then the key. */
const chordKeys = (chord: string): string[] => {
  const mods = chord.match(/^[⌃⌥⇧⌘]*/)![0];
  return [...mods, ...(mods.length < chord.length ? [chord.slice(mods.length)] : [])];
};

/** Whether this blank tab is a session's tab of the side panel — the only place its sub-agents can open. */
const servesSession = (s: AppState, itemId: string): boolean => {
  const owner = s.layout ? ownerOfTab(s.layout, itemId) : null;
  return !!owner && s.items.some((i) => i.id === owner && i.kind === "session");
};

/**
 * What a blank browser tab shows instead of an empty page: the session's tools, under the address
 * field the browser's chrome already has — focused, as a fresh tab's is. Not a second field over the
 * page: two controls for one action is one too many, and the one in the chrome is where the URL
 * stays once the page loads.
 *
 * A tool opens where the tab stood, and the blank tab goes (`openFromNewTab`): "+ › New tab ›
 * Terminal" is a terminal in the side pane, not a terminal and an empty browser.
 *
 * The pages this space's profile went to last go under the tools, newest first, and choosing one
 * takes this tab there. With none the section is not drawn — an empty "Recently visited" is a heading
 * over nothing.
 *
 * An incognito tab's is the empty state alone: what the tab keeps, in one line, and nothing to choose,
 * since the address field already has the keyboard and a list of past pages is what it keeps none of.
 */
export function NewTabPage({ itemId, incognito = false, recent = [], onVisit }: {
  itemId: string;
  incognito?: boolean;
  recent?: readonly RecentVisit[];
  onVisit?: (url: string) => void;
}) {
  if (incognito) return <IncognitoTabPage />;
  return <ToolsPage itemId={itemId} recent={recent} onVisit={onVisit} />;
}

function IncognitoTabPage() {
  return (
    <div className="new-tab-incognito" role="region" aria-label="Incognito tab">
      <EmptyState icon="incognito" title="Incognito tab">
        Realm won't keep this tab's history, cookies or sign-ins. They're cleared when you close your last incognito tab.
      </EmptyState>
    </div>
  );
}

function ToolsPage({ itemId, recent, onVisit }: { itemId: string; recent: readonly RecentVisit[]; onVisit?: (url: string) => void }) {
  // Nullable, like the pane around it: its unit tests render it with no store, and there is nothing a
  // tool could open into there.
  const store = useAppStoreMaybe();
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  const subscribe = useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]);
  const keybindings = useSyncExternalStore(subscribe, () => store?.getState().keybindings ?? DEFAULT_KEYBINDINGS);
  const session = useSyncExternalStore(subscribe, () => (store ? servesSession(store.getState(), itemId) : false));
  const tools = SIDE_TOOLS.filter((t) => (t.tool !== "agents" || session) && sideToolOffered(t.tool));
  const open = (tool: NewTabTool) => {
    const s = store?.getState();
    s?.run(() => s.openFromNewTab(itemId, tool));
  };
  return (
    <div className="new-tab" ref={scroller} role="region" aria-label="New tab">
      <section className="new-tab-section" aria-label="Tools">
        <h2 className="new-tab-label">Tools</h2>
        <ul className="new-tab-list">
          {tools.map((t) => {
            // ⌘J is a session's terminal, so a tab no session owns has no chord to print for it.
            const chord = t.tool === "terminal" && !session ? undefined : sideToolChord(keybindings, t.tool);
            return (
              <li key={t.tool}>
                <button type="button" className="new-tab-row" title={t.hint} disabled={!store} onClick={() => open(t.tool)}>
                  <Icon name={t.icon} size={16} />
                  <span className="new-tab-row-label">{t.label}</span>
                  {chord && <kbd className="new-tab-kbds">{chordKeys(chord).map((key, i) => <span key={i} className="new-tab-kbd">{key}</span>)}</kbd>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {recent.length > 0 && (
        <section className="new-tab-section" aria-label="Recently visited">
          <h2 className="new-tab-label">Recently visited</h2>
          <ul className="new-tab-list">
            {recent.map((v) => (
              <li key={v.url}>
                <button type="button" className="new-tab-row" title={v.url} onClick={() => onVisit?.(v.url)}>
                  <PageIcon src={v.favicon} fallback="browser" size={16} />
                  <span className="new-tab-row-label">{v.title || v.url}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
