import { useEffect, useState } from "react";
import type { DesignElement, MethodResult } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { rpc } from "../../rpc/client";

export function DesignAsk({ browserId, sessionId, element, onRestore, onError }: {
  browserId: string;
  sessionId: string;
  element: DesignElement;
  onRestore(): void;
  onError(message: string): void;
}) {
  const [prompt, setPrompt] = useState("");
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

  async function act(run: () => Promise<void>) {
    setBusy(true);
    try { await run(); }
    catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function ask() {
    await rpc().call("browsers.designAsk", { browserId, sessionId, element, prompt });
    setPrompt("");
  }

  async function restore(direction: "undo" | "redo") {
    if ((await rpc().call("browsers.designRestore", { sessionId, direction })).restored) onRestore();
    setVersions(await rpc().call("browsers.designVersions", { sessionId }));
  }

  return <form className="browser-notice browser-find" onSubmit={(event) => { event.preventDefault(); void act(ask); }}>
    <span className="browser-notice-text" title={element.parents.concat(element.selector).join(" › ")}>{element.selector}</span>
    <input className="browser-find-input" aria-label="Design prompt" placeholder="Ask about this element"
      value={prompt} onChange={(event) => setPrompt(event.target.value)} />
    <button type="submit" className="icon-btn" aria-label="Apply design edit" disabled={busy || !prompt.trim()}>
      <Icon name="send" size={14} />
    </button>
    <button type="button" className="icon-btn" aria-label="Undo design edit" disabled={busy || !versions.some((v) => v.applied)}
      onClick={() => void act(() => restore("undo"))}><Icon name="undo" size={14} /></button>
    <button type="button" className="icon-btn" aria-label="Redo design edit" disabled={busy || !versions.some((v) => !v.applied)}
      onClick={() => void act(() => restore("redo"))}><Icon name="redo" size={14} /></button>
  </form>;
}
