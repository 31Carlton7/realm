/**
 * The keys Realm answers from any app (Settings ▸ Keys ▸ From anywhere): a double-tap of a modifier,
 * and chords on one modifier held alone. A native helper sees them (`native/RealmKeys.swift`), since
 * Electron's `globalShortcut` cannot see a bare modifier or Fn; main runs it only while one of these
 * is wanted (`main/realm-keys.ts`).
 */

/** Whether a double-tap of the chosen modifier opens the quick chat. On unless turned off: it was asked for. */
export const KEYS_DOUBLE_TAP_KEY = "keys.doubleTapCommand";
export const KEYS_DOUBLE_TAP_DEFAULT = true;

/**
 * Which key the double-tap is read on. Left Command unless changed, so Right Command stays free for
 * Siri, which macOS can put on a double-tap of it. `left`, `right` and `either` are Command's: they were
 * the only choices once, and homes have them stored under those names. A home that had saved the
 * double-tap on before there was a choice was moved to `either`, what it had (migrations.ts); every
 * other home has no value and reads the default.
 */
export const KEYS_DOUBLE_TAP_SIDE_KEY = "keys.doubleTapSide";
export const DOUBLE_TAP_MODIFIERS = ["left", "right", "either", "leftOption", "rightOption", "leftControl", "rightControl"] as const;
export type DoubleTapModifier = (typeof DOUBLE_TAP_MODIFIERS)[number];
export const DOUBLE_TAP_MODIFIER_DEFAULT: DoubleTapModifier = "left";
export const isDoubleTapModifier = (x: unknown): x is DoubleTapModifier => DOUBLE_TAP_MODIFIERS.includes(x as DoubleTapModifier);
export const DOUBLE_TAP_MODIFIER_LABEL: Record<DoubleTapModifier, string> = {
  left: "Left Command", right: "Right Command", either: "Either Command",
  leftOption: "Left Option", rightOption: "Right Option", leftControl: "Left Control", rightControl: "Right Control",
};

/**
 * The modifier held for assistant chords. Fn unless changed. The others exist because some
 * keyboards handle Fn inside the keyboard and never send it to the Mac, and some have no Right Option.
 */
export const KEYS_HOLD_KEY = "keys.assistantHold";
export const HOLD_KEYS = ["fn", "rightOption", "rightCommand", "rightControl"] as const;
export type HoldKey = (typeof HOLD_KEYS)[number];
export const HOLD_KEY_DEFAULT: HoldKey = "fn";
export const isHoldKey = (x: unknown): x is HoldKey => HOLD_KEYS.includes(x as HoldKey);
export const HOLD_KEY_LABEL: Record<HoldKey, string> = { fn: "Fn", rightOption: "Right Option", rightCommand: "Right Command", rightControl: "Right Control" };

/**
 * What the helper is doing.
 *  - `off`: nothing needs it, so it is not running.
 *  - `starting`: started, and it has not said which tap it got.
 *  - `active`: it sees the keys, and macOS would let it keep a chord from the app in front (Accessibility).
 *  - `listening`: it sees the keys, and macOS would not let it keep any back (Input Monitoring only).
 *  - `denied`: macOS lets Realm see no keys outside its own windows. No tap was made, and nothing asked.
 *  - `needsInputMonitoring`: Accessibility is granted and Input Monitoring is not, and no chord is
 *    registered. The one tap macOS would allow could hold every key, so none was made, and nothing asked.
 *  - `missing`: there is no helper to run (not a Mac, or not built), or it stopped unasked.
 */
export type GlobalKeysState = "off" | "starting" | "active" | "listening" | "denied" | "needsInputMonitoring" | "missing";

/** What Settings' "Try it" row is told while it is on screen. */
export type GlobalKeysEvent = { t: "doubleTap" } | { t: "hold"; down: boolean };

/**
 * Whether the assistant's chords are taken from the app in front. On unless turned off: they were
 * asked for. Off, no chord is registered and the helper keeps no key from any app. On, none is
 * registered either until the assistant's first-run sheet has been accepted once
 * (`MEETING_CONSENT_KEY`): a registered chord puts an active tap in the path of every key.
 */
export const KEYS_ASSISTANT_KEY = "keys.assistantChords";
export const KEYS_ASSISTANT_DEFAULT = true;

/**
 * Whether an assistant chord that opens the panel gives it the keyboard. On unless turned off: the
 * panel is hidden from screen sharing, and a key typed while it is open would otherwise land in the
 * app in front, where the call can see it. Off, Show, Listen and Answer leave typing with the app in
 * front, as they once did; Type takes it either way.
 */
export const KEYS_ASSISTANT_TAKES_TYPING_KEY = "keys.assistantTakesTyping";
export const KEYS_ASSISTANT_TAKES_TYPING_DEFAULT = true;

/**
 * The assistant's chords: the held key (`KEYS_HOLD_KEY`) and one of these. The keys stay off the
 * letters macOS gives the Globe key (A C D E F H M N Q) and off Space, which a dictation app holds.
 * Fn S, read the screen and answer, comes with the screen reading it needs.
 */
export const ASSISTANT_CHORDS = [
  { key: "R", action: "toggle", label: "Show or hide the assistant" },
  { key: "L", action: "listen", label: "Start or stop listening" },
  { key: "G", action: "answer", label: "Answer what was just asked" },
  { key: "T", action: "type", label: "Type a question" },
  { key: "J", action: "scrollDown", label: "Scroll down" },
  { key: "K", action: "scrollUp", label: "Scroll up" },
  { key: ",", action: "moveLeft", label: "Move the panel left" },
  { key: ".", action: "moveRight", label: "Move the panel right" },
] as const;
export type AssistantAction = (typeof ASSISTANT_CHORDS)[number]["action"];
/** What the panel's page is told to do; moving the panel is main's own. `chat` is the quick chat
 *  keys turning the panel to the chat, and `autoStart` a call starting (Settings ▸ General ▸
 *  Meetings); neither is a chord. */
export type AssistantPageAction = Exclude<AssistantAction, "moveLeft" | "moveRight"> | "chat" | "autoStart";
