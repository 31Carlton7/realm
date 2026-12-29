"use client";
import { useState } from "react";
export default function Counter() {
  const [n, setN] = useState(0);
  return <button id="inc" onClick={() => setN(n + 1)}>count {n}</button>;
}
