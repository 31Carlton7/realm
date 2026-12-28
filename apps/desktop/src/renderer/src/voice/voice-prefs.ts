/** Dictation's and voice mode's settings, kept as one row under `VOICE_PREFS_KEY`. */
export type VoicePrefs = {
  /** Offer voice mode in the prompter. Off until the person turns it on. */
  conversation: boolean;
  /** The microphone to listen with, by device id. Null listens with the system's default input. */
  microphone: string | null;
  /** The system voice replies are read in, by identifier. Null reads with the best one installed. */
  voice: string | null;
  /** Speaking rate, as a multiple of the system's default. */
  rate: number;
  /** The pause after speech that sends the message. */
  endOfTurnMs: number;
  /** Listen without a press. Off, only push-to-talk starts a turn. */
  handsFree: boolean;
};

export { VOICE_PREFS_KEY } from "@realm/contracts";

export const RATE_RANGE = { min: 0.8, max: 1.5, step: 0.05 } as const;
export const END_OF_TURN_RANGE = { min: 400, max: 2000, step: 100 } as const;

export const DEFAULT_VOICE_PREFS: VoicePrefs = { conversation: false, microphone: null, voice: null, rate: 1, endOfTurnMs: 700, handsFree: true };

const clamp = (v: unknown, r: { min: number; max: number }, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : fallback;
const idOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** What is stored, made safe: anything missing, malformed or out of range falls back to the default. */
export function readVoicePrefs(stored: unknown): VoicePrefs {
  const v = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  return {
    conversation: v["conversation"] === true,
    microphone: idOrNull(v["microphone"]),
    voice: idOrNull(v["voice"]),
    rate: clamp(v["rate"], RATE_RANGE, DEFAULT_VOICE_PREFS.rate),
    endOfTurnMs: Math.round(clamp(v["endOfTurnMs"], END_OF_TURN_RANGE, DEFAULT_VOICE_PREFS.endOfTurnMs)),
    handsFree: typeof v["handsFree"] === "boolean" ? v["handsFree"] : DEFAULT_VOICE_PREFS.handsFree,
  };
}
