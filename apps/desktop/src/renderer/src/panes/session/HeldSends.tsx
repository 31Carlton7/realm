import type { SessionHeld } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useState } from "react";
import { Markdown } from "./Markdown";

/** The messages sent to a session's computer that have not reached it, as the person's own bubbles
 *  at the end of the transcript, each saying it waits. */
export function HeldSends({ sends }: { sends: SessionHeld["sends"] }) {
  return sends.map((s) => (
    <div key={s.id} className="msg-user-row msg-held" data-held="">
      {s.text && <Markdown className="msg-user" text={s.text} typed />}
      <div className="msg-user-meta"><span className="msg-held-note">Waiting to send</span></div>
    </div>
  ));
}

/** Under the prompter while the session's computer is stopped: Realm never starts it on a send, so
 *  this says so and offers Start. */
export function StoppedComputer({ name, onStart }: { name: string; onStart: () => Promise<unknown> }) {
  const [starting, setStarting] = useState(false);
  const start = () => {
    setStarting(true);
    const done = () => setStarting(false);
    onStart().then(done, done);
  };
  return (
    <p className="composer-host-note" role="status">
      <Icon name="machine" size={14} />
      <span>{name} is stopped.</span>
      <button type="button" className="btn sm" aria-label={starting ? `Starting ${name}` : `Start ${name}`} disabled={starting} onClick={start}>
        {starting ? "Starting…" : "Start"}
      </button>
    </p>
  );
}
