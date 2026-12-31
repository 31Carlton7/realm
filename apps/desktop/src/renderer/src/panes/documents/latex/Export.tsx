import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LatexExportPaperParams, LatexLeftOut } from "@realm/contracts";
import { Menu, type MenuItem } from "../../../components/Menu";
import { useApp } from "../../../state/store";
import type { ToastInput } from "../../../state/toasts";
import { exportLatexPaper, findLatexMain } from "./engine";

/** What the PDF row offers before it is pressed. `make`: the paper's PDF, made again first when the
 *  text changed. `last`: the paper does not compile now, and the last PDF that did is there. `off`:
 *  nothing to save, and why. */
export type PdfOffer = { kind: "make" } | { kind: "last" } | { kind: "off"; why: string };

/** What making the PDF for an export came to: the PDF of the text as it is, or the last one that
 *  worked (null when there is none) and why the new one could not be made. */
export type MadePdf = { fresh: true; pdf: string } | { fresh: false; pdf: string | null; error: string };

const LEFT_WORDS: Record<LatexLeftOut["why"], string> = { missing: "not found", outside: "outside the paper's folder", private: "private" };
const LEFT_SHOWN = 3;

/** "gone.png (not found), .env (private) and 2 more": what the ZIP lacks, for the toast. */
export function leftOutWords(left: LatexLeftOut[]): string {
  const named = left.slice(0, LEFT_SHOWN).map((l) => `${l.name} (${LEFT_WORDS[l.why]})`);
  const more = left.length - named.length;
  return more > 0 ? `${named.join(", ")} and ${more} more` : named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0] ?? "";
}

const canSave = () => typeof window.realm?.files?.saveCopy === "function";

type Say = (t: ToastInput) => void;

/** Hands a file to the save dialog. A cancelled dialog does nothing; a failure is said. */
async function saveOut(path: string, say: Say): Promise<string | null> {
  try {
    return await window.realm!.files!.saveCopy(path);
  } catch (e) {
    say({ tone: "error", text: `Could not save it: ${e instanceof Error ? e.message : String(e)}` });
    return null;
  }
}

/** The whole paper as a ZIP, saved where the person says, and what it lacks said once it is saved. */
async function saveZip(paper: LatexExportPaperParams, say: Say): Promise<void> {
  const made = await exportLatexPaper(paper);
  const saved = await saveOut(made.path, say);
  if (saved && made.left.length) {
    const name = saved.split(/[\\/]/).at(-1);
    say({ tone: "warning", text: `Saved ${name} without ${leftOutWords(made.left)}.` });
  }
}

/** The paper the open file belongs to, or the file alone when none was found. */
async function paperOf(spaceId: string, file: string): Promise<LatexExportPaperParams> {
  const found = await findLatexMain({ spaceId, path: file }).catch(() => null);
  const slash = file.lastIndexOf("/");
  return found ? { spaceId, project: found.project, main: found.main } : { spaceId, project: file.slice(0, slash), main: file.slice(slash + 1) };
}

const failed = (say: Say) => (e: unknown) => say({ tone: "error", text: e instanceof Error ? e.message : String(e) });

/** The .tex and ZIP rows, for a `.tex` kept as plain text, where there is no PDF to save. */
export function latexExportItems({ spaceId, file, save, say }: { spaceId: string; file: string; save: () => Promise<unknown>; say: Say }): MenuItem[] {
  if (!canSave()) return [];
  const name = file.slice(file.lastIndexOf("/") + 1);
  return [
    { label: `Export ${name}…`, onSelect: () => { void save().then(() => saveOut(file, say)).catch(failed(say)); } },
    { label: "Export the paper as ZIP…", onSelect: () => { void save().then(() => paperOf(spaceId, file)).then((paper) => saveZip(paper, say)).catch(failed(say)); } },
  ];
}

/** Export folded into the head's More, where a narrow head has no room for the button: the words its
 *  row says while an export runs, and how More opens the Export menu under itself. One per open file. */
export type FoldedExport = { busy: string | null; open: (anchor: HTMLElement) => void };
const folded = new Map<string, FoldedExport>();
const foldedListeners = new Set<() => void>();
const foldedChanged = () => { for (const l of foldedListeners) l(); };

/** The folded Export of the `.tex` at `file`, absolute, or null where Export has its own button. */
export function useFoldedExport(file: string | null): FoldedExport | null {
  return useSyncExternalStore((l) => { foldedListeners.add(l); return () => foldedListeners.delete(l); }, () => (file === null ? null : folded.get(file) ?? null));
}

/**
 * Export, in the document's head beside the PDF's own controls: the paper's PDF, the open `.tex`, and
 * the whole paper as a ZIP. Unsaved typing is written first each time, and a PDF older than the text is
 * made again before it is saved, the button saying so meanwhile.
 */
export function LatexExport({ head, fold, spaceId, file, pdf, makePdf, paper, save }: {
  head: HTMLElement | null;
  /** A head too narrow for the button: Export is a row of More instead (useFoldedExport), and its
   *  menu opens under More. */
  fold: boolean;
  spaceId: string;
  /** The open `.tex`, absolute. */
  file: string;
  pdf: PdfOffer;
  makePdf: () => Promise<MadePdf>;
  /** The paper the open file is part of, as the pane knows it; null while that is not known yet. */
  paper: LatexExportPaperParams | null;
  save: () => Promise<unknown>;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const openings = useRef(0);
  /** The open menu's opening id, and (when a PDF made for an export failed) the last PDF that worked.
   *  Each opening mounts its own `<Menu>` so reopening while the previous one is still fading out
   *  cancels its exit timer instead of reusing an inert, closing menu. */
  const [menuState, setMenuState] = useState<{ id: number; last: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const say = useApp((s) => s.toast);
  const open = menuState !== null;
  const last = menuState?.last ?? null;
  const openMenu = (offered: string | null = null) => setMenuState({ id: ++openings.current, last: offered });
  const shown = head !== null && canSave();
  const folds = shown && fold;
  useEffect(() => {
    if (!folds) return;
    folded.set(file, { busy, open: (el) => { anchor.current = el as HTMLButtonElement; setMenuState({ id: ++openings.current, last: null }); } });
    foldedChanged();
    return () => { folded.delete(file); foldedChanged(); };
  }, [folds, file, busy]);
  if (!shown) return null;

  const work = (says: string, job: () => Promise<void>) => {
    setBusy(says);
    void job().catch(failed(say)).finally(() => setBusy(null));
  };
  const name = file.slice(file.lastIndexOf("/") + 1);
  const pdfRow: MenuItem = last
    ? { label: "Last PDF that worked", detail: "The paper does not compile now", onSelect: () => work("Exporting…", async () => { await saveOut(last, say); }) }
    : pdf.kind === "off" ? { label: "PDF", detail: pdf.why, disabled: true, onSelect: () => {} }
    : pdf.kind === "last" ? { label: "Last PDF that worked", detail: "The paper does not compile now", onSelect: () => work("Exporting…", async () => {
        const made = await makePdf();
        if (made.pdf) await saveOut(made.pdf, say);
      }) }
    : { label: "PDF", detail: "Made from the text as it is now", onSelect: () => work("Making the PDF…", async () => {
        const made = await makePdf();
        if (made.fresh) { await saveOut(made.pdf, say); return; }
        if (!made.pdf) { say({ tone: "error", text: `There is no PDF to save yet. ${made.error}` }); return; }
        openMenu(made.pdf);
      }) };
  const items: MenuItem[] = [
    pdfRow,
    { label: name, detail: "This file alone", onSelect: () => work("Exporting…", async () => { await save(); await saveOut(file, say); }) },
    { label: "Whole paper as ZIP", detail: "With its pictures, .bib and local styles", onSelect: () => work("Exporting…", async () => {
      await save();
      await saveZip(paper ?? await paperOf(spaceId, file), say);
    }) },
  ];
  const menu = menuState ? (
    <Menu key={menuState.id} anchorRef={anchor} returnFocusRef={anchor} align="right" label="Export" items={items}
      onClose={() => setMenuState((cur) => (cur?.id === menuState.id ? null : cur))} />
  ) : null;
  if (fold) return menu;
  return createPortal(
    <>
      <button ref={anchor} type="button" className="btn ghost sm latex-export" aria-haspopup="menu" aria-expanded={open}
        disabled={busy !== null} aria-busy={busy !== null || undefined} onClick={() => openMenu()}>{busy ?? "Export"}</button>
      {menu}
    </>,
    head,
  );
}
