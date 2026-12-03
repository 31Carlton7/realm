import { useEffect, useState } from "react";
import type { DesignElement, MethodResult } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { rpc } from "../../rpc/client";
import { Spinner } from "../../components/Spinner";
import { formatDuration } from "../session/tool-group";
import { SubagentModelMark } from "../agents-tab/StateMark";
import { elementName } from "./design/read-styles";
import type { RunningEdit } from "./design/use-design-runs";

/**
 * Design mode's Ask box and versions bar, docked under the page (a native view paints over anything
 * drawn on it). The Ask is scoped to the selected element — its chip says which — and goes through
 * `browsers.designAsk`, the session's own send path; while the edit runs the box says what it is
 * editing and for how long. Versions are the checkpoints the session's design edits made: undo and
 * redo move between them.
 */
export function DesignAsk({ browserId, sessionId, element, run, onAsked, onStop, onRestore, onError }: {
  browserId: string;
  sessionId: string;
  element: DesignElement;
  /** This session's edit in flight, if any. */
  run: RunningEdit | null;
  onAsked(): void;
  onStop(): void;
  onRestore(): void;
  onError(message: string): void;
}) {
  const [prompt, setPrompt] = useState("");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<MethodResult<"browsers.designVersions">>([]);

  useEffect(() => {
    let active = true;
    const client = rpc();
    const read = () => void client.call("browsers.designVersions", { sessionId })
      .then((result) => { if (active) setVersions(result); }).catch(() => {});
    const off = client.on("checkpoints.changed", read);
    read();
    return () => { active = false; off(); };
  }, [sessionId]);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); }
    catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function ask() {
    const text = prompt;
    await rpc().call("browsers.designAsk", { browserId, sessionId, element, prompt: text });
    setSaid(text.trim());
    setPrompt("");
    onAsked();
  }

  async function restore(direction: "undo" | "redo") {
    if ((await rpc().call("browsers.designRestore", { sessionId, direction })).restored) onRestore();
    setVersions(await rpc().call("browsers.designVersions", { sessionId }));
  }

  // The checkpoints are newest-first or oldest-first, whichever the server says: the bar reads oldest to newest.
  const ordered = [...versions].sort((a, b) => a.createdAt - b.createdAt);
  const current = ordered.reduce((at, v, i) => (v.applied ? i : at), -1);
  const { name } = elementName(element.selector);
  const applying = run !== null;

  return <div className="dm-dock">
    <form className="dm-ask" data-applying={applying || undefined}
      onSubmit={(event) => { event.preventDefault(); if (!applying && prompt.trim()) void act(ask); }}>
      {applying ? <>
        <div className="dm-working">
          <Spinner size={12} />Editing {run.file ?? "the source"}
          <span className="dm-working-m">{formatDuration(run.elapsedMs)}</span>
          <span className="dm-model"><SubagentModelMark kind={run.kind} size={14} />{run.model}</span>
          <button type="button" className="dm-send dm-stop" aria-label="Stop the design edit" onClick={onStop}><span className="dm-stopmark" /></button>
        </div>
        <div className="dm-said">{said}</div>
      </> : <>
        <input className="dm-ask-input" aria-label="Design prompt" placeholder="Ask about this element" value={prompt}
          onChange={(event) => setPrompt(event.target.value)} />
        <div className="dm-ask-ctl">
          <span className="dm-target" title={element.parents.concat(element.selector).join(" › ")}><Icon name="designPick" size={12} />{name}</span>
          <span className="dm-ask-spacer" />
          <button type="submit" className="dm-send" aria-label="Apply design edit" disabled={busy || !prompt.trim()}><Icon name="arrowUp" size={14} /></button>
        </div>
      </>}
    </form>
    <div className="dm-versions" role="group" aria-label="Versions">
      <span className="dm-versions-lab">Versions</span>
      <span className="dm-v-pill" data-on={current < 0 && !applying || undefined}>Original</span>
      {ordered.map((v, i) => <span key={v.id} className="dm-v-pill" data-on={i === current && !applying || undefined} title={v.label}>v{i + 2}</span>)}
      {applying && <span className="dm-v-pill" data-on><Spinner size={10} />v{ordered.length + 2}</span>}
      <span className="dm-v-rule" />
      <button type="button" className="icon-btn dm-v-btn" aria-label="Undo design edit" title="Undo" disabled={busy || applying || !versions.some((v) => v.applied)}
        onClick={() => void act(() => restore("undo"))}><Icon name="undo" size={16} /></button>
      <button type="button" className="icon-btn dm-v-btn" aria-label="Redo design edit" title="Redo" disabled={busy || applying || !versions.some((v) => !v.applied)}
        onClick={() => void act(() => restore("redo"))}><Icon name="redo" size={16} /></button>
    </div>
  </div>;
}
