import type { DraftCommand } from "./draft-editing";

type Chord = { code: string; alt: boolean; shift: boolean };

/**
 * The rich prompter's three formatting keys, with no buttons behind them. ⌘ on the Mac, Ctrl
 * elsewhere. ⌘E is also "Use Selection for Find": the prompter takes it only while the caret is in
 * the rich box, and everywhere else find keeps it.
 */
export const FORMAT_KEYS: readonly { command: DraftCommand; label: string; chord: Chord; mac: string; other: string }[] = [
  { command: "inlineCode", label: "Inline code", chord: { code: "KeyE", alt: false, shift: false }, mac: "⌘E", other: "Ctrl+E" },
  { command: "codeBlock", label: "Code block", chord: { code: "KeyC", alt: true, shift: false }, mac: "⌥⌘C", other: "Ctrl+Alt+C" },
  { command: "quote", label: "Quote", chord: { code: "KeyB", alt: false, shift: true }, mac: "⇧⌘B", other: "Ctrl+Shift+B" },
];

export const isMac = (): boolean => (window.realm?.platform ?? (/Mac/.test(navigator.platform) ? "darwin" : "")) === "darwin";

/** The formatting command a key press asks for, if any. Read off `code`, because ⌥ turns C into ç. */
export function formatCommandFor(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMac()): DraftCommand | null {
  if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return null;
  return FORMAT_KEYS.find(({ chord }) => chord.code === e.code && chord.alt === e.altKey && chord.shift === e.shiftKey)?.command ?? null;
}
