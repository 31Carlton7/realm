import { Icon } from "@realm/ui";
import { useEffect, useMemo, useState } from "react";
import type { Block } from "../panes/session/transcript-model";
import { formatDuration } from "../panes/session/tool-group";
import { useApp } from "../state/store";
import { bandOf } from "../state/viewer";
import { Spinner } from "./Spinner";

/**
 * Where an answer asked for from a surface lives: in a session the person already has (`kept`), in a
 * session made for the question that no list shows yet (`unsaved`), or the same once saved (`saved`).
 */
export type AnswerHome = "kept" | "unsaved" | "saved";

/**
 * A question asked from a surface that is not a session, such as the media viewer, answered on that
 * surface as one raised card over its prompter (30-image-viewer). Nothing here leaves the surface on
 * its own: going to the session is a button, and a question that made its own session says it is not
 * saved and offers the two ways to keep it, saving it and staying or opening it.
 */
export function AnswerInPlace({ blocks, busy, home, onSave, onOpen }: {
  /** The exchange: the surface's own part of the session's transcript, from its first question. */
  blocks: readonly Block[];
  busy: boolean;
  home: AnswerHome;
  /** Keep an unsaved session in the space's list and stay here. */
  onSave: () => void;
  /** Go to the session, keeping it first when it is unsaved. */
  onOpen: () => void;
}) {
  const band = useMemo(() => bandOf(blocks, busy), [blocks, busy]);
  const initial = useApp((s) => s.userName.trim().charAt(0).toUpperCase() || "Y");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [busy]);
  if (!band) return null;
  const elapsed = formatDuration(Math.max(0, (band.endedAt ?? now) - band.startedAt));
  return (
    <div className="answer-band" data-state={busy ? "working" : "done"}>
      <div className="answer-band-ask"><span className="answer-band-you" aria-hidden="true">{initial}</span><span className="answer-band-ask-text">{band.ask}</span></div>
      <div className="answer-band-run">
        {busy ? <Spinner size={12} /> : <Icon name="checkCircle" size={16} className="answer-band-ok" />}
        <span>{busy ? "Working" : "Done"}</span>
        <span className="answer-band-meta">· {elapsed}</span>
        {band.step && <span className="answer-band-step">· {band.step}</span>}
        <span className="answer-band-actions">
          {home === "unsaved" && (
            <button type="button" className="answer-band-action" title="Adds it to this space's sessions; you stay here" onClick={onSave}>
              <Icon name="add" size={14} />Save as a session
            </button>
          )}
          {home === "saved" && <span className="answer-band-saved"><Icon name="tick2" size={14} />Saved</span>}
          <button type="button" className="answer-band-action" title="Goes to the session; this closes" onClick={onOpen}>
            {home === "unsaved" ? "Open in new session" : "Open session"}<Icon name="external" size={14} />
          </button>
        </span>
      </div>
      {!busy && band.answer && <div className="answer-band-answer">{band.answer}</div>}
      {home === "unsaved" && !busy && <div className="answer-band-note">Not saved. Closing this discards it.</div>}
    </div>
  );
}
