/**
 * Live check for two things jsdom and the stylesheet tests both answer wrongly by construction
 * (run with: pnpm live caret-and-system-enter)
 *
 *   1. **What this Chromium can do to a caret.** The prompter's caret is the TEXTAREA's own
 *      (`.composer-input`, `caret-color: var(--rl-accent)`), and a VS Code-style cursor setting has
 *      to know whether `caret-shape` / `caret-animation` exist here before a single line of it is
 *      designed: if they ship, `line|block|underline` is three declarations; if they do not, every
 *      style and every blink needs a synthetic caret positioned off the mirror layer, which is a
 *      different feature at a different size. `CSS.supports` is the only honest answer and it can
 *      only be asked of a real engine.
 *
 *   2. **Whether a system line's entrance actually runs.** `styles.test.ts` asserts the declaration
 *      TEXT (`animation: rl-fade-in …`) and `transcript-enter.test.tsx` asserts the `data-enter`
 *      mark. Both pass today while the animation is reported as not showing — which is exactly the
 *      gap those two tests leave: neither can see whether the browser accepted the shorthand, what
 *      it resolved the tokens to, or whether an animation is running on the element at the moment it
 *      is inserted. This reads `getAnimations()` on the real node, both for a synthetic insertion
 *      (the CSS rule in isolation) and for the `.msg-working` line the app mounts on its own.
 *
 * Read-only: it measures, it does not fix. Touches only a scratch dir; kills only what it started.
 */
import fs from "node:fs";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};
const note = (name, detail) => console.log(`INFO ${name} ${JSON.stringify(detail)}`);

/** What the engine will accept on a caret, and what the prompter's textarea currently resolves to. */
const CARET = `(() => {
  const ta = document.querySelector('.composer-input');
  const cs = ta ? getComputedStyle(ta) : null;
  return {
    supports: {
      caretShapeBlock: CSS.supports('caret-shape', 'block'),
      caretShapeBar: CSS.supports('caret-shape', 'bar'),
      caretShapeUnderscore: CSS.supports('caret-shape', 'underscore'),
      caretAnimationManual: CSS.supports('caret-animation', 'manual'),
      caretColor: CSS.supports('caret-color', 'red'),
    },
    textarea: cs && { tag: ta.tagName, caretColor: cs.caretColor, caretShape: cs.caretShape ?? '(unsupported)' },
  };
})()`;

/**
 * The CSS rule in isolation: insert each system line into the real column and read what the engine
 * resolved. `animationName: 'none'` would mean the shorthand was dropped; a name with a 0s duration
 * would mean a token did not resolve. Removed again so the transcript is left as it was found.
 */
const SYNTHETIC = `(() => {
  const col = document.querySelector('.transcript-col');
  if (!col) return null;
  const out = [];
  for (const cls of ['msg-run muted', 'msg-handoff', 'msg-error', 'msg-working muted', 'tool-card']) {
    const el = document.createElement('div');
    el.className = cls;
    el.setAttribute('data-enter', '');
    el.textContent = 'probe';
    col.appendChild(el);
    const cs = getComputedStyle(el);
    out.push({
      cls,
      name: cs.animationName, duration: cs.animationDuration, fill: cs.animationFillMode,
      easing: cs.animationTimingFunction,
      opacity: cs.opacity,
      running: el.getAnimations().map((a) => ({ n: a.animationName, s: a.playState })),
    });
    el.remove();
  }
  return out;
})()`;

/** Record every element the app itself adds to the column, with its animations AT INSERTION. */
const WATCH = `(() => {
  const col = document.querySelector('.transcript-col');
  if (!col) return false;
  window.__added = [];
  new MutationObserver((muts) => {
    for (const m of muts) for (const node of m.addedNodes) {
      if (node.nodeType !== 1) continue;
      const n = node.matches('.tool-ledger') ? node.querySelector('.tool-card') : node;
      if (!n) continue;
      const cs = getComputedStyle(n);
      window.__added.push({
        cls: n.className, enter: n.hasAttribute('data-enter'),
        name: cs.animationName, duration: cs.animationDuration, fill: cs.animationFillMode,
        running: n.getAnimations().map((a) => ({ n: a.animationName, s: a.playState })),
      });
    }
  }).observe(col, { childList: true });
  return true;
})()`;

async function main(c) {
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(c, "Live");
  // The first-session composer leaves the tree when sent. Observe a normal session instead.
  await c.eval(`(async () => {
    const el = document.querySelector('.app');
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    for (let f = el[key]; f; f = f.return) {
      const store = f.memoizedProps?.value;
      if (typeof store?.getState !== 'function') continue;
      store.setState({ onboardingSessionId: null });
      await store.getState().setReduceMotion('off');
      return true;
    }
    throw new Error("no workspace store");
  })()`);
  await until(() => c.eval(`!!document.querySelector('.session-pane .composer') && !document.querySelector('[data-onboarding-ready]')`), 20000, "session composer");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 820, deviceScaleFactor: 1, mobile: false });
  await sleep(500);

  /* ── 1. What the engine will do to a caret ────────────────────────────────────────────────── */
  const caret = await c.eval(CARET);
  note("caret capabilities in this Chromium", caret.supports);
  note("the prompter's caret today", caret.textarea);
  check("the prompter's caret is the textarea's own, so only caret-color is styled today",
    caret.textarea?.tag === "TEXTAREA" && caret.supports.caretColor === true, caret.textarea);

  /* ── 2. The system-line entrance, as the engine resolved it ───────────────────────────────── */
  const synth = await c.eval(SYNTHETIC);
  if (!synth) { check("a transcript column exists to measure", false); }
  else {
    note("system lines, synthetically inserted", synth);
    for (const row of synth) {
      check(`${row.cls} resolves a real animation (not 'none', not 0s)`,
        row.name !== "none" && row.duration !== "0s", row);
      // The gap `styles.test.ts` cannot see: an animation that is declared, accepted, and NOT
      // running on the node is an animation nobody will ever watch.
      check(`${row.cls} is actually running at insertion`, row.running.length > 0, row.running);
    }
  }

  /* ── 3. The lines the app mounts by itself, during a real turn ─────────────────────────────── */
  check("mutation watcher installed on the column", (await c.eval(WATCH)) === true);
  await c.eval(`document.querySelector('.session-pane .composer-input').select()`);
  await c.send("Input.insertText", { text: "plan something" });
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await until(() => c.eval(`window.__added.some(n => n.cls.includes("tool-card"))`), 10000, "the scripted tool call");
  const added = await c.eval(`window.__added`);
  note("what the app added to the column, with animations at insertion", added);
  check("a new tool call fades on insertion", added.some(row => row.cls.includes("tool-card") && row.running.some(a => a.n === "rl-fade-in")));
  const working = added.filter((a) => String(a.cls).includes("msg-working"));
  check("the working line mounted at least once during the turn", working.length > 0, working.length);
  if (working.length > 0) {
    check("MUTANT-CATCHER: the working line is animating when it mounts, not appearing fully opaque",
      working.every((w) => w.running.length > 0), working);
  }
}

const script = path.join(process.env.LIVE_OUT, "fade-script.json");
fs.writeFileSync(script, JSON.stringify([{ on: "plan something", emit: [
  { kind: "tool", name: "Read", input: { file_path: "plan.md" }, result: "Draft", holdMs: 600 },
  { kind: "text", text: "Read the plan." },
] }]));
const app = await launchLiveApp({ name: "system-enter", env: { REALM_FAKE_SCRIPT: script } });
try { await main(app.page); } finally { await app.stop(); }
