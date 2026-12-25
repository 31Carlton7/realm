import { Icon } from "@realm/ui";
import { useApp } from "../state/store";
import { panelPlace } from "../state/view-room";

/**
 * How many buttons the trail shows: none over a page or with no session on screen, the panel's alone
 * where there is no panel yet, and the session's beside it otherwise, put away included, where "Hide
 * session" brings the panel back at the window's width. The shell carries it (`data-trail`), so the bar
 * under the trail keeps room for exactly that many.
 */
export function useTrailButtons(): 0 | 1 | 2 {
  return useApp((s) => {
    if (s.pageOverlay !== null) return 0;
    if (panelPlace(s).kind !== "none") return 2;
    return s.peekOwner() !== null ? 1 : 0;
  });
}

/**
 * Show and hide the side panel, from the window's top right — Codex's panel toggle, and the owner's
 * ask (10-04): "a button in the top right to show and hide the tabs instead of just making more
 * splits".
 *
 * The panel is where everything the sessions on screen open goes, as tabs: a terminal, documents, a
 * browser, a device — and where those are launched from, its "+" and a new tab's page, now that the
 * session's own bar carries none of them. Put away, every tab stays open and as it was — a browser's
 * page, a terminal's scrollback, an agent still driving — and the main panes take the width; brought
 * back, it is where it was. A tool opened by its key or from the palette brings it back too, since that
 * is a person asking to look (`openInSidePane`). With nothing in it, it opens the panel on a new tab
 * whose page lists the session's tools.
 *
 * Where there is no room beside the panes for the panel at its floor, it has stepped aside (the panel
 * gives way before any pane does), and the toggle shows it in the panes' place — the full view ⌥⌘B
 * opens — rather than squeezing them; lit there, it puts the panel away and gives the panes back.
 *
 * Left of it, the session's own toggle (`toggleSessionPane`): hide the session and the panel takes the
 * window's width, the session riding along as a pill at the panel's foot (`SessionPill`).
 *
 * Window chrome, like the lead at the top left: fixed in the top row, after the panes in the document
 * so its button wins the bars' drag regions, and the bar under it makes room (`data-top-right`). Not
 * offered over a page, which has no panel, nor where no session is on screen to have one.
 */
export function SidePaneToggle() {
  const place = useApp((s) => panelPlace(s).kind);
  const buttons = useTrailButtons();
  const toggleSidePanes = useApp((s) => s.toggleSidePanes);
  const toggleSessionPane = useApp((s) => s.toggleSessionPane);
  const sessionAway = useApp((s) => s.sessionHidden && place === "beside");
  const run = useApp((s) => s.run);
  if (buttons === 0) return null;
  const shown = place === "beside" || place === "full";
  const label = shown ? "Hide side panel" : "Show side panel";
  const title = shown ? "Hide side panel — its tabs stay open"
    : place === "aside" ? "Show side panel — no room beside these panes, so it takes their place"
    : place === "away" ? "Show side panel"
    : "Show side panel — this session's tools and pages";
  return (
    <div className="window-trail">
      {/* The session's own toggle, left of the panel's: with the panel out, hide the session and the
          panel takes the width. Offered only where there is a panel for it to give the width to. */}
      {buttons === 2 && (
        <button type="button" className="icon-btn session-toggle" data-on data-tip-skin="float" data-tip-end aria-label={sessionAway ? "Show session" : "Hide session"}
          title={sessionAway ? "Show the session" : "Hide the session"} onClick={() => run(() => toggleSessionPane())}>
          <Icon name="splitRight" size={16} />
        </button>
      )}
      {/* `data-on` with a name that flips, the way the bar's other toggles that name their next action do. */}
      <button type="button" className="icon-btn" data-on={shown || undefined} aria-label={label} title={title}
        onClick={() => run(() => toggleSidePanes())}>
        <Icon name="panelRight" size={16} />
      </button>
    </div>
  );
}
