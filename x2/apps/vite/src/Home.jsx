import { useState } from "react";
import { useReady } from "./ready.js";

export default function Home() {
  const [n, setN] = useState(0);
  useReady("home");
  return (
    <main>
      <h1 id="mark">HOME-MARK-0</h1>
      <button id="inc" onClick={() => setN(n + 1)}>count {n}</button>
    </main>
  );
}
