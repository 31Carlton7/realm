import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, search, SearchQuery,
} from "@codemirror/search";
import { EditorView, runScopeHandlers, type Panel, type ViewUpdate } from "@codemirror/view";
import type { EditorState, Extension } from "@codemirror/state";
import { Icon } from "@realm/ui";
import { SearchField } from "../../components/SearchField";
import { applyQuery, codeFindRuler, countLabel, currentIndex, foundIn } from "./code-find";

type Spec = { search: string; caseSensitive: boolean; wholeWord: boolean; regexp: boolean; replace: string };

const specOf = (q: SearchQuery): Spec => ({
  search: q.search, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regexp: q.regexp, replace: q.replace,
});

/**
 * The find bar of the code editor: a row at the head of the editor with the query, the count, the
 * three toggles, the steps and a way out, and a second row for replacing that an expander opens when
 * the file can be edited. It only draws and relays. The query, the matches, the stepping and the
 * replacing are CodeMirror's own (`@codemirror/search`), so what the bar says is what the engine
 * will do.
 */
function CodeFindBar({ view, state }: { view: EditorView; state: EditorState }) {
  const query = getSearchQuery(state);
  const found = foundIn(state);
  const here = currentIndex(found.matches, state.selection.main);
  const editable = !state.readOnly;
  const [replacing, setReplacing] = useState(() => editable && query.replace !== "");
  const field = useRef<HTMLInputElement>(null);

  // CodeMirror's own Cmd-F with the bar already up asks the field marked `main-field` to take focus.
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);

  const set = (change: Partial<Spec>) => applyQuery(view, new SearchQuery({ ...specOf(query), ...change }));
  /** A step leaves the field's caret and selection as they were; CodeMirror's own selects the field. */
  const step = (go: (v: EditorView) => boolean) => {
    const input = field.current;
    const [from, to] = [input?.selectionStart ?? 0, input?.selectionEnd ?? 0];
    go(view);
    input?.setSelectionRange(from, to);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? findPrevious : findNext); return; }
    // The editor's own search keys (Cmd-G, Shift-Cmd-G, F3, Escape, Cmd-F), so they read the same here.
    if (runScopeHandlers(view, e.nativeEvent, "search-panel")) {
      e.preventDefault();
      e.stopPropagation();
      if ((e.metaKey || e.ctrlKey) && e.key === "f") field.current?.select();
    }
  };
  const onReplaceKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); replaceNext(view); return; }
    onKeyDown(e);
  };

  const toggle = (label: string, glyph: string, on: boolean, change: Partial<Spec>) => (
    <button type="button" className="icon-btn code-find-toggle" aria-label={label} title={label} aria-pressed={on}
      onClick={() => { set(change); field.current?.focus(); }}>{glyph}</button>
  );
  const none = found.matches.length === 0;

  return (
    <>
      <div className="code-find-row">
        {editable && (
          <button type="button" className="icon-btn code-find-expander" aria-label="Replace" title="Replace"
            aria-expanded={replacing} onClick={() => setReplacing(!replacing)}>
            <Icon name={replacing ? "chevronDown" : "chevronRight"} size={14} />
          </button>
        )}
        <div className="code-find-field">
          <SearchField ref={field} value={query.search} placeholder="Find" aria-label="Find"
            // Read by CodeMirror's openSearchPanel to put the keyboard back here.
            {...{ "main-field": "true" }}
            onChange={(e) => set({ search: e.target.value })} onKeyDown={onKeyDown} />
          <span className="find-count" aria-live="polite">{countLabel(found, here, query.search)}</span>
        </div>
        {toggle("Match case", "Aa", query.caseSensitive, { caseSensitive: !query.caseSensitive })}
        {toggle("Whole word", "\\b", query.wholeWord, { wholeWord: !query.wholeWord })}
        {toggle("Regular expression", ".*", query.regexp, { regexp: !query.regexp })}
        <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)" disabled={none}
          onClick={() => step(findPrevious)}><Icon name="chevronUp" size={14} /></button>
        <button type="button" className="icon-btn" aria-label="Next match" title="Next match (↩)" disabled={none}
          onClick={() => step(findNext)}><Icon name="chevronDown" size={14} /></button>
        <button type="button" className="icon-btn" aria-label="Close find" title="Close (Esc)"
          onClick={() => closeSearchPanel(view)}><Icon name="close" size={14} /></button>
      </div>
      {editable && replacing && (
        <div className="code-find-row" data-replace>
          <label className="search-field code-find-replace">
            <input className="search-field-input" type="text" value={query.replace} placeholder="Replace" aria-label="Replace with"
              onChange={(e) => set({ replace: e.target.value })} onKeyDown={onReplaceKeyDown} />
          </label>
          <button type="button" className="btn-quiet" disabled={none} onClick={() => replaceNext(view)}>Replace</button>
          <button type="button" className="btn-quiet" disabled={none} onClick={() => replaceAll(view)}>Replace all</button>
        </div>
      )}
    </>
  );
}

/** CodeMirror's panel for the bar: a React root in the panel's element, redrawn on each update. */
function createPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "code-find";
  dom.setAttribute("role", "search");
  const root = createRoot(dom);
  const draw = (state: EditorState) => root.render(<CodeFindBar view={view} state={state} />);
  draw(view.state);
  return {
    dom,
    top: true,
    update: (u: ViewUpdate) => draw(u.state),
    destroy: () => queueMicrotask(() => root.unmount()),
  };
}

/** The code editor's find: Realm's bar for CodeMirror's search, and the ruler down the right edge. */
export const codeFind = (): Extension => [search({ top: true, createPanel }), codeFindRuler];
