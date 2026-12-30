import { OPENING } from "./timeline";

/**
 * The opening's sound, made in code like the cues (cues.ts): a soft rise under the grain, one accent
 * at the burst and a short tail. It runs on any `BaseAudioContext`, so the clip renders the same graph
 * offline that the layer plays.
 *
 * Quiet by design: at the cues' default volume its loudest moment, the accent, peaks well under the
 * chime's level.
 */

/** The whole sound's level at volume 1, before the cues' volume setting scales it. */
const LEVEL = 0.35;
/** How long the rise takes to reach its level, and the tail after the accent, in seconds. */
const RISE_S = (OPENING.hold - OPENING.rise) / 1000;
const TAIL_S = 2.4;
/** The accent: a soft bell in A, a fifth and an octave over a low thump. */
const BELL = [440, 659.25, 880, 1318.5];
const PAD = [110, 164.81];

export type SoundHandle = {
  /** The accent, at `at` seconds on the context's clock; the rise lets go into it. */
  burst(at: number): void;
  /** Stop early (a skip), fading over `fade` seconds. */
  stop(at: number, fade?: number): void;
  /** When the sound has fully ended, once the burst is known; the layer waits for it before it goes. */
  endsAt(): number | null;
};

/**
 * Start the rise at `start` seconds (the timeline's 0) on `ctx`, at `volume` 0..1. Nothing plays at
 * volume 0. The rise holds at its level until `burst` is called, so a slow start-up holds the sound
 * with the mark.
 */
export function playOpeningSound(ctx: BaseAudioContext, start: number, volume: number): SoundHandle {
  const master = ctx.createGain();
  master.gain.value = LEVEL * Math.max(0, Math.min(1, volume));
  master.connect(ctx.destination);
  const riseAt = start + OPENING.rise / 1000;

  // The rise: two low tones through a filter that opens as the grain lifts.
  const padGain = ctx.createGain();
  padGain.gain.setValueAtTime(0.0001, start);
  // Loud enough at its foot to be heard as the grain lifts, not only as it gathers.
  padGain.gain.setValueAtTime(0.004, riseAt);
  padGain.gain.exponentialRampToValueAtTime(0.28, riseAt + RISE_S);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 0.7;
  filter.frequency.setValueAtTime(220, riseAt);
  filter.frequency.exponentialRampToValueAtTime(1400, riseAt + RISE_S);
  filter.connect(padGain).connect(master);
  const pads = PAD.map((f, i) => {
    const o = ctx.createOscillator();
    o.type = i === 0 ? "sine" : "triangle";
    o.frequency.value = f;
    o.detune.value = i === 0 ? -4 : 5;
    o.connect(filter);
    o.start(start);
    return o;
  });

  // The grain itself: a whisper of noise, band-passed, that rises in pitch with the grain.
  const noise = ctx.createBufferSource();
  const len = Math.round(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  let seed = 7;
  for (let i = 0; i < len; i++) { seed = (seed * 16807) % 2147483647; ch[i] = seed / 1073741823.5 - 1; }
  noise.buffer = buf;
  noise.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 1.2;
  band.frequency.setValueAtTime(900, riseAt);
  band.frequency.exponentialRampToValueAtTime(3200, riseAt + RISE_S);
  const hiss = ctx.createGain();
  hiss.gain.setValueAtTime(0.0001, start);
  hiss.gain.setValueAtTime(0.0001, riseAt);
  hiss.gain.exponentialRampToValueAtTime(0.05, riseAt + RISE_S);
  noise.connect(band).connect(hiss).connect(master);
  noise.start(start);

  let ends: number | null = null;
  const stopAll = (at: number) => { for (const o of pads) o.stop(at); noise.stop(at); };

  return {
    burst(at: number) {
      if (ends !== null) return;
      // The rise lets go into the accent over a breath.
      padGain.gain.cancelScheduledValues(at);
      padGain.gain.setValueAtTime(0.28, at);
      padGain.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
      hiss.gain.cancelScheduledValues(at);
      hiss.gain.setValueAtTime(0.05, at);
      hiss.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      const bell = ctx.createGain();
      bell.gain.setValueAtTime(0.0001, at);
      bell.gain.exponentialRampToValueAtTime(0.5, at + 0.006);
      bell.gain.exponentialRampToValueAtTime(0.0001, at + TAIL_S);
      bell.connect(master);
      BELL.forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 1 / (i + 1.5);
        o.connect(g).connect(bell);
        o.start(at);
        o.stop(at + TAIL_S + 0.05);
      });
      const thump = ctx.createOscillator();
      thump.type = "sine";
      thump.frequency.setValueAtTime(90, at);
      thump.frequency.exponentialRampToValueAtTime(45, at + 0.18);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, at);
      tg.gain.exponentialRampToValueAtTime(0.6, at + 0.008);
      tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      thump.connect(tg).connect(master);
      thump.start(at);
      thump.stop(at + 0.3);
      ends = at + TAIL_S + 0.05;
      stopAll(ends);
    },
    stop(at: number, fade = 0.2) {
      master.gain.cancelScheduledValues(at);
      master.gain.setValueAtTime(master.gain.value, at);
      master.gain.linearRampToValueAtTime(0, at + fade);
      if (ends === null) stopAll(at + fade + 0.02);
      ends = Math.min(ends ?? Infinity, at + fade + 0.02);
    },
    endsAt: () => ends,
  };
}

/** The sound as the clip hears it: the accent on the timeline's burst, rendered offline. It lands just
 *  after the rise ends, as the layer's does: cancelled from its own end, the whole rise would go. */
export async function renderOpeningSound(volume: number, seconds = 8, sampleRate = 48000): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(seconds * sampleRate), sampleRate);
  playOpeningSound(ctx, 0, volume).burst(OPENING.hold / 1000 + 0.001);
  return ctx.startRendering();
}

/** A rendered buffer as a 16-bit WAV, for the clip's muxer. */
export function wavBytes(buffer: AudioBuffer): Uint8Array {
  const channels = buffer.numberOfChannels, frames = buffer.length, rate = buffer.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); out.setUint32(4, 36 + frames * channels * 2, true); text(8, "WAVE");
  text(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, channels, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * channels * 2, true); out.setUint16(32, channels * 2, true); out.setUint16(34, 16, true);
  text(36, "data"); out.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c]![i]!));
      out.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      at += 2;
    }
  }
  return new Uint8Array(out.buffer);
}
