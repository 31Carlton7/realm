import { SUBAGENTS_NEST_DEFAULT, SUBAGENTS_NEST_KEY } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";

/**
 * Settings ▸ General ▸ Sub-agents: whether a sub-agent may start sub-agents of its own
 * (`agents.subagentsNest`). On by default, with no depth limit; off, only the session the person is in
 * starts them, one level deep, as before.
 */
export function SubagentsNestRow() {
  const run = useApp((s) => s.run);
  const [on, setOn] = useState(SUBAGENTS_NEST_DEFAULT);

  useEffect(() => {
    let alive = true;
    // Unread, the switch shows the default the server acts on.
    void (async () => (await rpc().call("settings.get", { key: SUBAGENTS_NEST_KEY })).value)()
      .then((value) => { if (alive) setOn(typeof value === "boolean" ? value : SUBAGENTS_NEST_DEFAULT); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const toggle = (next: boolean) => run(async () => {
    setOn(next);
    await rpc().call("settings.set", { key: SUBAGENTS_NEST_KEY, value: next });
  });

  return (
    <ul className="settings-list">
      <li className="settings-row" data-setting="subagents-nest"
        title="Nothing is refused for depth or count. Realm warns the agent and the Agents tab when memory is short, a plan is nearly used up, a sub-agent sits three levels down, or a tree runs more than ten. Browser agents and reviewers still cannot start their own.">
        <div className="settings-row-main">
          <span className="settings-row-name">Sub-agents can start their own</span>
          <span className="settings-row-detail">{on ? "No depth limit. Realm warns when the Mac or the plan is strained" : "Only the session you are in starts sub-agents"}</span>
        </div>
        <input type="checkbox" role="switch" className="switch" aria-label="Sub-agents can start their own"
          checked={on} onChange={(e) => toggle(e.target.checked)} />
      </li>
    </ul>
  );
}
