import { fenceClosed } from "@realm/contracts";
import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DeliverableCard } from "../../../components/file-card/DeliverableCard";
import { noteOpened, useCardStates, useOpenedFiles } from "../../../components/file-card/use-file-card";
import { cardKindOf } from "../../../components/file-card/file-card-model";
import { fileCandidates, inside, type FileLinkContext } from "../file-links";
import { shortPath } from "../move-place";
import { BLOCK_MARK } from "./ui-block-md";

/**
 * A closed ```realm-file fence, one path a line, drawn as a card for each file: how an agent names
 * the outputs that matter in its reply. The code renderer parks the paths in a stamped placeholder
 * (`fileCardFence`) and this portals the cards in, the same way `useUiBlockPortals` does for charts.
 * Until the fence closes, or without a session to open files in, it stays the code it was written as.
 */
export function fileCardFence(lang: string, raw: string, text: string): string | null {
  if (lang !== "realm-file" || !fenceClosed(raw)) return null;
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return `<div class="md-filecards" data-mark="${BLOCK_MARK}" data-paths="${escaped}">${escaped}</div>\n`;
}

function ProseCards({ lines, files }: { lines: string[]; files: FileLinkContext }) {
  const paths = lines.map((ref) => fileCandidates(ref, files)[0] ?? (ref.startsWith("/") ? ref : `${files.cwd}/${ref}`));
  const { state, size } = useCardStates(paths, files.working ?? false);
  const opened = useOpenedFiles();
  const folder = (p: string) => (inside(p, files.root) ? undefined : shortPath(p.slice(0, p.lastIndexOf("/"))));
  return <div className="fcs">{paths.map((p) => <DeliverableCard key={p} path={p} size={size(p)} kind={cardKindOf(p)} state={state(p)} folder={folder(p)} open={opened.has(p)}
    onOpen={(path) => { noteOpened(path); files.onOpen(path, null); }} />)}</div>;
}

export function useFileCardPortals(body: RefObject<HTMLDivElement | null>, html: string, files: FileLinkContext | undefined): ReactNode {
  const [refs, setRefs] = useState<{ lines: string[]; el: HTMLElement }[]>([]);
  useLayoutEffect(() => {
    const root = body.current;
    if (!root || !files) { setRefs((prev) => (prev.length ? [] : prev)); return; }
    const found = Array.from(root.querySelectorAll<HTMLElement>(".md-filecards")).flatMap((el) => el.dataset["mark"] === BLOCK_MARK
      ? [{ lines: (el.dataset["paths"] ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean), el }] : []);
    for (const r of found) if (r.el.dataset["drawn"] === undefined) { r.el.textContent = ""; r.el.dataset["drawn"] = ""; }
    setRefs((prev) => (prev.length === found.length && prev.every((r, i) => r.el === found[i]!.el) ? prev : found));
  }, [html, body, files]);
  return files ? refs.map((r, i) => createPortal(<ProseCards lines={r.lines} files={files} />, r.el, String(i))) : null;
}
