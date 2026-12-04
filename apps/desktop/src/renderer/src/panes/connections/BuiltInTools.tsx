import { useEffect, useState } from "react";
import { useApp } from "../../state/store";

/**
 * What the Connections page always carried besides connections: Realm's own gateway toolsets, one
 * switch each for this space, and whether Realm may press Approve on an agent CLI's sign-in page it
 * opened itself. They are not connections, so they sit under the list as their own card.
 *
 * A toolset that needs something this Mac may not have (the simulator tools, without Xcode) reports
 * what HAPPENED beside what the space ASKED for, and where the two differ the row says why instead of
 * showing a switch that claims otherwise.
 */
export function BuiltInTools({ spaceId }: { spaceId: string }) {
  const providers = useApp((s) => s.mcpProviders);
  const setMcpProviderEnabled = useApp((s) => s.setMcpProviderEnabled);
  const run = useApp((s) => s.run);
  return (
    <>
      {providers.length > 0 && (
        <>
          <div className="cx-sec">Built into Realm</div>
          <div className="cx-card">
            {providers.map((p) => (
              <div key={p.name} className="cxr">
                <div className="b">
                  <div className="n">{p.name}</div>
                  <div className="a">Runs under Realm's own permission flow. The switch is this space's.</div>
                </div>
                <div className="end">
                  {p.offered === true ? (
                    <input type="checkbox" role="switch" className="switch" aria-label={`Provider ${p.name} in this space`} checked={p.enabled}
                      onChange={(e) => run(() => setMcpProviderEnabled(spaceId, p.name, e.target.checked))} />
                  ) : (
                    <span className="scope" title={p.offered === false ? `This space's switch is kept, and comes back as it was once ${p.needs ?? "what it needs"} is on this Mac.` : undefined}>
                      {p.offered === null ? "Checking…" : p.needs ? `Needs ${p.needs}` : "Not available on this Mac"}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <SignInSwitch spaceId={spaceId} />
    </>
  );
}

/** Whether Realm may finish a CLI sign-in it started, including the click on Authorize. Per space,
 *  and null until the read lands: a switch drawn off while its real value is in flight is a claim
 *  about a permission that would flip under the pointer. Off is the default: Realm still opens the
 *  terminal, runs the login and puts the consent page in front of the person; the switch decides only
 *  who presses the button. */
function SignInSwitch({ spaceId }: { spaceId: string }) {
  const spaceSignInEnabled = useApp((s) => s.spaceSignInEnabled);
  const setSpaceSignInEnabled = useApp((s) => s.setSpaceSignInEnabled);
  const run = useApp((s) => s.run);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void spaceSignInEnabled(spaceId).then((v) => { if (live) setEnabled(v); }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, [spaceId, spaceSignInEnabled]);
  if (enabled === null) return null;
  return (
    <>
      <div className="cx-sec">Agent CLI logins</div>
      <div className="cx-card">
        <div className="cxr">
          <div className="b">
            <div className="n">Approve logins Realm started</div>
            <div className="a">Realm opens the terminal and the sign-in page. Turn this on and it also presses Approve, on that page only, for a few minutes.</div>
          </div>
          <div className="end">
            <input type="checkbox" role="switch" className="switch" aria-label="Approve agent CLI logins in this space" checked={enabled}
              onChange={(e) => {
                const next = e.target.checked;
                setEnabled(next); // answer the gesture now; the write is the slow part
                run(async () => {
                  try { await setSpaceSignInEnabled(spaceId, next); }
                  catch (err) { setEnabled(!next); throw err; } // put the switch back rather than lie
                });
              }} />
          </div>
        </div>
      </div>
    </>
  );
}
