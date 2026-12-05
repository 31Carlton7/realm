import {
  QUICK_CHAT_HIDE_FROM_SHARING_KEY, QUICK_CHAT_SHORTCUT_KEY, acceleratorForChord, quickChatHiddenFrom, chordFromEvent, displayKeyChord,
  type QuickChatShortcutState,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";

/**
 * The quick chat panel's two settings: the key that opens it from any app, and whether it is left
 * out of screen shares (main/quick-chat-panel.ts). Each is a row of Keys ▸ From anywhere.
 *
 * The key is recorded here rather than written in keybindings.json, because main registers it with
 * the system and the answer can be no. What the system did with it is asked of main, never assumed
 * from the stored chord: a chord that was refused is drawn with the sentence that says so.
 */
export function QuickChatShortcutRow() {
  const run = useApp((s) => s.run);
  const panel = window.realm?.quickChatPanel;
  const [shortcut, setShortcut] = useState<QuickChatShortcutState | null>(null);
  const [recording, setRecording] = useState(false);
  /** A press that cannot be a system-wide key, said under the recorder until the next press. */
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void panel?.shortcut().then((s) => { if (alive) setShortcut(s); }).catch(() => {});
    return () => { alive = false; };
  }, [panel]);

  /** Register first, then keep: the stored chord is what main registers on the next launch. */
  const record = (chord: string | null) => run(async () => {
    if (!panel) return;
    setShortcut(await panel.setShortcut(chord));
    await rpc().call("settings.set", { key: QUICK_CHAT_SHORTCUT_KEY, value: chord ?? "" });
  });

  const onRecorderKey = (e: React.KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") { setRecording(false); setRefused(null); return; }
    const chord = chordFromEvent(e.nativeEvent, window.realm?.platform);
    if (chord === null) return; // a modifier on its own: the chord is still being pressed
    if (chord === "backspace" || chord === "delete") { setRecording(false); setRefused(null); record(null); return; }
    if (acceleratorForChord(chord, window.realm?.platform) === null) { setRefused(displayKeyChord(chord)); return; }
    setRecording(false);
    setRefused(null);
    record(chord);
  };

  const chord = shortcut?.chord ?? null;
  return (
    <div className="sp-row sp-set" data-setting="quick-chat-shortcut"
      title="Works while another app is in front, and with no Realm window open. Press it again, or Escape, to put the quick chat away.">
      <div className="txt">
        <div className="lbl">Open the quick chat from any app</div>
        {recording
          ? <div className="cap">{refused ? `${refused} needs ⌘, ⌃ or ⌥ with it. ` : ""}Press the shortcut. Delete clears it, Escape cancels.</div>
          : chord !== null && shortcut?.registered === false
            ? <div className="cap" role="alert">macOS did not give Realm {displayKeyChord(chord)}, so it opens nothing. Record a different one.</div>
            : chord === null && shortcut !== null
              ? <div className="cap">No shortcut</div>
              : null}
      </div>
      <button type="button" className={chord === null || recording ? "sp-btn secondary" : "sp-kbds"} aria-label="Quick chat shortcut" aria-pressed={recording}
        disabled={!panel || shortcut === null}
        onClick={() => { setRecording((r) => !r); setRefused(null); }} onKeyDown={onRecorderKey} onBlur={() => { setRecording(false); setRefused(null); }}>
        {recording ? "Recording…" : chord === null ? "Record shortcut" : <ChordKeys chord={chord} />}
      </button>
    </div>
  );
}

export function QuickChatHideRow() {
  const run = useApp((s) => s.run);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let alive = true;
    void rpc().call("settings.get", { key: QUICK_CHAT_HIDE_FROM_SHARING_KEY })
      .then(({ value }) => { if (alive) setHidden(quickChatHiddenFrom(value)); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const toggleHidden = (on: boolean) => run(async () => {
    setHidden(on);
    window.realm?.quickChatPanel?.setHideFromSharing(on);
    await rpc().call("settings.set", { key: QUICK_CHAT_HIDE_FROM_SHARING_KEY, value: on });
  });

  return (
    <div className="sp-row sp-set" data-setting="quick-chat-hide"
      title="Measured on macOS 27: screenshots and screen recordings of the display, and captures of the window alone, leave it out. The window is still listed, without a name, to an app that captures the screen. What the other side of a call sees was not checked.">
      <div className="txt">
        <div className="lbl">Hide the quick chat from screen sharing</div>
        <div className="cap with-info">Left out of screenshots and screen recordings on this Mac. The meeting assistant always is.<span className="sp-info" title="Not yet checked from the other side of a call."><Icon name="info" size={14} /></span></div>
      </div>
      <input type="checkbox" role="switch" className="switch" aria-label="Hide the quick chat from screen sharing"
        checked={hidden} onChange={(e) => toggleHidden(e.target.checked)} />
    </div>
  );
}

/** A chord as the design draws it: one keycap per key, so ⌃⌥Space reads as three. */
function ChordKeys({ chord }: { chord: string }) {
  const shown = displayKeyChord(chord);
  const caps = shown.match(/[⌘⌃⌥⇧]|[^⌘⌃⌥⇧]+/g) ?? [shown];
  return <span className="sp-kbds">{caps.map((c, i) => <kbd key={i} className="sp-kbd">{c}</kbd>)}</span>;
}
