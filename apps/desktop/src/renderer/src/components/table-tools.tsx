import { iconSvg } from "@realm/ui";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Menu } from "./Menu";
import { Sheet } from "./Sheet";

/** How long Copy holds its ✓ (the code block's copy holds it as long). */
const COPIED_MS = 1400;

/**
 * The toolbar a table shows under the pointer, in a row over the card so it never covers the head:
 * Expand, and Copy with its two formats. A transcript table and a document's are drawn by different
 * hands (markdown written as HTML, a ProseMirror node view), so the markup is one string both of them
 * insert, and `useTableTools` answers it by delegation.
 * Not editable, so a click in a document never puts the caret inside it.
 */
export const TABLE_TOOLS_HTML = `<div class="md-table-tools" contenteditable="false">`
  + `<button type="button" class="btn icon sm ghost" data-table-tool="expand" aria-label="Expand table" title="Expand">${iconSvg("expand", 14)}</button>`
  + `<button type="button" class="btn icon sm ghost" data-table-tool="copy" aria-label="Copy table" title="Copy" aria-haspopup="menu">`
  + `<span class="icon-swap">${iconSvg("copy", 14, "swap-off")}${iconSvg("check", 14, "swap-on")}</span></button>`
  + `</div>`;

/** A cell longer than this reads as prose and may wrap between its words; a shorter one stays on one
 *  line. session.css gives prose the same width in `ch`, so it never ends up narrower than a short cell. */
const PROSE_OVER = 24;
export const isProseCell = (text: string): boolean => text.trim().length > PROSE_OVER;

/** A word with a hyphen in it, which a line would otherwise break after. */
export const HYPHENATED = /[^\s]+[-\u2010][^\s]+/g;

/** Marks a table's prose cells, and holds each hyphenated word in them whole. A formula is KaTeX's
 *  to lay out. */
export function keepTableWords(table: HTMLTableElement): void {
  const doc = table.ownerDocument;
  for (const cell of Array.from(table.querySelectorAll("td"))) {
    if (!isProseCell(cellText(cell))) continue;
    cell.setAttribute("data-prose", "");
    const walker = doc.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    for (const text of texts) {
      if (text.parentElement?.closest(".katex")) continue;
      for (const match of Array.from(text.data.matchAll(HYPHENATED)).reverse()) {
        const word = text.splitText(match.index);
        word.splitText(match[0].length);
        const span = doc.createElement("span");
        span.className = "md-word";
        word.replaceWith(span);
        span.append(word);
      }
    }
  }
}

/** A cell as it reads: its text on one line, and a formula as the TeX it was written in rather than
 *  KaTeX's two renderings of it run together. */
function cellText(cell: HTMLTableCellElement): string {
  const copy = cell.cloneNode(true) as HTMLElement;
  for (const math of Array.from(copy.querySelectorAll(".katex"))) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex !== undefined && tex !== null) math.replaceWith(`$${tex}$`);
  }
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function rowsOf(table: HTMLTableElement): string[][] {
  return Array.from(table.rows, (row) => Array.from(row.cells, cellText));
}

function alignOf(cell: HTMLTableCellElement | undefined): string {
  const align = cell?.getAttribute("align") ?? cell?.style.textAlign ?? "";
  return align === "right" ? "---:" : align === "center" ? ":---:" : "---";
}

/** GitHub-flavoured markdown, with the head's alignment kept. */
export function tableMarkdown(table: HTMLTableElement): string {
  const rows = rowsOf(table);
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => (cells[i] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`;
  const head = table.rows[0]!;
  const rule = `| ${Array.from({ length: width }, (_, i) => alignOf(head.cells[i])).join(" | ")} |`;
  return [line(rows[0]!), rule, ...rows.slice(1).map(line)].join("\n");
}

/** RFC 4180: a field holding a comma, a quote or a line break is quoted, its quotes doubled. */
export function tableCsv(table: HTMLTableElement): string {
  const field = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return rowsOf(table).map((row) => row.map(field).join(",")).join("\n");
}

/**
 * Answers the toolbar of every table under `root`: Expand opens the table across a sheet, Copy opens a
 * menu of Markdown and CSV. The returned node is the menu and the sheet, for the caller to render.
 */
export function useTableTools(root: RefObject<HTMLElement | null>): ReactNode {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copying, setCopying] = useState<{ table: HTMLTableElement; button: HTMLElement; at: { x: number; y: number } } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-table-tool]") : null;
      const table = button?.closest(".md-table-frame")?.querySelector("table");
      if (!button || !table) return;
      e.preventDefault();
      e.stopPropagation();
      if (button.dataset.tableTool === "expand") { setExpanded(table.outerHTML); return; }
      const r = button.getBoundingClientRect();
      setCopying({ table, button, at: { x: r.left, y: r.bottom + 4 } });
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [root]);

  const copy = (text: string, button: HTMLElement) => {
    void navigator.clipboard.writeText(text);
    const swap = button.querySelector(".icon-swap");
    swap?.setAttribute("data-on", "");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => swap?.removeAttribute("data-on"), COPIED_MS);
  };

  return (
    <>
      {copying && (
        <Menu at={copying.at} label="Copy table" onClose={() => setCopying(null)} items={[
          { label: "Copy as Markdown", onSelect: () => copy(tableMarkdown(copying.table), copying.button) },
          { label: "Copy as CSV", onSelect: () => copy(tableCsv(copying.table), copying.button) },
        ]} />
      )}
      {expanded !== null && (
        <Sheet title="Table" width={1200} onClose={() => setExpanded(null)}>
          {/* A copy of the table as it was when Expand was pressed; its markup is the sanitised
              transcript's or the editor's own. */}
          <div className="md-table md-table-expanded" data-selectable>
            <div className="md-scroll" dangerouslySetInnerHTML={{ __html: expanded }} />
          </div>
        </Sheet>
      )}
    </>
  );
}
