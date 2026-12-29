import { Icon } from "@realm/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HiddenAppInfo, Viewer, ViewerInput } from "@realm/contracts";
import type { PaneProps } from "../registry";
import { rpc } from "../../rpc/client";
import { useFadedScroller } from "../../components/ScrollFades";
import { ViewerInputSocket, buttonOf, keyFrame, modifiersOf } from "./viewer-input";

/**
 * The App pane: a quiet app Realm launched (`viewers.launch`), shown as a picture and driven from
 * here, as the simulator pane shows a phone. The app never has a window anyone can see; its page is a
 * screencast over DevTools, which the server serves as MJPEG for an `<img>` and takes input for on a
 * socket beside it (`apps/server/src/viewers`).
 *
 * Which app a pane shows lives only as long as the app does, so it is kept here in memory rather than
 * on the pane's row: a pane brought back after a relaunch asks again.
 */
const chosen = new Map<string, HiddenAppInfo>();

const APPS_EVERY_MS = 2000;

export function ViewerPane({ item, visible }: PaneProps) {
  const [app, setApp] = useState<HiddenAppInfo | null>(() => chosen.get(item.id) ?? null);
  const pick = useCallback((a: HiddenAppInfo | null) => {
    if (a) chosen.set(item.id, a); else chosen.delete(item.id);
    setApp(a);
  }, [item.id]);

  if (app) return <ViewerScreen key={app.id} appId={app.id} title={app.title} visible={visible} onEnded={() => pick(null)} />;
  return <AppChooser visible={visible} onPick={pick} />;
}

/** The apps Realm runs hidden, to choose one from, and a way to run another. */
function AppChooser({ visible, onPick }: { visible: boolean; onPick: (a: HiddenAppInfo) => void }) {
  const [apps, setApps] = useState<HiddenAppInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { ref: body, fades } = useFadedScroller();

  useEffect(() => {
    if (!visible) return;
    let live = true;
    const read = () => void rpc().call("viewers.apps", {}).then((r) => { if (live) setApps(r.apps); }).catch(() => {});
    read();
    const t = setInterval(read, APPS_EVERY_MS);
    return () => { live = false; clearInterval(t); };
  }, [visible]);

  const run = async () => {
    const path = await window.realm?.pickFolder?.();
    if (!path) return;
    setBusy(true);
    setNote(null);
    try {
      onPick((await rpc().call("viewers.launch", { path })).app);
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="viewer-pane">
      {fades}
      <div className="viewer-body" ref={body}>
        <div className="viewer-choose">
          <h2 className="viewer-title">An app running hidden</h2>
          <p className="viewer-hint">Realm runs it with no window and no Dock icon, so it never takes the screen, and shows it here.</p>
          {apps && apps.length > 0 && (
            <div className="viewer-apps">
              {apps.map((a) => (
                <button key={a.id} type="button" className="viewer-app" onClick={() => onPick(a)}>
                  <span className="viewer-app-name">{a.title}</span>
                  {a.pid !== null && <span className="viewer-app-pid">pid {a.pid}</span>}
                </button>
              ))}
            </div>
          )}
          {apps && apps.length === 0 && <p className="viewer-empty">No app is running hidden.</p>}
          {note && <p className="viewer-note" role="status">{note}</p>}
          <button type="button" className="viewer-run" disabled={busy} onClick={() => void run()}>
            <Icon name="folder" size={16} />
            {busy ? "Starting…" : "Run an Electron app…"}
          </button>
        </div>
      </div>
    </div>
  );
}

type Size = { width: number; height: number };

/** The picture laid whole into the box at the largest size that fits, in CSS pixels: the `<img>` is
 *  exactly the picture, so its outline and focus ring are the picture's edge, and a point on it is a
 *  point on the app's page with no bars to account for. */
export function fitPicture(box: Size, picture: Size): Size {
  const scale = Math.min(box.width / picture.width, box.height / picture.height);
  return { width: Math.floor(picture.width * scale), height: Math.floor(picture.height * scale) };
}

/**
 * The app's picture and everything drawn over it. All of it is in this one box, so the layers a
 * quiet Realm's browser panes arrive as (`Viewer.layersUrl`) have one place to be laid over the
 * window's picture.
 *
 * The box asks for frames at its own size in device pixels and asks again whenever it is resized.
 * While the pane is hidden the picture is closed, so the app stops being screencast for nobody.
 */
export function ViewerScreen({ appId, title, visible, onEnded }: {
  appId: string; title: string | null; visible: boolean; onEnded: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  const input = useRef<ViewerInputSocket | null>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [live, setLive] = useState(false);
  const sent = useRef<Size | null>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setBox((b) => (width > 0 && height > 0 && (b?.width !== width || b?.height !== height) ? { width, height } : b));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // What the server is asked for: the box in device pixels.
  const dpr = window.devicePixelRatio || 1;
  const width = box ? Math.round(box.width * dpr) : 0, height = box ? Math.round(box.height * dpr) : 0;
  const size = useMemo(() => (width > 0 ? { width, height } : null), [width, height]);

  // One viewer for as long as the pane shows this app, opened at the size the pane first had.
  const opening = size !== null && !failed && !ended;
  useEffect(() => {
    if (!opening) return;
    let live = true;
    let opened: Viewer | null = null;
    const first = sent.current ?? size!;
    void rpc().call("viewers.open", { kind: "electron", appId, maxWidth: first.width, maxHeight: first.height }).then((r) => {
      opened = r.viewer;
      if (!live) { void rpc().call("viewers.close", { viewerId: r.viewer.id }).catch(() => {}); return; }
      sent.current = first;
      setViewer(r.viewer);
    }).catch((err: Error) => {
      // An app that quit while nobody was looking is not a failure to report in the server's words.
      void rpc().call("viewers.apps", {}).then((r) => r.apps.some((a) => a.id === appId), () => true).then((there) => {
        if (live) { if (there) setFailed(err.message); else setEnded(true); }
      });
    });
    return () => {
      live = false;
      if (opened) void rpc().call("viewers.close", { viewerId: opened.id }).catch(() => {});
      setViewer(null);
    };
    // The size it opens at is read once; a resize after that is `viewers.resize`'s.
  }, [opening, appId]);

  useEffect(() => {
    if (!viewer || !size) return;
    if (sent.current?.width === size.width && sent.current?.height === size.height) return;
    sent.current = size;
    void rpc().call("viewers.resize", { viewerId: viewer.id, maxWidth: size.width, maxHeight: size.height }).catch(() => {});
  }, [viewer, size]);

  // The app quitting shows as its socket closing; whether it is gone is the server's to say.
  const checkGone = useCallback(() => {
    void rpc().call("viewers.apps", {}).then((r) => { if (!r.apps.some((a) => a.id === appId)) setEnded(true); }).catch(() => {});
  }, [appId]);

  useEffect(() => {
    if (!viewer || !visible) return;
    const socket = new ViewerInputSocket(viewer.inputUrl, checkGone);
    input.current = socket;
    return () => { socket.close(); input.current = null; };
  }, [viewer, visible, checkGone]);

  // Each picture is a new connection, which shows nothing until its first frame.
  // Reset while rendering, not in an effect: an effect runs after the new `<img>` is in the page, so
  // a first frame that lands before it would be wiped, leaving "Connecting" over a picture that is drawn.
  const [connection, setConnection] = useState({ viewer, visible });
  if (connection.viewer !== viewer || connection.visible !== visible) {
    setConnection({ viewer, visible });
    setLive(false);
  }
  const onFrame = (img: HTMLImageElement) => {
    setLive(true);
    if (img.naturalWidth > 0) setNatural((n) => (n?.width === img.naturalWidth && n?.height === img.naturalHeight ? n : { width: img.naturalWidth, height: img.naturalHeight }));
  };
  const fitted = box && natural ? fitPicture(box, natural) : null;

  /* Closing the picture is clearing its source, not only taking it out: an `<img>` on a stream that
     is merely detached can keep reading it. The cleanup a ref returns runs as the element goes. */
  const pictureRef = useCallback((img: HTMLImageElement | null) => {
    picture.current = img;
    if (!img) return;
    return () => { img.removeAttribute("src"); picture.current = null; };
  }, []);

  const clicks = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const held = useRef<"left" | "middle" | "right" | "none">("none");
  const pointer = (e: React.PointerEvent | React.WheelEvent, action: "down" | "up" | "move" | "wheel", clickCount = 1) => {
    const rect = picture.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const button = action === "down" || action === "up" ? buttonOf((e as React.PointerEvent).button) : held.current;
    input.current?.send({
      type: "pointer", action, button, clickCount,
      x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height,
      modifiers: modifiersOf(e),
      ...(action === "wheel" ? { deltaX: (e as React.WheelEvent).deltaX, deltaY: (e as React.WheelEvent).deltaY } : {}),
    } as ViewerInput);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    // Focus follows the press, so typing goes to the app rather than to whatever had the caret.
    e.currentTarget.focus();
    const c = clicks.current, now = performance.now();
    c.count = now - c.at < 500 && Math.abs(e.clientX - c.x) < 4 && Math.abs(e.clientY - c.y) < 4 ? c.count + 1 : 1;
    Object.assign(c, { at: now, x: e.clientX, y: e.clientY });
    held.current = buttonOf(e.button);
    pointer(e, "down", c.count);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (held.current === "none") return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    pointer(e, "up", clicks.current.count);
    held.current = "none";
  };
  const onKey = (action: "down" | "up") => (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Realm's own chords stay Realm's, as on the simulator: ⌘K opens the palette over an app too.
    if (e.metaKey) return;
    e.preventDefault();
    input.current?.send(keyFrame(action, e));
  };

  const named = viewer?.title ?? title;
  const status = ended ? `${named ?? "The app"} has quit.` : failed ?? (!live ? `Connecting to ${named ?? "the app"}…` : null);
  return (
    <div className="viewer-pane">
      <div className="viewer-screen" ref={stage} data-live={live || undefined}
        tabIndex={0} role="application" aria-label={named ? `${named}, running hidden` : "App running hidden"}
        onPointerDown={onPointerDown} onPointerMove={(e) => pointer(e, "move")} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onWheel={(e) => pointer(e, "wheel")} onKeyDown={onKey("down")} onKeyUp={onKey("up")}>
        {viewer && visible && !ended && (
          <img ref={pictureRef} className="viewer-picture" src={viewer.streamUrl} alt="" draggable={false}
            style={fitted ? { width: fitted.width, height: fitted.height } : undefined}
            onLoad={(e) => onFrame(e.currentTarget)} onError={checkGone} />
        )}
        {status && (
          <div className="viewer-status" role="status">
            <span>{status}</span>
            {(ended || failed) && <button type="button" className="viewer-again" onClick={onEnded}>Choose an app</button>}
          </div>
        )}
      </div>
    </div>
  );
}
