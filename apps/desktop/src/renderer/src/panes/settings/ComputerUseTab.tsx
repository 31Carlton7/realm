import { plainCode, withCode } from "../../components/with-code";
import { Icon } from "@realm/ui";
import { useEffect } from "react";
import { useApp } from "../../state/store";
import { SpaceIcon } from "../../components/SpaceIcon";
import { AppIcon, TCC_STATE_LABEL } from "./SettingsShared";

/**
 * Computer use: the two macOS grants the `realm-computer` tools need, and then every space's own
 * switch for them with the apps its agents may drive without asking.
 *
 * It gathers and does not decide. Whether a space's agents may control this Mac stays that space's
 * — the same provider switch its Connections tab draws, written through the same call — and an app
 * still only arrives in a list from its own permission card. What this page adds is the answer to
 * "where is this on", which otherwise meant opening every space in turn.
 */
export function ComputerUseTab() {
  const spaces = useApp((s) => s.spaces);
  const profiles = useApp((s) => s.profiles);
  const refreshComputerControl = useApp((s) => s.refreshComputerControl);
  const refreshComputerAllowedApps = useApp((s) => s.refreshComputerAllowedApps);
  const run = useApp((s) => s.run);
  const ids = spaces.map((sp) => sp.id).join(",");
  useEffect(() => {
    for (const id of ids.split(",").filter(Boolean)) {
      void run(() => refreshComputerControl(id));
      void run(() => refreshComputerAllowedApps(id));
    }
  }, [ids, refreshComputerControl, refreshComputerAllowedApps, run]);
  const profileName = (id: string) => profiles.find((p) => p.id === id)?.name ?? null;
  return (
    <div className="form sm-page">
      <ComputerAccessSection />
      <div className="sp-sec" data-setting="computer-spaces"><span className="t" role="heading" aria-level={2}>Spaces</span></div>
      {/* The two things the switches below do not say on their face: they start off, and turning one
          on still asks before each app. */}
      <p className="sp-lede sm-caption" title="An app is listed under a space when you answer Always allow on its permission card there, and removing it takes effect at once, in sessions already running too. Realm, System Settings, password prompts and terminals can never be driven.">
        Off until a space turns it on. Agents still ask before each app that is not listed under it.
      </p>
      {spaces.length === 0 ? <div className="sp-card group"><p className="sp-empty"><span className="c">No spaces yet.</span></p></div> : spaces.map((sp) => (
        <ComputerSpaceRows key={sp.id} spaceId={sp.id} name={sp.name} icon={sp.icon}
          profile={profiles.length > 1 ? profileName(sp.profileId) : null} />
      ))}
    </div>
  );
}

/** One space: its switch, then the apps it lets agents drive, as one card. The switch reads what the
 *  space asked for; where this Mac cannot honour it, the state takes the switch's place, exactly as
 *  the space's own Connections row does. */
function ComputerSpaceRows({ spaceId, name, icon, profile }: { spaceId: string; name: string; icon: string; profile: string | null }) {
  const provider = useApp((s) => s.computerControl[spaceId]);
  const apps = useApp((s) => s.computerAllowedApps[spaceId]);
  const setComputerControl = useApp((s) => s.setComputerControl);
  const setComputerAllowedApps = useApp((s) => s.setComputerAllowedApps);
  const run = useApp((s) => s.run);
  const listed = apps ?? [];
  return (
    <ul className="sp-card group sm-list" aria-label={`Computer control in ${name}`}>
      <li className="sp-row sp-set">
        <span className="sm-mark" aria-hidden="true"><SpaceIcon icon={icon} size={20} /></span>
        <span className="txt">
          <span className="lbl">{name}</span>
          {profile && <span className="cap">{profile}</span>}
        </span>
        {provider === undefined || provider?.offered === null ? <span className="mcp-provider-state" data-state="checking">Checking…</span>
          : provider === null ? <span className="mcp-provider-state" data-state="missing">Not available</span>
          : provider.offered ? (
            /* data-no-agent: control of this Mac is the widest reach an agent has, and the person's to give. */
            <input type="checkbox" role="switch" className="switch" aria-label={`Let agents in ${name} control this Mac`} data-no-agent="computer control"
              checked={provider.enabled} onChange={(e) => run(() => setComputerControl(spaceId, e.target.checked))} />
          ) : (
            <span className="mcp-provider-state" data-state="missing"
              title={`${name}'s switch is kept, and comes back as it was once ${provider.needs ?? "what it needs"} is on this Mac.`}>
              {provider.needs ? `Needs ${provider.needs}` : "Not available on this Mac"}
            </span>
          )}
      </li>
      {listed.map((bundleId) => (
        <li key={bundleId} className="sp-row sp-set sm-app">
          <span className="txt"><code className="computer-app-id">{bundleId}</code></span>
          <button type="button" className="btn ghost" aria-label={`Remove ${bundleId} from ${name}`}
            onClick={() => run(() => setComputerAllowedApps(spaceId, listed.filter((a) => a !== bundleId)))}>Remove</button>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Computer control" — the two grants the `realm-computer` tools need, and the only rows on this
 * page whose buttons can raise a prompt for Realm ITSELF (the "Apps on this Mac" rows prompt on the
 * `mac` CLI's behalf; "Realm's own access" only ever reads).
 *
 * One button per row does the whole trip: it asks macOS and opens the pane where the switch is, then
 * the row re-reads until the switch is on — so it turns Granted by itself when the user comes back.
 * It says "Allow in System Settings", not "Grant", because the switch is there: a row that stayed red
 * after "Grant" would look broken.
 *
 * A grant macOS stopped honouring after an update (made while Realm was unsigned, so pinned to one
 * build) looks exactly like a refusal, while System Settings still shows Realm switched on. Where the
 * row KNOWS that happened it leads with Repair; everywhere else Repair waits behind "Already on?",
 * which is the question the user is asking at that moment.
 */
function ComputerAccessSection() {
  const status = useApp((s) => s.computerAccess);
  const requesting = useApp((s) => s.computerRequesting);
  const awaiting = useApp((s) => s.computerAwaiting);
  const refreshComputerAccess = useApp((s) => s.refreshComputerAccess);
  const run = useApp((s) => s.run);
  useComputerAccessFresh(refreshComputerAccess, run);

  return (
    <div className="computer-access-field" data-setting="computer-control">
      <div className="sp-sec sm-first"><span className="t" role="heading" aria-level={2}>Computer control</span></div>
      {/* One line on the page; the qualifications live in its title. A settings tab is scanned for
          the control you came for, and three sentences before the first switch is three sentences
          between every visit and that control. */}
      <p className="sp-lede sm-caption" title="Off until you switch it on for a space, and every action against an app asks you first.">
        What agents need to read and drive other apps on this Mac.
      </p>
      {status === null ? <div className="sp-card group"><p className="sp-empty"><span className="c">Checking…</span></p></div> : (
        <>
          {!status.helperAvailable && (
            <p className="sp-note">This build has no accessibility helper, so computer control is unavailable whatever macOS has granted.</p>
          )}
          {!status.packaged && (
            <p className="sp-note">Running from source: macOS will attribute these grants to “{status.hostName}”, not to Realm.app — they will not carry into a packaged build.</p>
          )}
          {status.packaged && !status.signed && (
            <p className="sp-note" title="A signed Realm's grants are tied to its bundle id and team, and survive updates.">
              This copy of Realm is unsigned, so macOS ties these grants to this exact build and the next update will ask for them again.
            </p>
          )}
          <ul className="sp-card group sm-list">
            {status.rows.map((r) => (
              <ComputerAccessRowView key={r.id} row={r} hostName={status.hostName}
                requesting={requesting} awaiting={awaiting === r.id} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Re-read on mount and whenever the window comes back to the front — which is the moment someone
 *  returns from System Settings, and after a watch has given up the only one left. */
function useComputerAccessFresh(refresh: () => Promise<void>, run: (fn: () => Promise<unknown>) => void) {
  useEffect(() => {
    run(() => refresh());
    const onFocus = () => run(() => refresh());
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [run, refresh]);
}

function ComputerAccessRowView({ row: r, hostName, requesting, awaiting }: {
  row: ComputerAccessRow; hostName: string; requesting: string | null; awaiting: boolean;
}) {
  const requestComputerAccess = useApp((s) => s.requestComputerAccess);
  const repairComputerAccess = useApp((s) => s.repairComputerAccess);
  const run = useApp((s) => s.run);
  const granted = r.state === "granted";
  const chip = granted ? TCC_STATE_LABEL.granted : r.stale ? "Not honoured" : TCC_STATE_LABEL[r.state];
  const busy = requesting !== null;
  const mine = requesting === r.id;
  // While the user is off in System Settings, the row's line is the one instruction that matters:
  // where the switch is, on this macOS, by the name System Settings itself uses.
  const desc = awaiting ? `Switch ${hostName} on in System Settings ▸ ${r.settingsPlace}. This row changes when you do.` : r.detail;
  const repair = (
    <button type="button" className="btn ghost" disabled={busy} title={r.repairExplanation ?? undefined}
      onClick={() => run(() => repairComputerAccess(r.id))}>
      {mine ? "Waiting for macOS…" : r.stale ? "Repair" : "Already on?"}
    </button>
  );
  return (
    <li className="sp-row sp-set sm-grant" aria-label={`${r.label}: ${chip}`} title={plainCode(r.detail)}>
      <AppIcon id={r.id} />
      <span className="txt">
        <span className="lbl">
          <span className="sm-name">{r.label}</span>
          <span className="tcc-state" data-state={r.state}>
            {granted && <Icon name="check" size={12} />}
            {chip}
          </span>
        </span>
        {/* What a grant BUYS is worth a sentence while you are deciding, and worth nothing once you
            have decided: a granted row's chip already says the only thing left to know. The sentence
            stays on the row's title either way. */}
        {!granted && <span className="cap" aria-live="polite">{withCode(desc)}</span>}
      </span>
      {!granted && (
        <div className="sp-actions">
          {r.stale && r.canRepair ? repair : (
            /* `askExplanation` rides the BUTTON: it is a sentence about what clicking does, which is
               a thing to read at the button, not two lines above it and again for every row. */
            <button type="button" className="btn" disabled={busy} aria-busy={mine || undefined} title={r.askExplanation ?? undefined}
              onClick={() => run(() => requestComputerAccess(r.id))}>
              {mine ? "Waiting for macOS…" : "Allow in System Settings"}
            </button>
          )}
          {!r.stale && r.canRepair && repair}
        </div>
      )}
    </li>
  );
}
