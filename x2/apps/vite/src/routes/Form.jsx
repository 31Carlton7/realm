import { useState } from "react";
import { useReady } from "../ready.js";
export default function Form() {
  const [f, setF] = useState({ email: "", message: "" });
  const [sent, setSent] = useState(false);
  useReady("form");
  return (
    <main>
      <h1>Contact</h1>
      <form onSubmit={(e) => { e.preventDefault(); setSent(true); }}>
        <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <textarea value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
        <button>Send</button>
      </form>
      {sent && <p>Sent</p>}
    </main>
  );
}
