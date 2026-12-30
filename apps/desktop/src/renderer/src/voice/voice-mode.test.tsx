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
import { STARTING, VoiceCard, VoiceView } from "./VoiceView";
import { anchorVoice } from "./voice-anchor";
import { cardState, shownCaptions } from "./voice-card";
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

  it("opens on a session, and keeps its settings as one row", async () => {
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

describe("the call card", () => {
  const card = (over: Partial<typeof STARTING>, props: Partial<Parameters<typeof VoiceCard>[0]> = {}) => {
    const fns = { onMute: vi.fn(), onStop: vi.fn(), onPress: vi.fn(), onRelease: vi.fn(), onEnd: vi.fn(), onKey: vi.fn() };
    const snap = { ...STARTING, phase: "listening" as const, ...over };
    const view = render(<VoiceCard name="Opus 5.6" title="Morning" mark={null} snap={snap} state={cardState(snap, { handsFree: true, waiting: null })}
      lines={[]} startedAt={Date.now()} audio={{ current: null }} handsFree floating={false} note={null} ready {...fns} {...props} />);
    return { ...view, ...fns };
  };

  it("mutes as a toggle that says it is pressed, with a struck mic while it is", () => {
    const live = card({});
    const mute = live.getByRole("button", { name: "Mute" });
    // THE MUTANT: mute is a plain button. A screen reader hears "Mute" whether the mic is open or not.
    expect(mute.getAttribute("aria-pressed")).toBe("false");
    const liveGlyph = mute.querySelector("svg")!.innerHTML;
    live.unmount();
    const muted = card({ muted: true });
    const pressed = muted.getByRole("button", { name: "Mute" });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    expect(pressed.querySelector("svg")!.innerHTML).not.toBe(liveGlyph);
    fireEvent.click(pressed);
    expect(muted.onMute).toHaveBeenCalledOnce();
  });

  it("hangs up on the red key alone", () => {
    const { getByRole, onEnd } = card({});
    const end = getByRole("button", { name: "Hang up" });
    expect(end.dataset.key).toBe("end");
    fireEvent.click(end);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("offers Stop while the agent works or speaks, and Talk only when it does not listen on its own", () => {
    const free = card({});
    expect(free.queryByRole("button", { name: "Talk" })).toBeNull();
    expect(free.queryByRole("button", { name: "Stop" })).toBeNull();
    free.unmount();
    const held = card({}, { handsFree: false });
    expect(held.getByRole("button", { name: "Talk" })).toBeTruthy();
    held.unmount();
    for (const phase of ["working", "speaking"] as const) {
      const busy = card({ phase });
      fireEvent.click(busy.getByRole("button", { name: "Stop" }));
      expect(busy.onStop).toHaveBeenCalledOnce();
      busy.unmount();
    }
  });

  it("says its state in a live region, and an error as an alert with its reason and one action", () => {
    const listening = card({});
    expect(listening.getByRole("status").textContent).toBe("Listening");
    listening.unmount();
    const snap = { ...STARTING, phase: "unavailable" as const, problem: "The microphone was disconnected." };
    const retry = vi.fn();
    const broken = card(snap, { state: cardState(snap, { handsFree: true, waiting: null }),
      note: { reason: "The microphone was disconnected.", action: <button type="button" onClick={retry}>Try again</button> } });
    expect(broken.getByRole("alert").textContent).toBe("Error");
    expect(document.querySelector(".voice-card-reason")?.textContent).toBe("The microphone was disconnected.");
    fireEvent.click(broken.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    // THE MUTANT: the controls stay live on a call that has stopped. Mute does nothing.
    expect(broken.getByRole("button", { name: "Mute" })).toBeDisabled();
    expect(broken.getByRole("button", { name: "Hang up" })).toBeEnabled();
  });

  it("draws the last lines in the speaker's tone, the newest live and the older ones aging", () => {
    const snap = { ...STARTING, phase: "speaking" as const, heard: "What changed?", said: "Two things." };
    const lines = shownCaptions([{ who: "you", text: "What changed?" }, { who: "voice", text: "Two things." }], snap);
    card(snap, { lines });
    const shown = [...document.querySelectorAll<HTMLElement>(".voice-card-line")].map((l) => [l.dataset.who, l.dataset.age, l.dataset.live ?? ""]);
    expect(shown).toEqual([["you", "1", ""], ["voice", "0", "true"]]);
    expect(document.querySelector(".voice-card-line[data-live] .voice-card-speaking")).toBeTruthy();
  });

  it("keeps the last word heard quiet until the recogniser settles it", () => {
    const snap = { ...STARTING, phase: "hearing" as const, partial: "what is two" };
    card(snap, { lines: shownCaptions([], snap) });
    expect(document.querySelector(".voice-card-settling")?.textContent).toBe("two");
  });
});

describe("the call in its pane", () => {
  it("stands in the session's pane when it is on screen, and in the window's corner when it is not", async () => {
    const { store } = await mount();
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    const floating = document.querySelector<HTMLElement>(".voice-card")!;
    expect(floating.parentElement).toBe(document.body);
    expect(floating.dataset.floating).toBe("true");
    const pane = document.createElement("div");
    document.body.append(pane);
    let off = () => {};
    act(() => { off = anchorVoice("a", pane); });
    // THE MUTANT: the card stays on the window when its session's pane comes back.
    expect(document.querySelector(".voice-card")!.parentElement).toBe(pane);
    act(() => off());
    expect(document.querySelector(".voice-card")!.parentElement).toBe(document.body);
    pane.remove();
  });

  it("is named for the teammate in a teammate's chat, and for the model otherwise", async () => {
    const { store } = await mount();
    store.setState({ teammates: { s1: [teammate("mina", "s1", { name: "Mina", homeSessionId: "a" })] } });
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    expect(document.querySelector(".voice-card-name")?.textContent).toBe("Mina");
    expect(document.querySelector(".voice-card")?.getAttribute("aria-label")).toBe("Voice with Mina");
    act(() => store.setState({ teammates: { s1: [] } }));
    expect(document.querySelector(".voice-card-name")?.textContent).not.toBe("Mina");
  });
});

describe("the keyboard in the card", () => {
  /** The card on a helper that is ready at once and an audio graph with nothing in it. */
  async function open(ready: unknown = { t: "ready", stt: "analyzer" }) {
    const commands: string[] = [];
    let emit: (e: unknown) => void = () => {};
    let stops = 0;
    (window as { realm?: unknown }).realm = { voice: {
      microphone: async () => "granted", start: async () => ready, audio: () => {}, stop: () => { stops += 1; },
      command: (c: { t: string }) => { commands.push(c.t); }, onEvent: (cb: (e: unknown) => void) => { emit = cb; return () => {}; },
    } };
    vi.spyOn(WebConversationAudio.prototype, "start").mockResolvedValue();
    const { api, store } = await mount();
    store.setState({ transcripts: { a: { lastSeq: 0, t: emptyTranscript() } } });
    store.getState().openVoice("a", false);
    render(<StoreContext.Provider value={store}><VoiceView /></StoreContext.Provider>);
    const card = () => document.querySelector<HTMLElement>(".voice-card")!;
    return { api, store, commands, card, stops: () => stops, emit: (e: unknown) => act(() => emit(e)) };
  }
  afterEach(() => { vi.restoreAllMocks(); delete (window as { realm?: unknown }).realm; });

  it("stops the agent on Escape and never ends the call", async () => {
    const { api, store, card } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    act(() => store.setState({ sessionStatus: { a: "running" } }));
    fireEvent.keyDown(card(), { key: "Escape" });
    await waitFor(() => expect(api.calls).toContain("interrupt:a"));
    act(() => store.setState({ sessionStatus: { a: "idle" } }));
    fireEvent.keyDown(card(), { key: "Escape" });
    // THE MUTANT: Escape with nothing to stop hangs up, as the full-window view's did.
    expect(store.getState().voice).not.toBeNull();
  });

  it("talks while Space is held in the card, and leaves Space to a button it was tabbed to", async () => {
    const { api, commands, emit, card } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    fireEvent.keyDown(card(), { key: " " });
    expect(commands.at(-1)).toBe("listen");
    fireEvent.keyUp(card(), { key: " " });
    expect(commands.at(-1)).toBe("end");
    emit({ t: "final", turn: 1, text: "What changed today?" });
    await waitFor(() => expect(api.sent).toEqual([{ id: "a", text: "What changed today?", attachments: [], spoken: true }]));
    fireEvent.keyDown(screen.getByRole("button", { name: "Mute" }), { key: " " });
    expect(commands.at(-1)).toBe("end");
  });

  it("leaves Space alone outside the card, so the prompter still types", async () => {
    const { commands, card } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    fireEvent.keyDown(window, { key: " " });
    // THE MUTANT: the window's Space talks, and every space typed in the prompter opens the mic.
    expect(commands).not.toContain("listen");
  });

  it("lets go of a held key when the window loses it", async () => {
    const { commands, card } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    fireEvent.keyDown(card(), { key: " " });
    fireEvent.blur(window);
    // THE MUTANT: the microphone stays open for a key that was let go in another app.
    expect(commands.at(-1)).toBe("end");
  });

  it("hangs up cleanly: the helper is let go and the card is gone", async () => {
    const { store, card, stops } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    fireEvent.click(screen.getByRole("button", { name: "Hang up" }));
    expect(store.getState().voice).toBeNull();
    expect(document.querySelector(".voice-card")).toBeNull();
    expect(stops()).toBe(1);
  });

  it("tries again after an error with a fresh call", async () => {
    const { card } = await open({ t: "unavailable", reason: "Speech recognition is busy." });
    await waitFor(() => expect(card().dataset.state).toBe("error"));
    expect(document.querySelector(".voice-card-reason")?.textContent).toBe("Speech recognition is busy.");
    (window as { realm?: { voice: { start: () => Promise<unknown> } } }).realm!.voice.start = async () => ({ t: "ready", stt: "analyzer" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
  });

  it("waits for a computer that holds a spoken message, and offers Start when it is stopped", async () => {
    const { store, card } = await open();
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    const s = store.getState().sessions["a"]!;
    act(() => store.setState({
      sessions: { ...store.getState().sessions, a: { ...s, host: "h1" } },
      hosts: [{ id: "h1", name: "Studio Mac" } as never],
      sessionHeld: { a: { hostId: "h1", stopped: true, sends: [{ id: "m1", text: "What changed?", createdAt: 1, spoken: true }] } },
    }));
    await waitFor(() => expect(card().dataset.state).toBe("waiting"));
    // THE MUTANT: any held message waits. A typed one is the prompter's to show, and the call listens on.
    act(() => store.setState({ sessionHeld: { a: { hostId: "h1", stopped: true, sends: [{ id: "m2", text: "typed", createdAt: 1 }] } } }));
    await waitFor(() => expect(card().dataset.state).toBe("listening"));
    act(() => store.setState({ sessionHeld: { a: { hostId: "h1", stopped: true, sends: [{ id: "m1", text: "What changed?", createdAt: 1, spoken: true }] } } }));
    await waitFor(() => expect(card().dataset.state).toBe("waiting"));
    expect(screen.getByRole("status").textContent).toBe("Waiting for Studio Mac");
    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy();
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
  });
});
