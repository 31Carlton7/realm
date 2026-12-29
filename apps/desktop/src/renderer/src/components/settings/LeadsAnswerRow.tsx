import { SETTING_LEADS_ANSWER_SUB_AGENTS } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";

/**
 * Settings ▸ General ▸ Sub-agents: whether a lead may answer the questions and approvals its own
 * sub-agents raise (`agent_reply`). Off by default: every card waits for the person until they turn this on.
 */
export function LeadsAnswerRow() {
  const run = useApp((s) => s.run);
  const [on, setOn] = useState(false);

  useEffect(() => {
    let alive = true;
    // Unread, the switch shows the default it would act on.
    void (async () => (await rpc().call("settings.get", { key: SETTING_LEADS_ANSWER_SUB_AGENTS })).value)()
      .then((value) => { if (alive) setOn(value === true); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const toggle = (next: boolean) => run(async () => {
    setOn(next);
    await rpc().call("settings.set", { key: SETTING_LEADS_ANSWER_SUB_AGENTS, value: next });
  });

  return (
    <ul className="settings-list">
      <li className="settings-row" data-setting="leads-answer"
        title="A lead answers only what its own access covers: a question, a plan, or a call it would have made without asking. Passwords, sign-ins, payments, anything sent under your name and anything that cannot be taken back always come to you. Each answer is marked as the lead's.">
        <div className="settings-row-main">
          <span className="settings-row-name">Let leads answer their sub-agents</span>
          <span className="settings-row-detail">{on ? "Questions and approvals within the lead's own access" : "Every question and approval comes to you"}</span>
        </div>
        <input type="checkbox" role="switch" className="switch" aria-label="Let leads answer their sub-agents"
          checked={on} onChange={(e) => toggle(e.target.checked)} />
      </li>
    </ul>
  );
}
