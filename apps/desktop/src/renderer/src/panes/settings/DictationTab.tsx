import { useEffect, useState } from "react";
import { useApp } from "../../state/store";
import { END_OF_TURN_RANGE, RATE_RANGE } from "../../voice/voice-prefs";
import { Slider } from "./SettingsShared";

/** Which microphone Realm hears, and voice mode: whether the prompter offers it, and how it sounds. */
export function DictationTab() {
  const prefs = useApp((s) => s.voicePrefs);
  const loadVoicePrefs = useApp((s) => s.loadVoicePrefs);
  const setVoicePrefs = useApp((s) => s.setVoicePrefs);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => loadVoicePrefs()); }, [run, loadVoicePrefs]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    const list = () => void media.enumerateDevices().then((all) => setMicrophones(all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications")));
    list();
    media.addEventListener?.("devicechange", list);
    return () => media.removeEventListener?.("devicechange", list);
  }, []);
  const [voices, setVoices] = useState<{ id: string; name: string; language: string }[]>([]);
  useEffect(() => { void window.realm?.voice?.voices().then(setVoices); }, []);
  const off = !prefs.conversation;
  return (
    <div className="form">
      <ul className="settings-list">
        <li className="settings-row" data-setting="dictation-microphone">
          <div className="settings-row-main"><span className="settings-row-name">Microphone</span></div>
          <select aria-label="Microphone" value={prefs.microphone ?? ""}
            onChange={(e) => run(() => setVoicePrefs({ microphone: e.target.value || null }))}>
            <option value="">System default</option>
            {microphones.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </li>
        <li className="settings-row" data-setting="voice-mode">
          <div className="settings-row-main">
            <span className="settings-row-name">Voice mode</span>
            <span className="settings-row-detail">Talk with an agent from the prompter and hear its replies</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Voice mode"
            checked={prefs.conversation} onChange={(e) => run(() => setVoicePrefs({ conversation: e.target.checked }))} />
        </li>
        <li className="settings-row" data-setting="voice-voice" title="Premium and Enhanced voices sound more natural than the ones a Mac comes with.">
          <div className="settings-row-main">
            <span className="settings-row-name">Voice</span>
            <span className="settings-row-detail">Get a Premium or Enhanced voice in System Settings ▸ Accessibility</span>
          </div>
          <select aria-label="Voice" value={prefs.voice ?? ""} disabled={off}
            onChange={(e) => run(() => setVoicePrefs({ voice: e.target.value || null }))}>
            <option value="">{voices[0] ? `Best installed (${voices[0].name})` : "Best installed"}</option>
            {voices.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.language})</option>)}
          </select>
        </li>
        <li className="settings-row" data-setting="voice-rate">
          <div className="settings-row-main"><span className="settings-row-name">Speaking speed</span></div>
          <div className="slider-row">
            <Slider aria-label="Speaking speed" min={RATE_RANGE.min} max={RATE_RANGE.max} step={RATE_RANGE.step} value={prefs.rate} disabled={off}
              onChange={(e) => run(() => setVoicePrefs({ rate: Number(e.target.value) }))} />
            <span className="slider-value">{prefs.rate.toFixed(2)}×</span>
          </div>
        </li>
        <li className="settings-row" data-setting="voice-pause" title="Longer suits thinking aloud. Shorter answers faster.">
          <div className="settings-row-main"><span className="settings-row-name">Send after a pause of</span></div>
          <div className="slider-row">
            <Slider aria-label="Send after a pause of" min={END_OF_TURN_RANGE.min} max={END_OF_TURN_RANGE.max} step={END_OF_TURN_RANGE.step} value={prefs.endOfTurnMs} disabled={off}
              onChange={(e) => run(() => setVoicePrefs({ endOfTurnMs: Number(e.target.value) }))} />
            <span className="slider-value">{(prefs.endOfTurnMs / 1000).toFixed(1)} s</span>
          </div>
        </li>
        <li className="settings-row" data-setting="voice-hands-free">
          <div className="settings-row-main">
            <span className="settings-row-name">Listen hands-free</span>
            <span className="settings-row-detail">When off, hold Space or Talk to speak</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Listen hands-free" disabled={off}
            checked={prefs.handsFree} onChange={(e) => run(() => setVoicePrefs({ handsFree: e.target.checked }))} />
        </li>
      </ul>
    </div>
  );
}
