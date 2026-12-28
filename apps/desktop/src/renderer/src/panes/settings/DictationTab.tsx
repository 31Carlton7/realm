import { useEffect, useState } from "react";
import { useApp } from "../../state/store";

/** Which microphone Realm hears, and whether the prompter offers voice mode. */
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
      </ul>
    </div>
  );
}
