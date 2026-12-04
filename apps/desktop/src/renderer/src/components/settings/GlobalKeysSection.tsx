import {
  ASSISTANT_CHORDS, DOUBLE_TAP_MODIFIERS, DOUBLE_TAP_MODIFIER_DEFAULT, DOUBLE_TAP_MODIFIER_LABEL, HOLD_KEYS, HOLD_KEY_DEFAULT, HOLD_KEY_LABEL, KEYS_ASSISTANT_DEFAULT,
  KEYS_ASSISTANT_KEY, KEYS_ASSISTANT_TAKES_TYPING_DEFAULT, KEYS_ASSISTANT_TAKES_TYPING_KEY, KEYS_DOUBLE_TAP_DEFAULT, KEYS_DOUBLE_TAP_KEY, KEYS_DOUBLE_TAP_SIDE_KEY, KEYS_HOLD_KEY, MEETING_CONSENT_KEY, isDoubleTapModifier,
  isHoldKey, meetingConsentAccepted, type DoubleTapModifier, type GlobalKeysState, type HoldKey,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useState, type ReactNode } from "react";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";

/** How long a key chip stays lit after a double-tap is seen. A double-tap has no "held" to show. */
const DOUBLE_TAP_LIT_MS = 1200;

/** The key the double-tap is read on, as the row's tooltip and Try it name it. */
const DOUBLE_TAP_WORDS: Record<DoubleTapModifier, string> = { ...DOUBLE_TAP_MODIFIER_LABEL, either: "either Command key" };

const DOUBLE_TAP_GLYPHS: Record<DoubleTapModifier, string> = {
  left: "⌘⌘", right: "⌘⌘", either: "⌘⌘", leftOption: "⌥⌥", rightOption: "⌥⌥", leftControl: "⌃⌃", rightControl: "⌃⌃",
};

/**
 * Settings ▸ Keys ▸ From anywhere: the keys Realm answers while another app is in front.
 *
 * Main owns the helper that sees them and this page only reports it. While the page is up it watches,
 * so "Try it" can show a double-tap and the held key arriving: a keyboard that handles Fn itself
 * sends the Mac nothing, and pressing it here is the only way to find out.
 *
 * The line about Accessibility or Input Monitoring appears only when macOS is holding something
 * back, and its button opens that pane. Realm never raises either prompt itself.
 *
 * Two cards, as the design has them: From anywhere (the quick chat) and Meeting assistant. `before` is
 * drawn first in the first card and `afterDoubleTap` under the double-tap rows, so the quick chat's own
 * rows stay together ahead of the assistant's.
 */
export function GlobalKeysRows({ before, afterDoubleTap }: { before?: ReactNode; afterDoubleTap?: ReactNode }) {
  const run = useApp((s) => s.run);
  const openTccPane = useApp((s) => s.openTccPane);
  const [doubleTap, setDoubleTap] = useState(KEYS_DOUBLE_TAP_DEFAULT);
  const [side, setSide] = useState<DoubleTapModifier>(DOUBLE_TAP_MODIFIER_DEFAULT);
  const [hold, setHold] = useState<HoldKey>(HOLD_KEY_DEFAULT);
  const [chords, setChords] = useState(KEYS_ASSISTANT_DEFAULT);
  const [takesTyping, setTakesTyping] = useState(KEYS_ASSISTANT_TAKES_TYPING_DEFAULT);
  /** Null until read. Main registers the chords only once the assistant's first-run sheet was accepted. */
  const [consented, setConsented] = useState<boolean | null>(null);
  const [state, setState] = useState<GlobalKeysState | null>(null);
  const [doubleTapSeen, setDoubleTapSeen] = useState(false);
  const [doubleTapLit, setDoubleTapLit] = useState(false);
  const [holdSeen, setHoldSeen] = useState(false);
  const [holdDown, setHoldDown] = useState(false);

  useEffect(() => {
    let alive = true;
    try {
      const client = rpc();
      void client.call("settings.get", { key: KEYS_DOUBLE_TAP_KEY }).then((s) => { if (alive && typeof s.value === "boolean") setDoubleTap(s.value); }).catch(() => {});
      void client.call("settings.get", { key: KEYS_DOUBLE_TAP_SIDE_KEY }).then((s) => { if (alive && isDoubleTapModifier(s.value)) setSide(s.value); }).catch(() => {});
      void client.call("settings.get", { key: KEYS_HOLD_KEY }).then((s) => { if (alive && isHoldKey(s.value)) setHold(s.value); }).catch(() => {});
      void client.call("settings.get", { key: KEYS_ASSISTANT_KEY }).then((s) => { if (alive && typeof s.value === "boolean") setChords(s.value); }).catch(() => {});
      void client.call("settings.get", { key: KEYS_ASSISTANT_TAKES_TYPING_KEY }).then((s) => { if (alive && typeof s.value === "boolean") setTakesTyping(s.value); }).catch(() => {});
      void client.call("settings.get", { key: MEETING_CONSENT_KEY }).then((s) => { if (alive) setConsented(meetingConsentAccepted(s.value)); }).catch(() => {});
    } catch {
      // No socket in this host: the rows show the defaults, as the shortcuts list shows its loading state.
    }
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const keys = window.realm?.keys;
    if (!keys) return;
    let alive = true;
    let unlight: ReturnType<typeof setTimeout> | undefined;
    const offState = keys.onState(setState);
    const offEvent = keys.onEvent((event) => {
      if (event.t === "hold") { setHoldDown(event.down); setHoldSeen(true); return; }
      setDoubleTapSeen(true);
      setDoubleTapLit(true);
      clearTimeout(unlight);
      unlight = setTimeout(() => setDoubleTapLit(false), DOUBLE_TAP_LIT_MS);
    });
    keys.watch(true);
    void keys.state().then((s) => { if (alive) setState(s); });
    // Back from System Settings: main looks again at what macOS grants.
    const recheck = () => keys.watch(true);
    window.addEventListener("focus", recheck);
    return () => {
      alive = false;
      clearTimeout(unlight);
      window.removeEventListener("focus", recheck);
      keys.watch(false);
      offState();
      offEvent();
    };
  }, []);

  const changeDoubleTap = (on: boolean) => run(async () => {
    setDoubleTap(on);
    await Promise.all([rpc().call("settings.set", { key: KEYS_DOUBLE_TAP_KEY, value: on }), window.realm?.keys?.setDoubleTap(on)]);
  });
  const changeSide = (next: DoubleTapModifier) => run(async () => {
    setSide(next);
    setDoubleTapSeen(false);
    await Promise.all([rpc().call("settings.set", { key: KEYS_DOUBLE_TAP_SIDE_KEY, value: next }), window.realm?.keys?.setDoubleTapSide(next)]);
  });
  const changeHold = (key: HoldKey) => run(async () => {
    setHold(key);
    setHoldSeen(false);
    setHoldDown(false);
    await Promise.all([rpc().call("settings.set", { key: KEYS_HOLD_KEY, value: key }), window.realm?.keys?.setHold(key)]);
  });

  const changeChords = (on: boolean) => run(async () => {
    setChords(on);
    await Promise.all([rpc().call("settings.set", { key: KEYS_ASSISTANT_KEY, value: on }), window.realm?.keys?.setAssistant(on)]);
  });

  const changeTakesTyping = (on: boolean) => run(async () => {
    setTakesTyping(on);
    await Promise.all([rpc().call("settings.set", { key: KEYS_ASSISTANT_TAKES_TYPING_KEY, value: on }), window.realm?.keys?.setAssistantTyping(on)]);
  });

  const holdName = HOLD_KEY_LABEL[hold];
  const blind = state === "denied" || state === "needsInputMonitoring" || state === "missing";
  return (
    <>
      <div className="sp-sec"><span className="t">From anywhere</span></div>
      <div className="sp-card group">
        {before}
        <div className="sp-row sp-set" data-setting="double-tap-command"
          title={`Tap ${DOUBLE_TAP_WORDS[side]} twice, quickly, in any app. A tap that turns into a shortcut, a click or a scroll does not count.`}>
          <div className="txt"><div className="lbl">Double-tap opens the quick chat</div></div>
          <input type="checkbox" role="switch" className="switch" aria-label="Double-tap opens the quick chat"
            checked={doubleTap} onChange={(e) => changeDoubleTap(e.target.checked)} />
        </div>
        <div className="sp-row sp-set" data-setting="double-tap-side">
          <div className="txt">
            <div className="lbl">Key to double-tap</div>
            {(side === "right" || side === "either") && (
              <div className="cap">Siri can be set to a double-tap of Right Command too. If both answer it, pick Left Command.</div>
            )}
          </div>
          <label className="sp-btn secondary drop">
            {DOUBLE_TAP_MODIFIER_LABEL[side]}<Icon name="chevronDown" size={14} className="sp-glyph" />
            <select aria-label="Key to double-tap" value={side} onChange={(e) => changeSide(e.target.value as DoubleTapModifier)}>
              {DOUBLE_TAP_MODIFIERS.map((key) => <option key={key} value={key}>{DOUBLE_TAP_MODIFIER_LABEL[key]}</option>)}
            </select>
          </label>
        </div>
        {afterDoubleTap}
      </div>

      <div className="sp-sec"><span className="t">Meeting assistant</span></div>
      <div className="sp-card group">
        <div className="sp-row sp-set" data-setting="assistant-chords"
          title="While this is on, each of these keys pressed with the held key goes to the meeting assistant and not to the app in front.">
          <div className="txt">
            <div className="lbl">Assistant shortcuts</div>
            {chords && consented === false && (
              <div className="cap">They start working after your first Start in the meeting assistant.</div>
            )}
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Assistant shortcuts"
            checked={chords} onChange={(e) => changeChords(e.target.checked)} />
        </div>
        <div className="sp-row sp-set" data-setting="assistant-hold-key"
          title="The assistant's shortcuts are this key held with one other key. Some keyboards handle Fn themselves and never send it to the Mac, so pick another if Try it does not see yours.">
          <div className="txt"><div className="lbl">Hold for assistant shortcuts</div></div>
          <fieldset className="sp-seg" aria-label="Hold for assistant shortcuts">
            {HOLD_KEYS.map((key) => (
              <label key={key} data-on={hold === key || undefined}>
                <input type="radio" name="settings-assistant-hold-key" value={key} checked={hold === key} onChange={() => changeHold(key)} />
                {HOLD_KEY_LABEL[key]}
              </label>
            ))}
          </fieldset>
        </div>
        {chords && (
          <div className="sp-row sp-set" data-setting="assistant-takes-typing"
            title="On, what you type while the assistant is open goes to it and never to the app in front. Off, Show, Listen and Answer leave typing with that app until you press Type.">
            <div className="txt"><div className="lbl">Typing goes to the open assistant</div></div>
            <input type="checkbox" role="switch" className="switch" aria-label="Typing goes to the open assistant"
              checked={takesTyping} onChange={(e) => changeTakesTyping(e.target.checked)} />
          </div>
        )}
        {chords && ASSISTANT_CHORDS.map(({ key, label }) => (
          <div key={key} className="sp-row sp-set" data-setting={`assistant-chord:${key}`}>
            <div className="txt"><div className="lbl">{label}</div></div>
            <span className="sp-kbds"><kbd className="sp-kbd">{holdName}</kbd><kbd className="sp-kbd">{key}</kbd></span>
          </div>
        ))}
        {(state === "denied" || state === "listening") && (
          <div className="sp-row sp-set" data-setting="keys-access">
            <div className="txt">
              <div className="lbl">Realm needs Accessibility</div>
              <div className="cap">
                {state === "denied"
                  ? "Without it Realm cannot see a key pressed in another app, so neither of these works."
                  : "Without it an assistant shortcut also types its key into the app in front. The double-tap works as it is."}
              </div>
            </div>
            <button type="button" className="sp-btn secondary" onClick={() => run(() => openTccPane("accessibility"))}>Open System Settings</button>
          </div>
        )}
        {state === "needsInputMonitoring" && (
          <div className="sp-row sp-set" data-setting="keys-access">
            <div className="txt">
              <div className="lbl">Realm needs Input Monitoring</div>
              <div className="cap">Without it Realm cannot see a key tapped in another app, so the double-tap does nothing.</div>
            </div>
            <button type="button" className="sp-btn secondary" onClick={() => run(() => openTccPane("inputMonitoring"))}>Open System Settings</button>
          </div>
        )}
        <div className="sp-row sp-set" data-setting="keys-try">
          <div className="txt">
            <div className="lbl">Try it</div>
            <div className="cap">
              {blind ? "Realm is not seeing keys right now." : `Double-tap ${DOUBLE_TAP_WORDS[side]}, or hold ${holdName}, and it shows here.`}
            </div>
          </div>
          {!blind && (
            <div className="keys-try" aria-live="polite">
              <span className="keys-try-key" data-lit={doubleTapLit || undefined}>
                <kbd>{DOUBLE_TAP_GLYPHS[side]}</kbd>{doubleTapSeen ? "Seen" : "Not seen yet"}
              </span>
              <span className="keys-try-key" data-lit={holdDown || undefined}>
                <kbd>{holdName}</kbd>{holdDown ? "Held" : holdSeen ? "Seen" : "Not seen yet"}
              </span>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
