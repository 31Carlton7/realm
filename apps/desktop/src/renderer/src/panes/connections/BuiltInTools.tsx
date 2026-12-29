import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import { useApp } from "../../state/store";

/** What each of Realm's own gateway toolsets is called on screen, and what it lets an agent do. The
 *  provider id is the gateway's, not a name anybody was given; one this table has not heard of shows
 *  its id. */
const TOOLSETS: Record<string, { name: string; line: string }> = {
  "realm-agent": { name: "Sub-agents", line: "Starts other sessions for parts of a task." },
  "realm-ui": { name: "Questions", line: "Asks you on a card and waits for the answer." },
  "realm-browser": { name: "Browser", line: "Opens and drives browser panes in this space." },
  "realm-docs": { name: "Documents", line: "Searches, reads and opens this space's files." },
  "realm-canvas": { name: "Boards", line: "Reads boards and adds, changes and comments on cards." },
  "realm-schedule": { name: "Schedules", line: "Starts work later, once or on a repeat." },
  "realm-team": { name: "Team", line: "Reads and messages this space's teammates." },
  "realm-terminal": { name: "Terminal", line: "Opens terminal panes for logins and prompts." },
  "realm-simulator": { name: "Simulators", line: "Runs iOS and Android simulators and taps through them." },
  "realm-goal": { name: "Goals", line: "Marks a goal you set as done or blocked." },
  "realm-workspace": { name: "Workspace", line: "Reads this space's sessions, projects and settings." },
  "realm-memory": { name: "Memory", line: "Reads and saves what agents have learned." },
  "realm-app": { name: "Realm's window", line: "Reads and clicks Realm's own interface." },
  "realm-computer": { name: "Mac apps", line: "Drives other apps on this Mac." },
  "realm-vm": { name: "Machines", line: "Drives another Mac or a cloud sandbox." },
};

/**
 * What the Connections page always carried besides connections: Realm's own gateway toolsets, one
 * switch each for this space, and whether Realm may press Approve on an agent CLI's sign-in page it
 * opened itself. They are not connections, so they sit under the list, the toolsets folded away.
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
        <details className="cx-builtin">
          <summary className="cx-sec"><Icon name="chevronRight" size={12} className="disclosure-mark" />Built into Realm<span className="cnt">{providers.length}</span></summary>
          <div className="cx-card">
            {providers.map((p) => {
              const { name, line } = TOOLSETS[p.name] ?? { name: p.name, line: null };
              return (
                <div key={p.name} className="cxr">
                  <div className="b">
                    <div className="n">{name}</div>
                    {line && <div className="a">{line}</div>}
                  </div>
                  <div className="end">
                    {p.offered === true ? (
                      /* data-no-agent: a toolset switched on is more an agent here can reach (this Mac, Realm's
                         own window), which an agent driving the window must not give itself. */
                      <input type="checkbox" role="switch" className="switch" aria-label={`${name} in this space`} checked={p.enabled} data-no-agent="connection reach"
                        onChange={(e) => run(() => setMcpProviderEnabled(spaceId, p.name, e.target.checked))} />
                    ) : (
                      <span className="scope" title={p.offered === false ? `This space's switch is kept, and comes back as it was once ${p.needs ?? "what it needs"} is on this Mac.` : undefined}>
                        {p.offered === null ? "Checking…" : p.needs ? `Needs ${p.needs}` : "Not available on this Mac"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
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
            {/* data-no-agent: on, Realm presses Approve on a sign-in page for the person. */}
            <input type="checkbox" role="switch" className="switch" aria-label="Approve agent CLI logins in this space" checked={enabled} data-no-agent="sign-in approval"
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
