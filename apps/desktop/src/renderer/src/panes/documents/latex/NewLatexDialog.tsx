import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { LatexTemplate } from "@realm/contracts";
import { Sheet } from "../../../components/Sheet";
import { Spinner } from "../../../components/Spinner";
import { useApp } from "../../../state/store";
import { newLatexDocument } from "./engine";

/** The six starting points, as mockup 5b draws them: a name, what it holds, the name a new one gets,
 *  and the bars of its little page (`t` title, `c` centred line, `h` heading, `eq` an equation, `box`
 *  a table or figure; a style is the mockup's own for that bar). */
const TEMPLATES: { id: LatexTemplate; name: string; says: string; stem: string; wide?: boolean; bars: [string, CSSProperties?][] }[] = [
  { id: "blank", name: "Blank", says: "Title and sections", stem: "untitled",
    bars: [["t"], ["c"], ["", { marginTop: 8 }], [""], [""], ["", { width: "70%" }]] },
  { id: "homework", name: "Homework", says: "Numbered problems", stem: "problem-set-1",
    bars: [["t", { width: "50%" }], ["h"], [""], [""], ["eq"], ["", { width: "60%" }], ["h"], [""], ["eq"], ["", { width: "80%" }]] },
  { id: "paper", name: "Paper", says: "Abstract and references", stem: "paper",
    bars: [["t"], ["c", { width: "30%" }], ["h", { marginTop: 6 }], [""], [""], ["box"], [""], ["", { width: "50%" }], ["h"], ["", { width: "70%" }]] },
  { id: "lab", name: "Lab report", says: "Methods, data, results", stem: "lab-report",
    bars: [["t", { width: "45%" }], ["h"], [""], ["", { width: "80%" }], ["h"], ["box", { height: 30 }], [""], ["", { width: "60%" }]] },
  { id: "letter", name: "Letter", says: "One page", stem: "letter",
    bars: [["", { width: "30%", alignSelf: "flex-end" }], ["", { width: "30%", alignSelf: "flex-end" }], ["", { width: "40%", marginTop: 8 }], ["", { marginTop: 6 }], [""], [""], ["", { width: "50%" }], ["", { width: "25%", marginTop: 8 }]] },
  { id: "slides", name: "Slides", says: "A talk, one idea a slide", stem: "slides", wide: true,
    bars: [["t", { width: "70%", marginTop: 22 }], ["c", { width: "40%" }]] },
];

/** The `i`th name after `stem`, as the server counts them (new-document.ts nthName). */
function nth(stem: string, i: number): string {
  if (i === 0) return stem;
  const m = /^(.*?)(\d+)$/.exec(stem);
  return m ? `${m[1]}${Number(m[2]) + i}` : `${stem}-${i + 1}`;
}

function freeName(stem: string, taken: ReadonlySet<string>): string {
  for (let i = 0; ; i++) if (!taken.has(nth(stem, i).toLowerCase())) return nth(stem, i);
}

/**
 * New LaTeX document (mockup 5b): a template, a name, and Create, which makes a folder of that name
 * with main.tex in the workspace's folder and opens it. The name starts as the template's, counted past
 * the folders already there, and follows the template until it is typed in. The server takes the next
 * free name if one is made meanwhile, so nothing is ever written over.
 */
export function NewLatexDialog({ spaceId, documentsId, onClose }: { spaceId: string; documentsId: string; onClose: () => void }) {
  const spaceName = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? "this space");
  const listDocumentEntries = useApp((s) => s.listDocumentEntries);
  const [template, setTemplate] = useState<LatexTemplate>("blank");
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void listDocumentEntries(documentsId, "").then(
      (entries) => { if (live) setTaken(new Set(entries.map((e) => e.name.toLowerCase()))); },
      () => {},
    );
    return () => { live = false; };
  }, [listDocumentEntries, documentsId]);
  // The sheet puts the keyboard on its first control as it opens; the name is what is typed first.
  useEffect(() => {
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const picked = TEMPLATES.find((t) => t.id === template)!;
  const name = typed ?? freeName(picked.stem, taken);
  const create = () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setFailure(null);
    newLatexDocument({ documentsId, template, name: name.trim() }).then(onClose, (e: unknown) => {
      setFailure(`The document wasn't made: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    });
  };

  /* The templates are one radio group: arrows move the choice through the grid, three to a row. */
  const onGridKey = (e: ReactKeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const at = TEMPLATES.findIndex((t) => t.id === template);
    const next = TEMPLATES[Math.max(0, Math.min(TEMPLATES.length - 1, at + step))]!;
    setTemplate(next.id);
    grid.current?.querySelector<HTMLElement>(`[data-template="${next.id}"]`)?.focus();
  };

  return (
    <Sheet title="New LaTeX document" onClose={onClose} width={580} panelClass="latex-new">
      <form className="latex-new-form" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); create(); }}>
        <h2>New LaTeX document</h2>
        <p className="latex-new-lede">Pick a starting point. You can change everything after.</p>
        <div className="latex-new-grid" ref={grid} role="radiogroup" aria-label="Template" onKeyDown={onGridKey}>
          {TEMPLATES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={t.id === template} tabIndex={t.id === template ? 0 : -1}
              className="latex-new-tpl" data-template={t.id} onClick={() => setTemplate(t.id)} onDoubleClick={create}>
              <span className="latex-new-tbox" aria-hidden="true">
                <span className="latex-new-thumb" data-wide={t.wide || undefined}>
                  {t.bars.map(([kind, style], i) => <i key={i} data-bar={kind || undefined} style={style} />)}
                </span>
              </span>
              <span className="latex-new-nm">{t.name}</span>
              <span className="latex-new-ds">{t.says}</span>
            </button>
          ))}
        </div>
        <label className="latex-new-flabel" htmlFor="latex-new-name">Name</label>
        <input id="latex-new-name" ref={field} className="latex-new-field" value={name} spellCheck={false} autoComplete="off"
          onChange={(e) => setTyped(e.target.value)} />
        <div className="latex-new-foot">
          {failure
            ? <span className="latex-new-note" role="alert" data-tone="danger">{failure}</span>
            : <span className="latex-new-note">Makes a folder with main.tex in {spaceName}.</span>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !name.trim()} aria-busy={busy || undefined}>
            {busy ? <><Spinner size={16} /> Creating…</> : "Create"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
