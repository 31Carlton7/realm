import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardApplyResult, BoardOp, BoardState } from "@realm/contracts";
import { rpc } from "../../rpc/client";

/** `look` changes when a component or token the screen is drawn from does, though its own file did not. */
export type CardBody = { text: string; hash: string; look?: string };

export type BoardView = {
  /** The board as last read, or null before the first read lands. */
  state: BoardState | null;
  error: string | null;
  /** The text of the notes read so far, by card id. A note's text is read only once it is near the view. */
  bodies: Record<string, CardBody>;
  /** Counts each card's changes heard since the board opened, so a picture whose file changed loads again. */
  versions: Record<string, number>;
  /** Read the text of these cards, unless it is already read or on its way. */
  want: (ids: readonly string[]) => void;
  /** Restore last good, for a board whose board.json does not parse. */
  restore: () => Promise<void>;
  /** One change to the board. The answer's `inverse` is what an undo of it sends. */
  apply: (op: BoardOp) => Promise<BoardApplyResult>;
  /** Read the board again, and the text of these cards with it; answers their text by card id. */
  refresh: (ids?: readonly string[]) => Promise<Record<string, string>>;
  /** Read the board again, and answer each card's `rev` as it stands. */
  revs: () => Promise<ReadonlyMap<string, number>>;
  /** Tell the server which cards this window has selected: what an agent reads as "these". */
  select: (ids: readonly string[]) => Promise<unknown>;
};

/**
 * One board, read through `canvas.read` and kept current by `canvas.changed`. An event names the cards
 * that changed, and only those cards' text is read again; the board's own small file comes with every
 * read. The board's state is this hook's, never the window's store: each open board is its own.
 */
export function useBoard(spaceId: string, board: string): BoardView {
  const [state, setState] = useState<BoardState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bodies, setBodies] = useState<Record<string, CardBody>>({});
  const [versions, setVersions] = useState<Record<string, number>>({});
  /** Ids whose text is read or on its way, so a card that stays near the view is read once. */
  const asked = useRef(new Set<string>());
  /** The board's name as events carry it, from the first read. */
  const name = useRef<string | null>(null);
  const live = useRef(true);

  const read = useCallback(async (ids: readonly string[]): Promise<BoardState> => {
    const next = await rpc().call("canvas.read", { spaceId, board, bodies: [...ids] });
    if (!live.current) return next;
    name.current = next.board;
    setState(next);
    setError(null);
    if (next.bodies.length > 0) {
      setBodies((prev) => {
        const out = { ...prev };
        for (const b of next.bodies) out[b.id] = { text: b.text, hash: b.hash, look: b.look };
        return out;
      });
    }
    return next;
  }, [spaceId, board]);

  useEffect(() => {
    live.current = true;
    asked.current = new Set();
    name.current = null;
    setState(null); setBodies({}); setVersions({});
    read([]).catch((e) => { if (live.current) setError(e instanceof Error ? e.message : String(e)); });
    const off = rpc().on("canvas.changed", (e) => {
      if (e.spaceId !== spaceId || e.board !== name.current) return;
      if (e.cards.length > 0) {
        setVersions((prev) => {
          const out = { ...prev };
          for (const id of e.cards) out[id] = (out[id] ?? 0) + 1;
          return out;
        });
      }
      // A card whose text was never read stays unread until it comes near the view.
      const again = e.cards.filter((id) => asked.current.has(id));
      read(again).catch(() => {});
    });
    return () => { live.current = false; off(); };
  }, [spaceId, board, read]);

  const want = useCallback((ids: readonly string[]) => {
    const fresh = ids.filter((id) => !asked.current.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) asked.current.add(id);
    read(fresh).catch(() => { for (const id of fresh) asked.current.delete(id); });
  }, [read]);

  const restore = useCallback(async () => {
    const next = await rpc().call("canvas.restore", { spaceId, board });
    if (live.current) setState(next);
  }, [spaceId, board]);

  const apply = useCallback((op: BoardOp) => rpc().call("canvas.apply", { spaceId, board, op, by: "you" }), [spaceId, board]);

  const refresh = useCallback((ids: readonly string[] = []) => {
    for (const id of ids) asked.current.add(id);
    return read(ids).then((next) => Object.fromEntries(next.bodies.map((b) => [b.id, b.text])));
  }, [read]);

  const revs = useCallback(() => read([]).then((next) => new Map(next.doc.cards.map((c) => [c.id, c.rev]))), [read]);

  const select = useCallback((ids: readonly string[]) => rpc().call("canvas.select", { spaceId, board, cards: [...ids] }), [spaceId, board]);

  return { state, error, bodies, versions, want, restore, apply, refresh, revs, select };
}
