/** The `realmvoice` helper's wire (apps/desktop/native/RealmVoice.swift), as the renderer sees it. */

export type HelperStart =
  | { t: "ready"; stt: "analyzer" | "none" }
  | { t: "unavailable"; reason: string };

export type HelperEvent =
  /** This Mac's speech model is being downloaded from Apple, before its first use. `progress` is
   *  0–1, missing until Apple reports one. */
  | { t: "fetching"; progress?: number }
  /** Everything heard so far. The first `settled` characters are final: the recogniser will not
   *  change them. The rest it may still revise. */
  | { t: "partial"; turn: number; text: string; settled?: number }
  | { t: "final"; turn: number; text: string }
  /** A run of a sentence's sound: base64 Int16 samples at `rate`. */
  | { t: "audio"; id: string; rate: number; pcm: string }
  /** The whole of that sentence has been sent. */
  | { t: "spoken"; id: string }
  /** `ended`: the helper itself has exited, so nothing more will come from it. */
  | { t: "error"; message: string; ended?: true };

export type HelperCommand =
  | { t: "listen"; turn: number }
  | { t: "end" }
  | { t: "cancel" }
  | { t: "warm"; voice?: string }
  | { t: "speak"; id: string; text: string; voice?: string; rate?: number }
  | { t: "hush" };

/** The helper, by way of main. A seam: the tests hand in a fake. */
export interface SpeechHelper {
  microphone(): Promise<string>;
  start(): Promise<HelperStart>;
  command(command: HelperCommand): void;
  audio(pcm: Uint8Array): void;
  stop(): void;
  onEvent(cb: (event: HelperEvent) => void): () => void;
}

/** The desktop bridge's helper, where this build has one. */
export function desktopSpeechHelper(): SpeechHelper | null {
  const voice = window.realm?.voice;
  if (!voice) return null;
  return {
    microphone: () => voice.microphone(),
    start: () => voice.start() as Promise<HelperStart>,
    command: (command) => voice.command(command),
    audio: (pcm) => voice.audio(pcm),
    stop: () => voice.stop(),
    onEvent: (cb) => voice.onEvent((e) => cb(e as HelperEvent)),
  };
}

export function decodePcm(b64: string): Int16Array {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1);
}
