import { useEffect, useRef, useState } from "react";
import { AGENT_VIEW_ALLOW, AGENT_VIEW_SANDBOX, CardFrameMessageSchema, type CardFrameMessage } from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { ScreenPlaceholder } from "./BoardCard";

type Screen = { spaceId: string; board: string; file: string; title: string };

/**
 * A screen card's face: its picture while it sleeps, its page while it is live. A live page is drawn
 * over its picture and shown only once it has drawn, and the picture goes then, so waking swaps one
 * for the other with nothing moving or blinking. A card with no picture yet shows its title and size.
 *
 * `size` is the card's size as the board holds it, and `version` changes when the card or its file
 * does; together they say which picture to ask for. `hash` is the file's own, known while it is live.
 */
export function ScreenFace({ spaceId, board, file, title, size, version, live, hash, using, onMessage }: Screen & {
  size: { w: number; h: number }; version: string; live: boolean; hash: string | undefined; using: boolean;
  onMessage: (message: CardFrameMessage) => void;
}) {
  const picture = useScreenPicture({ spaceId, board, file, title }, size, version);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { if (!live) setDrawn(false); }, [live]);
  const showing = live && drawn;
  return (
    <div className="board-face board-screen" data-waking={live && !drawn ? "" : undefined}>
      {!showing && (picture
        ? <img className="board-screen-picture" src={picture} alt="" draggable={false} />
        : <ScreenPlaceholder title={title} w={size.w} h={size.h} />)}
      {live && <ScreenFrame spaceId={spaceId} board={board} file={file} title={title} version={hash} using={using} onMessage={onMessage} onDrawn={setDrawn} />}
    </div>
  );
}

/** The last picture asked for of each card, so a card that sleeps again or comes back near the view shows it at once. */
const kept = new Map<string, { version: string; url: string }>();
const asking = new Map<string, Promise<string | null>>();

/**
 * The card's picture as a `data:` URL, drawn off screen from the page as served (`canvas.cardPicture`),
 * or null until it has come. Keep the last picture of this file until its replacement arrives.
 */
export function useScreenPicture(s: Screen, size: { w: number; h: number }, version: string): string | null {
  const card = `${s.spaceId}\n${s.board}\n${s.file}`;
  const key = `${card}\n${size.w}x${size.h}\n${version}`;
  const current = () => { const k = kept.get(card); return k && k.version === key ? k.url : null; };
  const [picture, setPicture] = useState(() => ({ card, url: current() }));
  useEffect(() => {
    const cached = current();
    if (cached) { setPicture({ card, url: cached }); return; }
    let live = true;
    let asked = asking.get(key);
    if (!asked) {
      asked = rpc().call("canvas.cardPicture", { spaceId: s.spaceId, board: s.board, card: s.file, w: size.w, h: size.h })
        .then((r) => { const made = `data:image/png;base64,${r.png}`; kept.set(card, { version: key, url: made }); return made; }, () => null)
        .finally(() => asking.delete(key));
      asking.set(key, asked);
    }
    void asked.then((made) => { if (live && made) setPicture({ card, url: made }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds every input the picture depends on
  }, [key]);
  return picture.card === card ? picture.url : null;
}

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
 * `using` puts the frame in the keyboard's order while the board is inside the page; its clicks stay
 * Realm's first script's, which reports what they land on, unless ⌥ is held. `onDrawn` hears
 * true once the page has loaded and a frame has been painted after it, keeping the last painted page visible through reloads.
 */
export function ScreenFrame({ spaceId, board, file, title, version, using, onMessage, onDrawn }: Screen & {
  version: string | undefined; using: boolean;
  onMessage: (message: CardFrameMessage) => void;
  onDrawn?: (drawn: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [painted, setPainted] = useState<string | null>(null);
  const heard = useRef(onMessage);
  heard.current = onMessage;
  const drawn = useRef(onDrawn);
  drawn.current = onDrawn;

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

  if (!url) return null;
  const loaded = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (frame.current?.src !== url) return;
      setPainted(url);
      drawn.current?.(true);
    }));
  };

  // Keep both in the same keyed list so promotion never moves the iframe in the DOM.
  const pages = painted && painted !== url ? [painted, url] : [url];
  return pages.map((src) => (
    <iframe ref={src === url ? frame : null} key={src} className="board-screen-frame" data-no-agent="screen on a board"
      inert={url !== painted} data-pending={src !== painted ? "" : undefined} src={src} sandbox={AGENT_VIEW_SANDBOX} allow={AGENT_VIEW_ALLOW}
      referrerPolicy="no-referrer" title={title} tabIndex={using && src === painted ? 0 : -1} onLoad={src === url ? loaded : undefined} />
  ));
}
