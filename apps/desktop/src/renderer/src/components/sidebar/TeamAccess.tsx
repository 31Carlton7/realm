import { PERMISSION_MODES, type TeamAccess, type TeamAccessMode } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect } from "react";
import { useApp } from "../../state/store";
import { permissionMark, useBypassConfirm } from "../../panes/session/Composer";

/** Named as `app_act`'s refusal names it: only the person sets a whole team's access. */
const NO_AGENT = "team access setting";

/** The one mode the whole team is on, or null when they differ. */
function teamAccessShown(access: TeamAccess): string | null {
  if (access.mixed) return null;
  return access.mode ?? access.teammates[0]?.mode ?? null;
}

export function TeamAccessRow({ spaceId }: { spaceId: string }) {
  const access = useApp((s) => s.teamAccess[spaceId]);
  const loadTeamAccess = useApp((s) => s.loadTeamAccess);
  const setTeamAccess = useApp((s) => s.setTeamAccess);
  const run = useApp((s) => s.run);
  const [confirmBypass, setConfirmBypass] = useBypassConfirm();
  useEffect(() => { run(() => loadTeamAccess(spaceId)); }, [run, loadTeamAccess, spaceId]);
  if (!access) return null;
  const shown = teamAccessShown(access);
  const mark = shown ? permissionMark(shown) : null;
  const differ = access.mode ? access.teammates.filter((t) => t.mode !== access.mode).length : 0;
  const choose = (id: TeamAccessMode) => {
    if (id === "bypassPermissions" && shown !== "bypassPermissions") { setConfirmBypass(true); return; }
    setConfirmBypass(false);
    run(() => setTeamAccess(spaceId, id));
  };
  const title = mark ? `Team access: ${mark.label}`
    : access.mode ? `Team access: ${permissionMark(access.mode).label}, ${differ} teammate${differ === 1 ? "" : "s"} set on ${differ === 1 ? "its" : "their"} own`
    : access.mixed ? "Team access: teammates are on different modes"
    : "Choose a mode for teammates in this space";
  const current = shown;
  return (
    <>
      <div className="sf-row sf-set space-team-access" data-no-agent={NO_AGENT}>
        <div className="txt">
          <div className="lbl">Team access
            <span className="sf-info" title="Applies to every teammate in this space. A session you start yourself keeps its own setting."><Icon name="info" size={14} /></span>
          </div>
          <div className="cap">What teammates may do without asking</div>
        </div>
        <fieldset className="sf-seg" aria-label="Team access" title={title}>
          {PERMISSION_MODES.map((m) => (
            <label key={m.id} data-on={current === m.id || undefined}>
              <input type="radio" name={`team-access-${spaceId}`} checked={current === m.id} data-no-agent={NO_AGENT}
                onChange={() => choose(m.id)} onClick={current === m.id ? () => choose(m.id) : undefined} />
              {m.label}
            </label>
          ))}
        </fieldset>
      </div>
      {(confirmBypass || shown === "bypassPermissions") && (
        <div className="sf-row sf-set">
          <div className="txt">
            <div className="cap" style={{ whiteSpace: "normal" }}>
              {shown === "bypassPermissions"
                ? "Teammates run commands and edit files without asking. They still ask before deleting with rm, signing in, or using another app."
                : "Teammates would run commands and edit files without asking."}
            </div>
          </div>
          {confirmBypass && (
            <button type="button" className="sf-btn secondary bypass-confirm"
              onClick={() => { setConfirmBypass(false); run(() => setTeamAccess(spaceId, "bypassPermissions")); }}>
              Allow everything? Confirm
            </button>
          )}
        </div>
      )}
    </>
  );
}
