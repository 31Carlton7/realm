import { afterEach, describe, expect, it, vi } from "vitest";
import { speechBands, WebConversationAudio, WebVoiceAudio } from "./audio-io";

afterEach(() => { vi.unstubAllGlobals(); });

function fakeMicrophone() {
  const track = { onended: null as null | (() => void), stop: vi.fn() };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  const node = { connect: () => {}, onaudioprocess: null };
  vi.stubGlobal("AudioContext", class {
    sampleRate = 48_000;
    destination = {};
    createMediaStreamSource() { return node; }
    createScriptProcessor() { return node; }
    async close() {}
  });
  return track;
}

describe("WebVoiceAudio", () => {
  it("says when the microphone goes away while it is open", async () => {
    const track = fakeMicrophone();
    const lost = vi.fn();
    await new WebVoiceAudio().start(() => {}, lost);
    track.onended?.();
    expect(lost).toHaveBeenCalledOnce();
  });
});

/** An audio context whose clock the test moves, and the sentences scheduled on it. */
function fakeSpeakers() {
  fakeMicrophone();
  const clock = { now: 1 };
  const scheduled: { at: number; stopped: boolean }[] = [];
  const node = { connect: () => {}, onaudioprocess: null, gain: { setTargetAtTime: vi.fn() } };
  vi.stubGlobal("AudioContext", class {
    sampleRate = 48_000;
    destination = {};
    get currentTime() { return clock.now; }
    createMediaStreamSource() { return node; }
    createScriptProcessor() { return node; }
    createGain() { return node; }
    createAnalyser() { return node; }
    createBuffer(_channels: number, length: number, rate: number) { return { duration: length / rate, getChannelData: () => new Float32Array(length) }; }
    createBufferSource() {
      const sentence = { at: 0, stopped: false };
      return { connect: () => {}, start: (at: number) => { sentence.at = at; scheduled.push(sentence); }, stop: () => { sentence.stopped = true; } };
    }
    async close() {}
  });
  return { clock, scheduled };
}

describe("WebConversationAudio", () => {
  const second = new Int16Array(22_050);

  it("plays each run after the one before, and counts as talking until the echo has gone", async () => {
    const { clock, scheduled } = fakeSpeakers();
    const audio = new WebConversationAudio();
    await audio.start(() => {});
    expect(audio.talking).toBe(false);
    audio.play(second, 22_050);
    audio.play(second, 22_050);
    expect(scheduled.map((s) => s.at)).toEqual([1.02, 2.02]);
    clock.now = 3.1;
    expect(audio.talking).toBe(true);
    clock.now = 3.2;
    expect(audio.talking).toBe(false);
  });

  it("stops what is playing and what is queued when hushed, and starts the next at once", async () => {
    const { clock, scheduled } = fakeSpeakers();
    const audio = new WebConversationAudio();
    await audio.start(() => {});
    audio.play(second, 22_050);
    audio.play(second, 22_050);
    clock.now = 1.5;
    audio.hush();
    expect(scheduled.map((s) => s.stopped)).toEqual([true, true]);
    expect(audio.talking).toBe(false);
    expect(audio.play(second, 22_050)).toBe(1.52);
  });
});

describe("speechBands", () => {
  it("puts a low tone in the first band and a high one in the last", () => {
    const hzPerBin = 48_000 / 1024;
    const heard = (hz: number) => {
      const bins = new Uint8Array(512);
      bins[Math.round(hz / hzPerBin)] = 255;
      const bands = new Float32Array(5);
      speechBands(bins, hzPerBin, bands);
      return bands.indexOf(Math.max(...bands));
    };
    expect(heard(100)).toBe(0);
    expect(heard(3_000)).toBe(4);
  });
});
