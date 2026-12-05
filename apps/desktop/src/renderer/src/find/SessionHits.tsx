import { useEffect, useRef, useState } from "react";
import type { SessionSearchHit } from "@realm/contracts";
import { rpc } from "../rpc/client";
import { useDissolve } from "../components/ScrollFades";

/** How long typing rests before the space's index is asked. */
const QUERY_WAIT_MS = 150;

/** The space's sessions whose words match, one row a session, best first. `null` while a query is
 *  out, so the bar does not say "No matches" for the words it has not asked about yet. */
export function useSessionHits(spaceId: string, query: string, enabled: boolean): SessionSearchHit[] | null {
  const [hits, setHits] = useState<SessionSearchHit[] | null>([]);
  useEffect(() => {
    const q = query.trim();
    if (!enabled || q === "") { setHits([]); return; }
    setHits(null);
    let live = true;
    const timer = window.setTimeout(() => {
      rpc().call("search.sessions", { spaceId, query: q })
        .then((found) => { if (live) setHits(found); })
        .catch(() => { if (live) setHits([]); });
    }, QUERY_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [spaceId, query, enabled]);
  return hits;
}

/** The hits under the bar: a session's title, and the words around its best match. */
export function SessionHits({ hits, active, currentSessionId, onPick }: {
  hits: readonly SessionSearchHit[];
  active: number;
  currentSessionId: string;
  onPick: (hit: SessionSearchHit) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useDissolve(list);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-hit="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if (hits.length === 0) return null;
  return (
    <div className="find-hits">
      <div className="find-hits-list" ref={list} role="listbox" aria-label="Sessions that match">
        {hits.map((hit, i) => (
          <button key={hit.sessionId} type="button" role="option" className="find-hit" data-hit={i}
            aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(hit)}>
            <span className="find-hit-title">
              <span className="find-hit-name">{hit.title}</span>
              {hit.sessionId === currentSessionId && <span className="find-hit-here">This session</span>}
            </span>
            <span className="find-hit-snippet">
              {hit.snippet.map((part, k) => (part.match ? <mark key={k}>{part.text}</mark> : <span key={k}>{part.text}</span>))}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
