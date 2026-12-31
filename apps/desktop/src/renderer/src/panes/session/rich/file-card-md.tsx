import { CHAT_PICTURES_DEFAULT, fenceClosed, type ChatPictures } from "@realm/contracts";
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DeliverableCard } from "../../../components/file-card/DeliverableCard";
import { PictureStrip } from "../../../components/file-card/PictureStrip";
import { noteOpened, useCardStates, useOpenedFiles } from "../../../components/file-card/use-file-card";
import { cardKindOf, groupReplyFiles } from "../../../components/file-card/file-card-model";
import { fileCandidates, inside, type FileLinkContext } from "../file-links";
import { shortPath } from "../move-place";
import { BLOCK_MARK } from "./ui-block-md";
import { useAppStoreMaybe } from "../../../state/store";

/**
 * A closed ```realm-file fence, one path a line, drawn as its pictures and a card for each other
 * file: how an agent names the outputs that matter in its reply. The code renderer parks the paths in
 * a stamped placeholder (`fileCardFence`) and this portals them in, the same way `useUiBlockPortals` does for charts.
 * Until the fence closes, or without a session to open files in, it stays the code it was written as.
 */
export function fileCardFence(lang: string, raw: string, text: string): string | null {
  if (lang !== "realm-file" || !fenceClosed(raw)) return null;
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return `<div class="md-filecards" data-mark="${BLOCK_MARK}" data-paths="${escaped}">${escaped}</div>\n`;
}

/** The Pictures in a chat setting, read without a store as its default (a reply drawn outside the app). */
function useChatPictures(): ChatPictures {
  const store = useAppStoreMaybe();
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.getState().chatPictures ?? CHAT_PICTURES_DEFAULT);
}
const noSubscribe = () => () => {};

/** The fence's files: its pictures as one strip, then every other file, and a picture that is missing
 *  or still being written, as a row each of one card. */
function ProseCards({ lines, files }: { lines: string[]; files: FileLinkContext }) {
  const paths = lines.map((ref) => fileCandidates(ref, files)[0] ?? (ref.startsWith("/") ? ref : `${files.cwd}/${ref}`));
  const { state, size } = useCardStates(paths, files.working ?? false);
  const opened = useOpenedFiles();
  const thumbnails = useChatPictures() === "thumbnails";
  const folder = (p: string) => (inside(p, files.root) ? undefined : shortPath(p.slice(0, p.lastIndexOf("/"))));
  const open = (path: string) => { noteOpened(path); files.onOpen(path, null); };
  const pictured = (p: string) => thumbnails && cardKindOf(p) === "img" && state(p) === "ready";
  const { pictures, rows } = groupReplyFiles(paths, pictured);
  return <>
    {pictures.length > 0 && <PictureStrip paths={pictures} onOpen={open} />}
    {rows.length > 0 && <div className="fcs" role="group" aria-label={rows.length === 1 ? "File" : `${rows.length} files`}>{rows.map((p) => <DeliverableCard key={p} path={p} size={size(p)} kind={cardKindOf(p)} state={state(p)} folder={folder(p)} open={opened.has(p)}
      onOpen={open} />)}</div>}
  </>;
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
  // Every file the reply names is one set: a second fence's files join the first fence's card rather
  // than standing in a card of their own further down.
  if (!files || refs.length === 0) return null;
  return createPortal(<ProseCards lines={refs.flatMap((r) => r.lines)} files={files} />, refs[0]!.el, "0");
}
