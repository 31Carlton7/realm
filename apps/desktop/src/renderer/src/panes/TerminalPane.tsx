import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getTerminalHub } from "./terminal-hub";
import { DriveFrame } from "../components/DriveFrame";
import { TerminalFindBar } from "../find/TerminalFindBar";
import { useAppStoreMaybe } from "../state/store";
import type { PaneProps } from "./registry";

/** Thin view over the hub-owned xterm: mount = attach host element, unmount = detach. State lives in the hub.
 *  While the terminal has produced no output yet, a centered hint (cwd name + key shortcuts) floats over
 *  the empty pane and fades out on first data (V-F3).
 *
 *  Takes ids rather than an Item so a session's terminal side panel (W4) can render it too — that
 *  terminal has an item server-side, but it is hidden from every listing, so the client never holds one. */
export function TerminalView({ terminalId, title, visible }: { terminalId: string; title: string; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hasData, setHasData] = useState(() => getTerminalHub().hasData(terminalId));
  // Store-maybe, exactly as the browser pane watches its own driving flag: `terminal-pane.test.tsx`
  // renders this view bare, and a component that threw outside the provider would take those tests
  // with it.
  const store = useAppStoreMaybe();
  const subscribe = useCallback((cb: () => void) => (store ? store.subscribe(cb) : () => {}), [store]);
  const driving = useSyncExternalStore(subscribe, () => store?.getState().terminalDriving[terminalId] ?? false);

  // Read by the mount below, which may finish after the `visible` effect has already run.
  const shown = useRef(visible);
  shown.current = visible;

  useEffect(() => {
    const container = ref.current!;
    const hub = getTerminalHub();
    let undo: (() => void) | null = null;
    let gone = false;
    const mount = () => {
      if (gone) return;
      const entry = hub.acquire(terminalId);
      entry.attach(container);
      const ro = new ResizeObserver(() => { try { entry.fit.fit(); } catch { /* not visible */ } });
      ro.observe(container);
      undo = () => { ro.disconnect(); entry.detach(); };
      return entry;
    };
    // xterm is its own chunk. Once it is here (every mount after the first) the terminal attaches in
    // this effect as it always did; the first one waits for it, with the hint already drawn over the
    // empty pane, and then takes the focus the `visible` effect could not give it.
    if (hub.ready()) mount();
    else void hub.whenReady().then(() => {
      const entry = mount();
      if (entry && shown.current) try { entry.term.focus(); } catch { /* ignore */ }
    }, (e: unknown) => console.warn("[terminal] xterm failed to load:", e));
    return () => { gone = true; undo?.(); };
  }, [terminalId]);

  useEffect(() => {
    const hub = getTerminalHub();
    if (hub.hasData(terminalId)) { setHasData(true); return; }
    setHasData(false);
    return hub.onFirstData(terminalId, () => setHasData(true));
  }, [terminalId]);

  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      const hub = getTerminalHub();
      if (!hub.has(terminalId)) return;
      const entry = hub.acquire(terminalId);
      try { entry.fit.fit(); entry.term.focus(); } catch { /* ignore */ }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, terminalId]);

  return (
    <div className="terminal-pane" ref={ref}>
      {/* Kept mounted so the opacity transition can actually fade it; hidden = inert. */}
      <div className="terminal-hint" data-hidden={hasData || undefined} aria-hidden={hasData}>
        <div className="terminal-hint-path">{title}</div>
        <div className="terminal-hint-keys">⌘\ split · ⌘K commands</div>
      </div>
      <DriveFrame active={driving} subject="this terminal" />
    </div>
  );
}

/** The standalone terminal pane (a `terminal` item in the layout), with ⌘F's find bar over it. */
export function TerminalPane({ item, visible }: PaneProps) {
  return (
    <div className="terminal-pane-col">
      <TerminalFindBar itemId={item.id} terminalId={item.refId} />
      <TerminalView terminalId={item.refId} title={item.title} visible={visible} />
    </div>
  );
}
