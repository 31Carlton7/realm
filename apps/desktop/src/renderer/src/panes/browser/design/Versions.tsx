import { useEffect, useState } from "react";
import type { MethodResult } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { rpc } from "../../../rpc/client";
import { Spinner } from "../../../components/Spinner";

/**
 * The inspector's Versions row: the checkpoints this session's design edits made, oldest first, with
 * undo and redo moving between them. A run in flight shows as the next version, spinning.
 */
export function Versions({ sessionId, applying, onRestore, onError }: { sessionId: string; applying: boolean; onRestore(): void; onError(message: string): void }) {
  const [versions, setVersions] = useState<MethodResult<"browsers.designVersions">>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const client = rpc();
    const read = () => void client.call("browsers.designVersions", { sessionId })
      .then((result) => { if (active) setVersions(result); }).catch(() => {});
    const off = client.on("checkpoints.changed", read);
    read();
    return () => { active = false; off(); };
  }, [sessionId]);

  async function restore(direction: "undo" | "redo") {
    setBusy(true);
    try {
      if ((await rpc().call("browsers.designRestore", { sessionId, direction })).restored) onRestore();
      setVersions(await rpc().call("browsers.designVersions", { sessionId }));
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const ordered = [...versions].sort((a, b) => a.createdAt - b.createdAt);
  const current = ordered.reduce((at, v, i) => (v.applied ? i : at), -1);
  return <div className="dm-sec dm-versions-sec">
    <div className="dm-sec-t">Versions</div>
    <div className="dm-versions" role="group" aria-label="Versions">
      <span className="dm-v-pill" data-on={current < 0 && !applying || undefined}>Original</span>
      {ordered.map((v, i) => <span key={v.id} className="dm-v-pill" data-on={i === current && !applying || undefined} title={v.label}>v{i + 2}</span>)}
      {applying && <span className="dm-v-pill" data-on><Spinner size={10} />v{ordered.length + 2}</span>}
      <span className="dm-v-rule" />
      <button type="button" className="icon-btn dm-v-btn" aria-label="Undo design edit" title="Undo" disabled={busy || applying || !versions.some((v) => v.applied)}
        onClick={() => void restore("undo")}><Icon name="undo" size={16} /></button>
      <button type="button" className="icon-btn dm-v-btn" aria-label="Redo design edit" title="Redo" disabled={busy || applying || !versions.some((v) => !v.applied)}
        onClick={() => void restore("redo")}><Icon name="redo" size={16} /></button>
    </div>
  </div>;
}
