import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { platformCapabilities, sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, profile, session, space, teammate } from "../state/store.test-fakes";
import { emptyTranscript, reduceTranscript } from "../panes/session/transcript-model";
import { SessionPane } from "../panes/session/SessionPane";
import { DictationTab } from "../panes/settings/DictationTab";
import { WebConversationAudio } from "./audio-io";
import { HOLD_MS, VoiceButton } from "./VoiceButton";
import { STARTING, VoiceControls, VoiceView, captionOf } from "./VoiceView";
import { DEFAULT_VOICE_PREFS, VOICE_PREFS_KEY, readVoicePrefs } from "./voice-prefs";

afterEach(() => { vi.useRealTimers(); cleanup(); });

async function mount(settings: Record<string, unknown> = {}) {
  const api = fakeApi({
    profiles: [profile("p1", "Me")],
    spaces: [space("s1", "p1", "Realm")],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "a", title: "A" })] },
    sessions: [session("a", "s1")],
    settings,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  return { api, store };
}

describe("voice mode in the store", () => {
  it("sends what was heard as a spoken message, with no draft or chips riding along", async () => {
    const { api, store } = await mount();
    store.getState().setDraft("a", "half-typed thought");
    await store.getState().sendSpoken("a", "What changed today?");
    // THE MUTANT: voice mode goes through `sendMessage`. The draft is sent instead, or with it.
    expect(api.sent).toEqual([{ id: "a", text: "What changed today?", attachments: [], spoken: true }]);
    expect(store.getState().drafts["a"]).toBe("half-typed thought");
  });

  it("opens over the window and takes the media viewer's place, and keeps its settings as one row", async () => {
    const { api, store } = await mount();
    expect(store.getState().voicePrefs.conversation).toBe(false);
    store.getState().openVoice("a", true);
    expect(store.getState().voice).toEqual({ sessionId: "a", held: true });
    await store.getState().setVoicePrefs({ endOfTurnMs: 1200 });
    expect(api.data.settings[VOICE_PREFS_KEY]).toEqual({ ...DEFAULT_VOICE_PREFS, endOfTurnMs: 1200 });
    store.getState().closeVoice();
    expect(store.getState().voice).toBeNull();
  });
});

describe("readVoicePrefs", () => {
  it("falls back to the default for anything missing or out of range", () => {
    // THE MUTANT: any truthy value turns voice mode on for someone who never asked for it.
    expect(readVoicePrefs({ conversation: "yes" }).conversation).toBe(false);
    expect(readVoicePrefs(null)).toEqual(DEFAULT_VOICE_PREFS);
    // THE MUTANT: no clamp. A stored 0 ms pause sends after every syllable.
    expect(readVoicePrefs({ endOfTurnMs: 0, rate: 9, voice: "", handsFree: "yes" })).toEqual({ ...DEFAULT_VOICE_PREFS, endOfTurnMs: 400, rate: 1.5 });
  });

  it("keeps a chosen microphone, and listens with the default for anything else", () => {
    expect(readVoicePrefs({ microphone: "built-in-id" }).microphone).toBe("built-in-id");
    expect(readVoicePrefs({ microphone: "" }).microphone).toBeNull();
    expect(readVoicePrefs({ microphone: 3 }).microphone).toBeNull();
  });
});

describe("the spoken mark", () => {
  it("rides from the event to the transcript's message, and only on a spoken one", () => {
    const spoken = reduceTranscript(emptyTranscript(), sessionEvent("user_message", { text: "hi", attachments: [], spoken: true }));
    expect(spoken.blocks[0]).toMatchObject({ kind: "user", text: "hi", spoken: true });
    const typed = reduceTranscript(emptyTranscript(), sessionEvent("user_message", { text: "hi", attachments: [] }));
    expect(typed.blocks[0]).not.toHaveProperty("spoken");
  });
});

describe("VoiceButton", () => {
  it("opens hands-free on a click, and already talking on a press held past the threshold", () => {
    vi.useFakeTimers();
    const onVoice = vi.fn();
    const { getByRole } = render(<VoiceButton name="Mina" onVoice={onVoice} />);
    const mic = getByRole("button", { name: "Voice mode" });
    expect(mic.title).toBe("Talk with Mina (hold to talk)");
    fireEvent.pointerDown(mic, { button: 0 });
    fireEvent.click(mic);
    expect(onVoice.mock.calls).toEqual([[false]]);
    fireEvent.pointerDown(mic, { button: 0 });
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    // THE MUTANT: the release's click opens it a second time, hands-free, over the held turn.
    fireEvent.click(mic);
    expect(onVoice.mock.calls).toEqual([[false], [true]]);
  });
});

describe("the caption under the bars", () => {
  const at = { ...STARTING, heard: "What is two plus two?", said: "It is four." };
  it("is the words heard, then the question while the agent works, then the sentence being spoken", () => {
    expect(captionOf({ ...at, phase: "hearing", partial: "what is two" })).toEqual({ text: "what is two", tone: "live" });
    expect(captionOf({ ...at, phase: "working", said: null })).toEqual({ text: "What is two plus two?", tone: "quiet" });
    expect(captionOf({ ...at, phase: "speaking" })).toEqual({ text: "It is four.", tone: "live" });
  });
  it("sits under the bars, so nothing above them changes when it appears", async () => {
    const { store } = await mount();
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    // THE MUTANT: the caption or the line moved above the bars, where its height would push them down.
    const stage = [...document.querySelector(".voice-stage")!.children].map((el) => el.className);
    expect(stage.slice(0, 3)).toEqual(["voice-bars", "voice-caption", "voice-state"]);
  });
  it("is empty while Realm only listens", () => {
    // THE MUTANT: the last reply stays up. A stale sentence reads as the prompt for the next turn.
    expect(captionOf({ ...at, phase: "listening" }).text).toBe("");
  });
});

describe("the controls at the foot", () => {
  const controls = (over: Partial<typeof STARTING>) => {
    const fns = { onMute: vi.fn(), onStop: vi.fn(), onPress: vi.fn(), onRelease: vi.fn(), onEnd: vi.fn() };
    const view = render(<VoiceControls snap={{ ...STARTING, phase: "listening", ...over }} ready {...fns} />);
    return { ...view, ...fns };
  };

  it("say Mute while the microphone is live, and Unmute on a filled disc with a struck mic while it is not", () => {
    const live = controls({});
    const mute = live.getByRole("button", { name: "Mute" });
    // THE MUTANT: the glyph is the action (a struck mic) rather than the state. Both discs read "off".
    expect(mute.dataset.on).toBeUndefined();
    const liveGlyph = mute.querySelector("svg")!.innerHTML;
    live.unmount();
    const muted = controls({ muted: true });
    const unmute = muted.getByRole("button", { name: "Unmute" });
    expect(unmute.dataset.on).toBe("true");
    expect(unmute.querySelector("svg")!.innerHTML).not.toBe(liveGlyph);
    fireEvent.click(unmute);
    expect(muted.onMute).toHaveBeenCalledOnce();
  });

  it("offer Talk while Realm listens, and Stop while it works or speaks", () => {
    const listening = controls({});
    expect(listening.getByRole("button", { name: "Talk" })).toBeTruthy();
    expect(listening.queryByRole("button", { name: "Stop" })).toBeNull();
    listening.unmount();
    for (const phase of ["working", "speaking"] as const) {
      const busy = controls({ phase });
      fireEvent.click(busy.getByRole("button", { name: "Stop" }));
      expect(busy.onStop).toHaveBeenCalledOnce();
      expect(busy.queryByRole("button", { name: "Talk" })).toBeNull();
      busy.unmount();
    }
  });

  it("end on a key of its own, named for what it does", () => {
    const { getByRole, onEnd } = controls({});
    const end = getByRole("button", { name: "End voice mode" });
    expect(end.dataset.key).toBe("end");
    expect(end.textContent).toBe("End");
    fireEvent.click(end);
    expect(onEnd).toHaveBeenCalledOnce();
  });
});

describe("the head", () => {
  it("is the teammate, by its blob and name, in a teammate's chat; the session's crumb otherwise", async () => {
    const { store } = await mount();
    store.setState({ teammates: { s1: [teammate("mina", "s1", { name: "Mina", homeSessionId: "a" })] } });
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    const head = document.querySelector(".voice-head")!;
    expect(head.querySelector(".voice-name")?.textContent).toBe("Mina");
    expect(head.querySelector(".voice-space-name")).toBeNull();
    expect(document.querySelector(".voice-view")?.getAttribute("aria-label")).toBe("Voice with Mina");
    act(() => store.setState({ teammates: { s1: [] } }));
    expect(head.querySelector(".voice-space-name")?.textContent).toBe("Realm");
    expect(head.querySelector(".voice-name")?.textContent).toBe("Fake agent session");
  });
});

describe("the keyboard over the window", () => {
  /** The view on a helper that is ready at once and an audio graph with nothing in it. */
  async function open() {
    const commands: string[] = [];
    let emit: (e: unknown) => void = () => {};
    (window as { realm?: unknown }).realm = { voice: {
      microphone: async () => "granted", start: async () => ({ t: "ready", stt: "analyzer" }), audio: () => {}, stop: () => {},
      command: (c: { t: string }) => { commands.push(c.t); }, onEvent: (cb: (e: unknown) => void) => { emit = cb; return () => {}; },
    } };
    vi.spyOn(WebConversationAudio.prototype, "start").mockResolvedValue();
    const { api, store } = await mount();
    store.setState({ transcripts: { a: { lastSeq: 0, t: emptyTranscript() } } });
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    await waitFor(() => expect(document.querySelector(".voice-view")?.getAttribute("data-phase")).toBe("listening"));
    return { api, store, commands, emit: (e: unknown) => act(() => emit(e)) };
  }
  afterEach(() => { vi.restoreAllMocks(); delete (window as { realm?: unknown }).realm; });

  it("stops the agent on Escape and stays open, then closes on the next one", async () => {
    const { api, store } = await open();
    act(() => store.setState({ sessionStatus: { a: "running" } }));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(api.calls).toContain("interrupt:a"));
    act(() => store.setState({ sessionStatus: { a: "idle" } }));
    // THE MUTANT: the keyup answers too, and the press that stopped the agent also ends voice mode.
    fireEvent.keyUp(window, { key: "Escape" });
    expect(store.getState().voice).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.getState().voice).toBeNull();
  });

  it("talks while Space is held, sends the words, and leaves Space to a button it was tabbed to", async () => {
    const { api, commands, emit } = await open();
    fireEvent.keyDown(document.querySelector(".voice-view")!, { key: " " });
    expect(commands.at(-1)).toBe("listen");
    fireEvent.keyUp(document.querySelector(".voice-view")!, { key: " " });
    expect(commands.at(-1)).toBe("end");
    emit({ t: "final", turn: 1, text: "What changed today?" });
    await waitFor(() => expect(api.sent).toEqual([{ id: "a", text: "What changed today?", attachments: [], spoken: true }]));
    fireEvent.keyDown(screen.getByRole("button", { name: "Mute" }), { key: " " });
    expect(commands.at(-1)).toBe("end");
  });

  it("lets go of a held key when the window loses it", async () => {
    const { commands } = await open();
    fireEvent.keyDown(window, { key: " " });
    fireEvent.blur(window);
    // THE MUTANT: the microphone stays open for a key that was let go in another app.
    expect(commands.at(-1)).toBe("end");
  });

  it("ends when something opens over the window", async () => {
    const { store } = await open();
    act(() => store.setState({ paletteOpen: true }));
    expect(store.getState().voice).toBeNull();
  });
});

describe("where voice mode is offered", () => {
  afterEach(() => { delete (window as { realm?: unknown }).realm; });

  async function pane(conversation: unknown) {
    (window as { realm?: unknown }).realm = { capabilities: platformCapabilities("darwin", "26.0"), voice: {} };
    const { api, store } = await mount({ [VOICE_PREFS_KEY]: { conversation } });
    store.setState({ transcripts: { a: { lastSeq: 0, t: emptyTranscript() } } });
    render(<StoreContext.Provider value={store}><SessionPane item={item("i1", "s1", { kind: "session", refId: "a", title: "A" })} visible /></StoreContext.Provider>);
    await screen.findByRole("textbox", { name: /message/i });
    return { api, store };
  }

  it("draws no button until it is turned on in Settings, and dictation stays where it was", async () => {
    await pane(undefined);
    // THE MUTANT: on by default, beside a mic people already use for dictation.
    expect(screen.queryByRole("button", { name: "Voice mode" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });

  it("opens on this session once it is on, as read at boot", async () => {
    const { store } = await pane(true);
    fireEvent.click(screen.getByRole("button", { name: "Voice mode" }));
    expect(store.getState().voice).toEqual({ sessionId: "a", held: false });
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });

  it("is turned on from the Dictation page", async () => {
    const { api, store } = await mount();
    render(<StoreContext.Provider value={store}><DictationTab /></StoreContext.Provider>);
    const toggle = screen.getByRole("switch", { name: "Voice mode" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(api.data.settings[VOICE_PREFS_KEY]).toMatchObject({ conversation: true }));
  });

  it("sets the voice, speed, pause and hands-free once it is on, and not before", async () => {
    (window as { realm?: unknown }).realm = { capabilities: platformCapabilities("darwin", "26.0"), voice: { voices: async () => [{ id: "zoe", name: "Zoe", language: "en-US" }, { id: "sam", name: "Samantha", language: "en-US" }] } };
    try {
      const { api, store } = await mount();
      render(<StoreContext.Provider value={store}><DictationTab /></StoreContext.Provider>);
      const voice = await screen.findByRole("combobox", { name: "Voice" });
      const own = [voice, screen.getByRole("slider", { name: "Speaking speed" }), screen.getByRole("slider", { name: "Send after a pause of" }), screen.getByRole("switch", { name: "Listen hands-free" })];
      for (const control of own) expect(control).toBeDisabled();
      fireEvent.click(screen.getByRole("switch", { name: "Voice mode" }));
      await waitFor(() => { for (const control of own) expect(control).toBeEnabled(); });
      await screen.findByRole("option", { name: "Best installed (Zoe)" });
      fireEvent.change(voice, { target: { value: "sam" } });
      fireEvent.change(own[1]!, { target: { value: "1.2" } });
      fireEvent.change(own[2]!, { target: { value: "1200" } });
      fireEvent.click(own[3]!);
      await waitFor(() => expect(api.data.settings[VOICE_PREFS_KEY]).toEqual({ conversation: true, microphone: null, voice: "sam", rate: 1.2, endOfTurnMs: 1200, handsFree: false }));
    } finally { delete (window as { realm?: unknown }).realm; }
  });
});
