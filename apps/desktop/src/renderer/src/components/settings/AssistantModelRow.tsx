import { useEffect, useMemo, useState } from "react";
import { ASSISTANT_MODEL_SETTING, QUICK_CHAT_MODEL_SETTING, assistantModelOf, quickChatModelOf } from "@realm/view";
import { ModelPicker } from "../../panes/session/ModelPicker";
import { useRunCatalog } from "../../panes/schedules/ScheduleRunPicker";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";

/**
 * What the meeting assistant answers on: the prompter's own chip and picker, over the Claude models
 * the CLI reported, since an answer is one turn on the person's Claude login. Unset, the assistant
 * follows the Quick chat model, as it always has, and the row shows that model with a button to
 * return to it once one is picked.
 */
export function AssistantModelRow() {
  const run = useApp((s) => s.run);
  const agentProbe = useApp((s) => s.agentProbe);
  const probeAgents = useApp((s) => s.probeAgents);
  const refreshModelCatalog = useApp((s) => s.refreshModelCatalog);
  const toggleModelFavorite = useApp((s) => s.toggleModelFavorite);
  const eggs = useApp((s) => s.easterEggs);
  const [stored, setStored] = useState<unknown>(null);
  const [quickChat, setQuickChat] = useState<unknown>(null);
  useEffect(() => {
    run(() => probeAgents());
    run(() => refreshModelCatalog());
  }, [run, probeAgents, refreshModelCatalog]);
  useEffect(() => {
    let alive = true;
    try {
      const client = rpc();
      void client.call("settings.get", { key: ASSISTANT_MODEL_SETTING }).then((s) => { if (alive) setStored(s.value); }).catch(() => {});
      void client.call("settings.get", { key: QUICK_CHAT_MODEL_SETTING }).then((s) => { if (alive) setQuickChat(s.value); }).catch(() => {});
    } catch {
      // No socket in this host: the row shows the Quick chat model's default.
    }
    return () => { alive = false; };
  }, []);

  const followed = quickChatModelOf(quickChat, agentProbe, agentProbe.map((p) => p.kind));
  const pick = assistantModelOf(stored, followed);
  const own = pick !== followed;
  const catalog = useRunCatalog("claude", pick.agentKind === "claude" ? pick.model : null);
  // Only Claude's models, each on the Claude route, so no row offers the model through a harness the answer cannot use.
  const rows = useMemo(() => catalog.rows.filter((r) => r.harnesses.includes("claude")).map((r) => ({ ...r, kind: "claude" as const, harnesses: ["claude" as const] })), [catalog.rows]);
  const save = (value: unknown) => run(async () => {
    await rpc().call("settings.set", { key: ASSISTANT_MODEL_SETTING, value });
    setStored(value);
  });

  return (
    <div className="sp-row sp-set" data-setting="assistant-model"
      title="The model the assistant's answers come from. Claude only, on your Claude login.">
      <div className="txt">
        <div className="lbl">Assistant model</div>
        <div className="cap">{own ? "Its answers, instead of the Quick chat model" : "Follows the Quick chat model"}</div>
      </div>
      {own && <button type="button" className="sp-btn secondary" onClick={() => save("")}>Use the Quick chat model</button>}
      <ModelPicker kind="claude" model={pick.agentKind === "claude" ? pick.model : null} agentProbe={catalog.agentProbe} rows={rows} info={catalog.info} eggs={eggs}
        onToggleFavorite={(key) => run(() => toggleModelFavorite(key))}
        onPick={(_agentKind, model) => save({ agentKind: "claude", model })} />
    </div>
  );
}
