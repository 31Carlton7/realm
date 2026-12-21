/**
 * Terminal colour in a notebook's output, as runs of text with a style: what a traceback or a
 * coloured log looks like, without the escape codes.
 *
 * A colour is a number for one of the sixteen the terminal pane authors for each theme (0–7, then the
 * bright 8–15), which the page maps through `terminalPalette()`, or a `#rrggbb` string for a
 * 256-colour or truecolour sequence, drawn as given. Every escape that is not SGR (a cursor move, an
 * erase, a window title) is dropped.
 */

export type AnsiColor = number | string;
export type AnsiSpan = { text: string; fg?: AnsiColor; bg?: AnsiColor; bold?: boolean };

type Style = Omit<AnsiSpan, "text">;

/* CSI (ESC [ params intermediates final) or OSC (ESC ] ... ended by BEL or ESC \). */
const ESCAPE = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;

const CUBE = [0, 95, 135, 175, 215, 255];
const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.min(Math.max(v, 0), 255).toString(16).padStart(2, "0")).join("")}`;

/** xterm's 256: the sixteen, a 6×6×6 cube, then 24 greys. */
function color256(n: number): AnsiColor | undefined {
  if (!Number.isInteger(n) || n < 0 || n > 255) return undefined;
  if (n < 16) return n;
  if (n >= 232) { const v = 8 + (n - 232) * 10; return hex(v, v, v); }
  const i = n - 16;
  return hex(CUBE[Math.floor(i / 36)]!, CUBE[Math.floor(i / 6) % 6]!, CUBE[i % 6]!);
}

function applySgr(style: Style, params: string): Style {
  const codes = params === "" ? [0] : params.split(";").map((p) => (p === "" ? 0 : Number(p)));
  const next: Style = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    if (code === 0) { delete next.fg; delete next.bg; delete next.bold; }
    else if (code === 1) next.bold = true;
    else if (code === 22) delete next.bold;
    else if (code >= 30 && code <= 37) next.fg = code - 30;
    else if (code === 39) delete next.fg;
    else if (code >= 40 && code <= 47) next.bg = code - 40;
    else if (code === 49) delete next.bg;
    else if (code >= 90 && code <= 97) next.fg = code - 90 + 8;
    else if (code >= 100 && code <= 107) next.bg = code - 100 + 8;
    else if (code === 38 || code === 48) {
      const layer = code === 38 ? "fg" : "bg";
      let color: AnsiColor | undefined;
      if (codes[i + 1] === 5) { color = color256(codes[i + 2]!); i += 2; }
      else if (codes[i + 1] === 2) {
        const rgb = codes.slice(i + 2, i + 5);
        if (rgb.length === 3 && rgb.every(Number.isInteger)) color = hex(rgb[0]!, rgb[1]!, rgb[2]!);
        i += 4;
      }
      if (color !== undefined) next[layer] = color;
    }
  }
  return next;
}

const sameStyle = (a: Style, b: Style) => a.fg === b.fg && a.bg === b.bg && a.bold === b.bold;

export function ansiToSpans(text: string): AnsiSpan[] {
  const spans: AnsiSpan[] = [];
  let style: Style = {};
  let at = 0;
  const push = (chunk: string) => {
    if (!chunk) return;
    const last = spans.at(-1);
    if (last && sameStyle(last, style)) last.text += chunk;
    else spans.push({ text: chunk, ...style });
  };
  for (const m of text.matchAll(ESCAPE)) {
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] === "m") style = applySgr(style, m[1]!);
  }
  push(text.slice(at));
  return spans;
}
