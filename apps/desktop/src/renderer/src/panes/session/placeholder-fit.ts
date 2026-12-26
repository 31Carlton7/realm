import { useLayoutEffect, useState, type RefObject } from "react";

/** The first line that fits `room` pixels, in the order given; the last one (the empty line, by
 *  convention) when none does. A placeholder that is cut off mid-glyph reads as a bug, and a textarea's
 *  placeholder cannot ellipsize, so a narrow box shows a shorter line instead. */
export function fitPlaceholder(lines: readonly string[], room: number, widthOf: (line: string) => number): string {
  if (!(room > 0)) return lines[0] ?? "";
  return lines.find((line) => widthOf(line) <= room) ?? lines[lines.length - 1] ?? "";
}

/** `lines[0]` while it fits the textarea's text box, else the first shorter one that does. Measured
 *  with the placeholder's own computed font, and again whenever the box or the fonts change. Before
 *  the box has a size (first paint, a test DOM) it is the full line. */
export function usePlaceholderFit(box: RefObject<HTMLTextAreaElement | null>, lines: readonly string[]): string {
  const key = lines.join("\n");
  const [fitted, setFitted] = useState(lines[0] ?? "");
  useLayoutEffect(() => {
    const el = box.current;
    const options = key.split("\n");
    const full = options[0] ?? "";
    if (!el || typeof ResizeObserver === "undefined") { setFitted(full); return; }
    let canvas: CanvasRenderingContext2D | null | undefined;
    const measure = () => {
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (!(room > 0)) { setFitted(full); return; }
      canvas ??= document.createElement("canvas").getContext("2d");
      if (!canvas) { setFitted(full); return; }
      canvas.font = getComputedStyle(el, "::placeholder").font;
      setFitted(fitPlaceholder(options, room, (line) => canvas!.measureText(line).width));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [box, key]);
  return fitted;
}
