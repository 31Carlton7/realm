"use client";
import { useState } from "react";
import Ready from "../ready";
export default function Settings() {
  const [s, setS] = useState({ name: "", dark: false, size: "m" });
  return (
    <main>
      <h1>Settings</h1>
      <label>Name <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
      <label><input type="checkbox" checked={s.dark} onChange={(e) => setS({ ...s, dark: e.target.checked })} /> Dark</label>
      <select value={s.size} onChange={(e) => setS({ ...s, size: e.target.value })}><option>s</option><option>m</option><option>l</option></select>
      <Ready name="settings" />
    </main>
  );
}
