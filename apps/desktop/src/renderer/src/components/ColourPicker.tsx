import { SPACE_COLORS } from "@realm/contracts";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Popover, usePopover } from "./Popover";

const HEX = /^#[0-9a-f]{6}$/i;
/** How long the keyboard may rest on a value before it is saved: an arrow held down is one change. */
const KEY_COMMIT_MS = 300;

/** Hue 0–360, saturation and value 0–1. HSV rather than HSL because the field is HSV's square: white
 *  at the top left, the pure hue at the top right, black along the foot. */
type Hsv = { h: number; s: number; v: number };

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, "0");
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * A colour's row on a settings page: the preset dots, then one more dot that opens a picker for any
 * colour (#1213). The picker is a saturation and brightness field and a hue track, each dragged, clicked
 * or stepped with the arrows (Shift for ten), a swatch of the colour as it stands, its hex, and the
 * presets again. A drag is saved when it is let go and a run of arrow keys once the keys rest, so a
 * drag is one save rather than a save per frame; Escape puts back the colour the picker opened on.
 */
export function ColourChoice({ value, onCommit, label = "Colour" }: { value: string; onCommit: (hex: string) => void; label?: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const custom = !SPACE_COLORS.some((c) => c === value);
  return (
    <div className="sf-swatches">
      <div className="sf-swatches" role="radiogroup" aria-label={label}>
        {SPACE_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={`${label} ${c}`} className={`sf-sw${value === c ? " on" : ""}`}
            style={{ background: c }} onClick={() => { if (c !== value) onCommit(c); }} />
        ))}
      </div>
      {/* A button rather than one more radio, since it opens a dialog rather than choosing. It wears the
          colour once that is one of no preset's, so the row always shows the choice in force; its name
          says the colour then. */}
      <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={custom ? `Custom ${label.toLowerCase()} ${value}` : `Custom ${label.toLowerCase()}…`} title="Pick any colour"
        className={`sf-sw sf-sw-custom${custom ? " on" : ""}`} style={custom ? { background: value } : undefined}
        onClick={() => setOpen((v) => !v)} />
      {open && <ColourPicker anchor={trigger} value={value} onCommit={onCommit} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ColourPicker({ anchor, value, onCommit, onClose }: {
  anchor: RefObject<HTMLButtonElement | null>; value: string; onCommit: (hex: string) => void; onClose: () => void;
}) {
  /* What the picker opened on, and what it last saved: Escape saves the first again, and only when
     the second differs from it. Closing any other way keeps what is shown. */
  const original = useRef(value);
  const saved = useRef(value);
  const escaped = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;
  const hex = hsvToHex(hsv);
  const [typed, setTyped] = useState<string | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  const save = (next: string) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (next === saved.current) return;
    saved.current = next;
    commitRef.current(next);
  };
  const saveSoon = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(hsvToHex(hsvRef.current)), KEY_COMMIT_MS);
  };

  const popover = usePopover({
    // Opens back under the row from its last dot, rather than off toward the window's edge.
    anchorRef: anchor, returnFocusRef: anchor, exit: true, align: "right",
    onClose: () => { finish(); onClose(); },
  });
  const leaving = useRef(false);
  leaving.current = popover.closing;
  /** The picker's last word, once, however it goes: the popover closing (a click away, Escape) or the
   *  dot pressed again, which unmounts it without a close. Escape puts back what it opened on; any
   *  other way out saves what it shows, a pending run of keys or a hex typed and not yet entered. */
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (escaped.current) { if (saved.current !== original.current) { saved.current = original.current; commitRef.current(original.current); } }
    else save(hsvToHex(hsvRef.current));
  };
  /* The popover's own Escape listener runs on the window in the capture phase and stops the key, so
     this one is added first (synchronously, where the hook defers its own) to see the key before it
     goes: the close that follows is a cancel, not a keep. */
  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || finished.current || leaving.current) return;
      // Only an Escape meant for this picker: from inside it, or from nowhere in particular. One that
      // closes another popover opened from the row is that popover's.
      const t = e.target as Node | null;
      const ours = !!t && (popover.ref.current?.contains(t) || t === document.body);
      if (!ours) return;
      escaped.current = true;
      // A run of keys still waiting would otherwise be saved during the exit's fade, then undone.
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // The saved colour can change under the picker (another window, a preset in the row): follow it
  // unless it is the echo of this picker's own save.
  useEffect(() => {
    // A colour saved by someone else is the one Escape returns to: it was not this picker's to undo.
    if (value !== saved.current && value !== hsvToHex(hsvRef.current)) { saved.current = value; original.current = value; setHsv(hexToHsv(value)); }
  }, [value]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only; finish reads refs
  useEffect(() => {
    // StrictMode rehearses a mount by running this cleanup once; the real unmount must still finish.
    finished.current = false;
    return () => finish();
  }, []);

  /* The field takes the keyboard once the surface is placed: it renders hidden until measured, and a
     hidden element cannot be focused. */
  const field = useRef<HTMLDivElement>(null);
  const placed = popover.pos !== null;
  useEffect(() => { if (placed) field.current?.focus(); }, [placed]);

  /** Pointer handlers for a track: the value under the pointer from the press, through the drag, saved
   *  on release. The pointer is captured, so a drag that leaves the track keeps steering it. */
  const drag = (at: (e: ReactPointerEvent<HTMLDivElement>, box: DOMRect) => Hsv) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.focus();
      setTyped(null);
      setHsv(at(e, e.currentTarget.getBoundingClientRect()));
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      setHsv(at(e, e.currentTarget.getBoundingClientRect()));
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const next = at(e, e.currentTarget.getBoundingClientRect());
      setHsv(next);
      save(hsvToHex(next));
    },
  });
  const fieldDrag = drag((e, b) => ({ ...hsvRef.current, s: clamp((e.clientX - b.left) / b.width, 0, 1), v: clamp(1 - (e.clientY - b.top) / b.height, 0, 1) }));
  const hueDrag = drag((e, b) => ({ ...hsvRef.current, h: clamp((e.clientX - b.left) / b.width, 0, 1) * 360 }));

  /** Arrow keys step a track by one (Shift: ten) of its hundred steps, or a degree of hue. */
  const keys = (step: (key: string, by: number) => Partial<Hsv> | null) => (e: KeyboardEvent<HTMLDivElement>) => {
    const change = step(e.key, e.shiftKey ? 10 : 1);
    if (!change) return;
    e.preventDefault();
    setTyped(null);
    setHsv((cur) => ({ ...cur, ...change }));
    saveSoon();
  };
  const fieldKeys = keys((key, by) => {
    const { s, v } = hsvRef.current;
    if (key === "ArrowLeft") return { s: clamp(s - by / 100, 0, 1) };
    if (key === "ArrowRight") return { s: clamp(s + by / 100, 0, 1) };
    if (key === "ArrowDown") return { v: clamp(v - by / 100, 0, 1) };
    if (key === "ArrowUp") return { v: clamp(v + by / 100, 0, 1) };
    return null;
  });
  const hueKeys = keys((key, by) => {
    const { h } = hsvRef.current;
    if (key === "ArrowLeft" || key === "ArrowDown") return { h: clamp(h - by, 0, 360) };
    if (key === "ArrowRight" || key === "ArrowUp") return { h: clamp(h + by, 0, 360) };
    if (key === "Home") return { h: 0 };
    if (key === "End") return { h: 360 };
    return null;
  });

  /** A hex typed in steers the picker as soon as it is whole, and is saved on Return or on leaving the
   *  field. Left half-typed, the field goes back to the last whole colour it showed, which is saved. */
  const typeHex = (raw: string) => {
    setTyped(raw);
    const h = raw.trim().toLowerCase();
    const full = h.startsWith("#") ? h : `#${h}`;
    if (HEX.test(full)) setHsv(hexToHsv(full));
  };
  const commitTyped = () => {
    // Escape hands focus back before the picker closes; that blur is part of the cancel.
    if (typed === null || escaped.current) return;
    setTyped(null);
    save(hsvToHex(hsvRef.current));
  };

  const pick = (c: string) => { setTyped(null); setHsv(hexToHsv(c)); save(c); };
  const pure = hsvToHex({ h: hsv.h, s: 1, v: 1 });

  return (
    <Popover state={popover} role="dialog" aria-label="Choose a colour" className="colour-picker">
      <div ref={field} className="cp-field" role="slider" tabIndex={0} aria-label="Saturation and brightness"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${pct(hsv.s)}, brightness ${pct(hsv.v)}`}
        style={{ backgroundColor: pure }} onKeyDown={fieldKeys} {...fieldDrag}>
        <span className="cp-thumb" style={{ left: pct(hsv.s), top: pct(1 - hsv.v), background: hex }} />
      </div>
      <div className="cp-hue" role="slider" tabIndex={0} aria-label="Hue"
        aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)} aria-valuetext={`Hue ${Math.round(hsv.h)}°`}
        onKeyDown={hueKeys} {...hueDrag}>
        <span className="cp-thumb" style={{ left: `${(hsv.h / 360) * 100}%`, background: pure }} />
      </div>
      <div className="cp-value">
        <span className="cp-swatch" aria-hidden="true" style={{ background: hex }} />
        <span className="sf-field sm cp-hex">
          <input aria-label="Hex colour" value={typed ?? hex} spellCheck={false} maxLength={7}
            onChange={(e) => typeHex(e.target.value)} onBlur={commitTyped}
            onKeyDown={(e) => { if (e.key === "Enter") commitTyped(); }} />
        </span>
      </div>
      <div className="cp-presets" role="group" aria-label="Presets">
        {SPACE_COLORS.map((c) => (
          <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={hex === c} className={`sf-sw${hex === c ? " on" : ""}`}
            style={{ background: c }} onClick={() => pick(c)} />
        ))}
      </div>
    </Popover>
  );
}
