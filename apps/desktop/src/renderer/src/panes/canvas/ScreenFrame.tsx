import { useEffect, useRef, useState } from "react";
import { AGENT_VIEW_ALLOW, AGENT_VIEW_SANDBOX, CARD_FRAME_MODE, CardFrameMessageSchema, type CardFrameCommand, type CardFrameMessage } from "@realm/contracts";
import { rpc } from "../../rpc/client";

/**
 * A screen card's page, framed: served by `canvas.cardPage` on a host of its own, sandboxed to scripts
 * alone with no permissions, as an agent view is. Its address is released when the frame goes (the
 * card sleeps, the board closes), when the page is loaded again, and when it arrives for a frame that
 * has gone already.
 *
 * The page's own scripts can post anything Realm's first script can, so a message is taken only from
 * this frame's own window and only when it parses as one of the card's messages. Nothing in one is run.
 *
 * `version` is the card file's hash: the page is asked for once it is known, and again when it changes.
 * `using` gives the page its own clicks; otherwise Realm's first script keeps them.
 */
export function ScreenFrame({ spaceId, board, file, title, version, using, onMessage }: {
  spaceId: string; board: string; file: string; title: string; version: string | undefined; using: boolean;
  onMessage: (message: CardFrameMessage) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const heard = useRef(onMessage);
  heard.current = onMessage;
  const use = useRef(using);
  use.current = using;

  useEffect(() => {
    if (version === undefined) return;
    let gone = false;
    let mounted: string | null = null;
    rpc().call("canvas.cardPage", { spaceId, board, card: file }).then((r) => {
      if (gone) { void rpc().call("apps.release", { url: r.url }).catch(() => {}); return; }
      mounted = r.url;
      setUrl(r.url);
    }, () => {});
    return () => {
      gone = true;
      if (mounted) void rpc().call("apps.release", { url: mounted }).catch(() => {});
      setUrl(null);
    };
  }, [spaceId, board, file, version]);

  useEffect(() => {
    const receive = (e: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || e.source !== own) return;
      const m = CardFrameMessageSchema.safeParse(e.data);
      if (m.success) heard.current(m.data);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  const tell = () => {
    const mode: CardFrameCommand = { type: CARD_FRAME_MODE, pointer: !use.current };
    // The frame's origin is opaque, so it has no name to post to; this is its own window.
    frame.current?.contentWindow?.postMessage(mode, "*");
  };
  useEffect(tell, [using]);

  if (!url) return null;
  return (
    <iframe ref={frame} key={url} className="board-screen-frame" data-no-agent="screen on a board" src={url} sandbox={AGENT_VIEW_SANDBOX} allow={AGENT_VIEW_ALLOW}
      referrerPolicy="no-referrer" title={title} tabIndex={using ? 0 : -1} onLoad={tell} />
  );
}
