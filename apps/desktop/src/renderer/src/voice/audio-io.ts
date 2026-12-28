/**
 * Dictation's microphone, and voice mode's microphone and speaker, in Web Audio. Each frame is handed on as its RMS level and as 16 kHz mono
 * samples, the helper's rate.
 */

const SPEECH_RATE = 16_000;

export interface VoiceAudio {
  /** `onLost` is called if the microphone goes away while it is open: unplugged, or taken back. */
  start(onFrame: (level: number, samples: Int16Array) => void, onLost?: () => void): Promise<void>;
  stop(): void;
}

function downsample(input: Float32Array, fromRate: number, toRate = SPEECH_RATE): Int16Array {
  const ratio = fromRate / toRate;
  const out = new Int16Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    // The mean of the samples each output one stands for: a box filter, enough against aliasing for speech.
    const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j]!;
    const v = sum / Math.max(1, end - start);
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  }
  return out;
}

export function rms(input: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i]! * input[i]!;
  return Math.sqrt(sum / Math.max(1, input.length));
}

export class WebVoiceAudio implements VoiceAudio {
  protected ctx: AudioContext | null = null;
  private mic: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;

  constructor(private readonly microphone: string | null = null) {}

  async start(onFrame: (level: number, samples: Int16Array) => void, onLost?: () => void): Promise<void> {
    const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    // A chosen microphone that is unplugged falls back to the default input rather than leaving
    // dictation deaf.
    this.mic = await (this.microphone
      ? navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: this.microphone } } }).catch(() => navigator.mediaDevices.getUserMedia({ audio }))
      : navigator.mediaDevices.getUserMedia({ audio }));
    for (const track of this.mic.getAudioTracks()) track.onended = () => onLost?.();
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    const source = ctx.createMediaStreamSource(this.mic);
    // A ScriptProcessor rather than a worklet: a worklet's module has to be fetched, and the window's
    // page is a file the renderer's CSP and file:// both make awkward to fetch from. This one writes
    // nothing to its output, so the microphone is never played back.
    this.processor = ctx.createScriptProcessor(1024, 1, 1);
    this.processor.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      onFrame(rms(input), downsample(input, ctx.sampleRate));
    };
    source.connect(this.processor);
    this.processor.connect(ctx.destination);
    this.opened(ctx, source);
  }

  /** The microphone is open on `ctx`. */
  protected opened(_ctx: AudioContext, _source: AudioNode): void {}

  stop(): void {
    if (this.processor) this.processor.onaudioprocess = null;
    for (const track of this.mic?.getTracks() ?? []) track.stop();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.mic = null;
  }
}

export interface ConversationAudio extends VoiceAudio {
  /** Queue one run of Realm's voice after what is already queued; returns when it will start, on
   *  the audio clock. */
  play(samples: Int16Array, rate: number): number;
  /** The audio clock, in seconds. */
  clock(): number;
  /** Stop what is playing and everything scheduled after it. */
  hush(): void;
  /** Turn Realm's voice down while it is not yet clear the person is interrupting. */
  duck(on: boolean): void;
  /** Whether Realm's voice is playing, or has only just stopped (its echo is still in the room). */
  readonly talking: boolean;
  /** How loud each band of the speech range is on one side right now, 0–1, one per slot of `into`.
   *  False before start. */
  bands(side: "mine" | "realm", into: Float32Array): boolean;
}

/** How long after the last sample Realm still counts as talking: the room's reverberation. */
const TAIL_S = 0.15;
const FFT_SIZE = 1024;
/** The analyser's range, in dB: a voice at the microphone sits near the top without pinning it. */
const BANDS_MIN_DB = -95, BANDS_MAX_DB = -15;
/** Where a voice's energy is: from its fundamental to the top of its consonants. */
const SPEECH_LOW_HZ = 90, SPEECH_HIGH_HZ = 4_000;

/**
 * An analyser's bins folded into `into.length` bands across the speech range, spaced evenly in pitch
 * rather than in hertz, so the low bands are not one bin wide and the high ones a hundred. Each band
 * is the mean of its bins, 0–1.
 */
export function speechBands(bins: Uint8Array, hzPerBin: number, into: Float32Array): void {
  const n = into.length;
  const edge = (band: number) => Math.floor((SPEECH_LOW_HZ * (SPEECH_HIGH_HZ / SPEECH_LOW_HZ) ** (band / n)) / hzPerBin);
  for (let b = 0; b < n; b++) {
    const lo = edge(b), hi = Math.max(lo + 1, edge(b + 1));
    let sum = 0;
    for (let i = lo; i < hi && i < bins.length; i++) sum += bins[i]!;
    into[b] = sum / (hi - lo) / 255;
  }
}

function speechAnalyser(ctx: AudioContext): AnalyserNode {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = 0.6;
  analyser.minDecibels = BANDS_MIN_DB;
  analyser.maxDecibels = BANDS_MAX_DB;
  return analyser;
}

/**
 * Voice mode's audio. Realm's voice plays through the context the microphone is open on, so it is the
 * echo canceller's reference and mostly never reaches the turn-taking at all.
 */
export class WebConversationAudio extends WebVoiceAudio implements ConversationAudio {
  private gain: GainNode | null = null;
  private analysers: { mine: AnalyserNode; realm: AnalyserNode } | null = null;
  private readonly bins = new Uint8Array(FFT_SIZE / 2);
  private readonly playing = new Set<AudioBufferSourceNode>();
  private until = 0;

  protected override opened(ctx: AudioContext, source: AudioNode): void {
    this.gain = ctx.createGain();
    this.analysers = { mine: speechAnalyser(ctx), realm: speechAnalyser(ctx) };
    source.connect(this.analysers.mine);
    this.gain.connect(this.analysers.realm);
    this.analysers.realm.connect(ctx.destination);
  }

  play(samples: Int16Array, rate: number): number {
    const ctx = this.ctx;
    if (!ctx || !this.gain || samples.length === 0) return this.clock();
    const buffer = ctx.createBuffer(1, samples.length, rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this.gain);
    const at = Math.max(ctx.currentTime + 0.02, this.until);
    node.start(at);
    this.until = at + buffer.duration;
    this.playing.add(node);
    node.onended = () => this.playing.delete(node);
    return at;
  }

  clock(): number { return this.ctx?.currentTime ?? 0; }

  hush(): void {
    for (const node of this.playing) node.stop();
    this.playing.clear();
    this.until = 0;
    this.duck(false);
  }

  duck(on: boolean): void {
    if (this.ctx && this.gain) this.gain.gain.setTargetAtTime(on ? 0.2 : 1, this.ctx.currentTime, 0.03);
  }

  get talking(): boolean {
    return this.until > 0 && this.clock() < this.until + TAIL_S;
  }

  bands(side: "mine" | "realm", into: Float32Array): boolean {
    if (!this.analysers || !this.ctx) return false;
    this.analysers[side].getByteFrequencyData(this.bins);
    speechBands(this.bins, this.ctx.sampleRate / FFT_SIZE, into);
    return true;
  }

  override stop(): void {
    this.hush();
    super.stop();
  }
}
