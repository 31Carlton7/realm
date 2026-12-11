/**
 * CHANGELOG.md as the What's new sheet lists it: the running version's part, then every release before it.
 *
 * Read at BUILD time (electron.vite.config.ts bakes the result into main), so the sheet needs no
 * network and always describes the build it is in. Kept free of Node and Electron imports for that
 * reason: the build config imports it.
 *
 * The changelog is written by hand in two shapes, and both become a list:
 *  - a paragraph that opens on a bold sentence ("**Make team works when…**") is listed by that
 *    sentence alone — it is the summary, and the rest is a click away on the changelog;
 *  - a "- " list item is listed whole, since its bold lead is a name rather than a sentence.
 * A "### " heading starts a group. A paragraph with no bold lead is listed whole.
 *
 * A release can also name its tour video and its header picture, each on a line of its own that no
 * reader of the changelog sees: `<!-- tour: https://… -->` and `<!-- image: https://… -->`. Both are
 * optional; an entry without them reads as it always did. `<!-- duration: 0:35 -->` and
 * `<!-- layout: film -->` work the same way.
 */

/** A run of text, bold or code or neither. A link is kept as its words. */
export type NoteSpan = { text: string; strong?: true; code?: true };
export type NoteGroup = { title: string | null; items: NoteSpan[][] };
export type ReleaseNotes = {
  version: string;
  date: string | null;
  groups: NoteGroup[];
  /** Where the release's tour video plays, when it has one. */
  tour?: string;
  /** The release's own header picture, when it ships one. */
  image?: string;
  /** How long the tour runs, as the "Watch the tour" button prints it ("0:35"). */
  duration?: string;
  /** `film` opens the sheet on the release's tour; anything else is the list. */
  layout?: string;
};

const META = /^<!--\s*(tour|image|duration|layout):\s*(\S+)\s*-->$/;
const HEAD = /^##\s+v?(\S+?)(?:\s+[—–-]\s+(\d{4}-\d{2}-\d{2}))?\s*$/;

/** The notes for `version` ("2.1.1" or "v2.1.1"), or null when the changelog has no section for it. */
export function releaseNotes(markdown: string, version: string): ReleaseNotes | null {
  const want = version.replace(/^v/, "");
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => HEAD.exec(l)?.[1] === want);
  return start < 0 ? null : notesAt(lines, start);
}

/** Every release in the changelog, newest first, as the changelog orders them. */
export function allReleaseNotes(markdown: string): ReleaseNotes[] {
  const lines = markdown.split(/\r?\n/);
  return lines.flatMap((l, i) => (HEAD.test(l) ? [notesAt(lines, i)] : []));
}

/** The section whose `## ` heading is `lines[start]`. */
function notesAt(lines: string[], start: number): ReleaseNotes {
  const [, version, date = null] = HEAD.exec(lines[start]!)!;
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const body = lines.slice(start + 1, end < 0 ? undefined : end);

  const groups: NoteGroup[] = [];
  let group: NoteGroup = { title: null, items: [] };
  let block: string[] = [];
  const flush = () => {
    if (block.length > 0) group.items.push(...itemsOf(block));
    block = [];
  };
  const meta: { tour?: string; image?: string; duration?: string; layout?: string } = {};
  for (const line of body) {
    const m = META.exec(line.trim());
    if (m) { meta[m[1] as "tour" | "image" | "duration" | "layout"] = m[2]!; continue; }
    const h = /^###\s+(.+?)\s*$/.exec(line);
    if (h) {
      flush();
      if (group.items.length > 0) groups.push(group);
      group = { title: h[1]!, items: [] };
    } else if (line.trim() === "") flush();
    else block.push(line);
  }
  flush();
  if (group.items.length > 0) groups.push(group);
  return { version: version!, date, groups, ...meta };
}

/** One block of lines — a paragraph, or a run of list items — as the items it lists. */
function itemsOf(block: string[]): NoteSpan[][] {
  if (/^\s*[-*]\s/.test(block[0]!)) {
    const items: string[] = [];
    for (const line of block) {
      if (/^\s*[-*]\s/.test(line)) items.push(line.replace(/^\s*[-*]\s+/, ""));
      else items[items.length - 1] += ` ${line.trim()}`;
    }
    return items.map(spans);
  }
  const text = block.map((l) => l.trim()).join(" ");
  const lead = /^\*\*(.+?)\*\*/.exec(text);
  return [lead ? spans(lead[1]!) : spans(text)];
}

/** `**bold**`, `` `code` `` and backslash escapes; a `[#768](https://…)` link reads as its words. Everything
 *  else is text. */
export function spans(text: string): NoteSpan[] {
  const out: NoteSpan[] = [];
  let run = "";
  let strong = false;
  const push = (code?: string) => {
    if (run) out.push(strong ? { text: run, strong: true } : { text: run });
    run = "";
    if (code !== undefined) out.push(strong ? { text: code, code: true, strong: true } : { text: code, code: true });
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) { run += text[++i]; continue; }
    if (ch === "*" && text[i + 1] === "*") { push(); strong = !strong; i++; continue; }
    const link = ch === "[" ? /^\[([^\]]+)\]\([^)\s]+\)/.exec(text.slice(i)) : null;
    if (link) { run += link[1]; i += link[0].length - 1; continue; }
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i) { push(text.slice(i + 1, close)); i = close; continue; }
    }
    run += ch;
  }
  push();
  return out;
}
