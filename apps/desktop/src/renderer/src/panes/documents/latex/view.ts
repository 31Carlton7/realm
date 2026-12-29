import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Which side of a `.tex` file is shown: its source, the two side by side, or its PDF. Side by side
 * needs a wide pane, so a narrow one offers only Source and PDF, and each width keeps its own choice:
 * a pane dragged narrow and back comes back to Both. Kept in localStorage for every `.tex` in the
 * window, as "Keep editing as plain text" (plain-text.ts) and the PDF's page map are.
 */
export type LatexView = "source" | "both" | "pdf";

/** The narrowest pane that shows Both: the mockups' wide pane is 1092 and the narrow one 624. */
export const LATEX_BOTH_MIN = 760;

const KEY = "realm.latex.view";
const DEFAULTS = { wide: "both", narrow: "pdf" } as const;
type Choice = { wide: LatexView; narrow: Exclude<LatexView, "both"> };
const listeners = new Set<() => void>();
let cached: { raw: string | null; choice: Choice } | null = null;

function read(): Choice {
  let raw: string | null = null;
  try { raw = globalThis.localStorage?.getItem(KEY) ?? null; } catch { /* storage gone: the defaults */ }
  if (cached && cached.raw === raw) return cached.choice;
  let stored: Partial<Record<keyof Choice, unknown>> = {};
  try { stored = JSON.parse(raw ?? "null") as typeof stored | null ?? {}; } catch { /* a value from elsewhere: the defaults */ }
  const choice: Choice = {
    wide: stored.wide === "source" || stored.wide === "both" || stored.wide === "pdf" ? stored.wide : DEFAULTS.wide,
    narrow: stored.narrow === "source" || stored.narrow === "pdf" ? stored.narrow : DEFAULTS.narrow,
  };
  cached = { raw, choice };
  return choice;
}

function choose(wide: boolean, view: LatexView): void {
  const next = { ...read() };
  if (wide) next.wide = view;
  else if (view !== "both") next.narrow = view;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or gone */ }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Whether `el` is wide enough for Both, followed as it resizes. */
function useWide(el: HTMLElement | null): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= LATEX_BOTH_MIN);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return wide;
}

/** The view in force for a pane whose body is `el`, the choices its width offers, and how to pick. */
export function useLatexView(el: HTMLElement | null): { view: LatexView; views: readonly LatexView[]; choose: (v: LatexView) => void } {
  const wide = useWide(el);
  const choice = useSyncExternalStore(subscribe, read);
  return {
    view: wide ? choice.wide : choice.narrow,
    views: wide ? ["source", "both", "pdf"] : ["source", "pdf"],
    choose: (v) => choose(wide, v),
  };
}
