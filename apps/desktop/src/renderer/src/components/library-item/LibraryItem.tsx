import { AGENT_META, artifactTypeOf, documentKindFor, formatUploadSize, type AgentKind, type LibraryBrowseEntry, type LibraryFileKind, type Space, type Teammate } from "@realm/contracts";
import { Icon, teammateFill } from "@realm/ui";
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { FileMark } from "../file-icon";
import { fileDragProps, quickLookOnSpace } from "../file-actions";
import { fileMenuItems, isMenuKey, removeFromLibraryItem, removeOnDelete } from "../file-menu";
import { useSeen } from "../FileCard";
import { Menu } from "../Menu";
import { SpaceTile } from "../SpaceIcon";
import { useThumbnail } from "../use-thumbnail";
import { useCardPreview } from "../../panes/documents/card-preview";

export const LIBRARY_KINDS: Record<LibraryFileKind, { label: string; singular: string; icon: string }> = {
  document: { label: "Documents", singular: "Document", icon: "libraryDocument" },
  pdf: { label: "PDFs", singular: "PDF", icon: "libraryPdf" },
  image: { label: "Images", singular: "Image", icon: "image" },
  video: { label: "Videos", singular: "Video", icon: "video" },
  guide: { label: "Study guides", singular: "Study guide", icon: "libraryGuide" },
  web: { label: "Web pages", singular: "Web page", icon: "libraryHtml" },
  folder: { label: "Folders", singular: "Folder", icon: "folder" },
  view: { label: "Views", singular: "View", icon: "app-view" },
  other: { label: "Other files", singular: "File", icon: "libraryDocument" },
};

export function LibrarySpaceTile({ space, thumb = false }: { space: Pick<Space, "name" | "icon" | "color">; thumb?: boolean }) {
  return (
    <SpaceTile icon={space.icon} color={space.color} size={thumb ? 20 : 16} glyph={thumb ? 12 : 10}
      className={thumb ? "sp" : undefined} title={thumb ? space.name : undefined} />
  );
}

const MAKER_COLORS: Partial<Record<Teammate["icon"]["color"], string>> = {
  amber: "#e9a23b",
  graphite: "#8b8f96",
  teal: "#2aa79b",
  lime: "#79a72a",
};
const MAKER_AGENTS = { claude: "var(--library-claude)", codex: "var(--library-codex)" };

function Maker({ entry, teammate }: { entry: LibraryBrowseEntry; teammate?: Teammate }) {
  const agent = entry.agentKind && Object.hasOwn(AGENT_META, entry.agentKind) ? AGENT_META[entry.agentKind as AgentKind] : null;
  const made = entry.kind === "output" || entry.kind === "view";
  const maker = entry.kind === "output" ? teammate : undefined;
  const name = !made ? "You" : maker?.name ?? agent?.label ?? "Agent";
  const color = !made ? undefined : maker
    ? MAKER_COLORS[maker.icon.color] ?? teammateFill(maker.icon.color)
    : entry.agentKind === "claude" || entry.agentKind === "codex" ? MAKER_AGENTS[entry.agentKind] : undefined;
  return (
    <span className="who">
      <span className={color ? "mk" : "mk person"} style={{ backgroundColor: color }} aria-hidden="true">
        {/* off-ladder: the maker logo fits inside the mockup’s 16px circle. */}
        {maker?.lead ? "★" : maker ? null : color && agent ? <Icon name={agent.icon} size={11} /> : name[0]}
      </span>
      <span className="t">{name}</span>
    </span>
  );
}

function detailLabel(entry: LibraryBrowseEntry): string | null {
  if (!entry.details) return null;
  const { detail, size } = entry.details;
  if (!detail) return formatUploadSize(size);
  if (detail.kind === "pixels") return `${detail.width} × ${detail.height}`;
  if (detail.kind === "duration") {
    const minutes = Math.floor(detail.seconds / 60);
    return minutes > 0 ? `${minutes} min ${String(detail.seconds % 60).padStart(2, "0")} s` : `${detail.seconds} s`;
  }
  const unit = detail.count === 1 ? detail.kind.slice(0, -1) : detail.kind;
  return `${detail.count.toLocaleString()} ${unit}`;
}

function GuidePreview({ entry, seen }: { entry: LibraryBrowseEntry; seen: boolean }) {
  const head = useCardPreview(entry.path, "text", seen, entry.ts);
  const question = useMemo(() => {
    if (head?.kind !== "text") return null;
    // A detached template parses the file's markup without activating scripts or subresources.
    const template = document.createElement("template");
    template.innerHTML = head.text;
    const first = template.content.querySelector(".rg-quiz .rg-question");
    const prompt = first?.querySelector("p")?.textContent?.trim();
    if (!first || !prompt) {
      const front = template.content.querySelector(".rg-flashcards .rg-card .rg-front")?.textContent?.trim();
      return front ? { prompt: front, answers: [] } : null;
    }
    const correct = (first.getAttribute("data-answer") ?? "").toLowerCase().split(",").map((answer) => answer.trim());
    const answers = Array.from(first.querySelectorAll(".rg-options > li"), (choice, index) => ({
      text: choice.textContent?.trim() ?? "",
      correct: correct.includes(String.fromCharCode(97 + index)) || correct.includes(String(index + 1)),
    }));
    return { prompt, answers: answers.filter((answer) => answer.text).slice(0, 3) };
  }, [head]);
  const progress = entry.details?.progress;
  const percent = progress == null ? null : Math.round(progress * 100);
  return (
    <div className={question ? "pv pv-guide" : "pv pv-mark pv-guide"}>
      {question ? (
        <div className="q" aria-hidden="true">
          <b>{question.prompt}</b>
          {question.answers.map((answer, index) => (
            <span key={index} className={answer.correct ? "ok" : undefined}>{answer.text}</span>
          ))}
        </div>
      ) : <Icon name="libraryGuide" size={20} />}
      {(question || percent !== null) && (
        <div className="bar" role={percent === null ? undefined : "progressbar"} aria-hidden={percent === null || undefined}
          aria-label={percent === null ? undefined : "Study guide score"} aria-valuenow={percent ?? undefined}
          style={{ "--library-guide-progress": `${percent ?? 0}%` } as CSSProperties} />
      )}
    </div>
  );
}

function WebPreview({ entry, seen }: { entry: LibraryBrowseEntry; seen: boolean }) {
  const head = useCardPreview(entry.path, "text", seen, entry.ts);
  const accent = useMemo(() => {
    if (head?.kind !== "text") return null;
    const template = document.createElement("template");
    template.innerHTML = head.text;
    const color = template.content.querySelector('meta[name="theme-color"]')?.getAttribute("content")?.trim();
    return color && /^#[\da-f]{6}$/i.test(color) ? color : null;
  }, [head]);
  return (
    <div className="pv pv-html" style={accent ? { "--hero": `linear-gradient(120deg, ${accent}, #3a83f7)` } as CSSProperties : undefined}>
      <div className="site">
        <div className="top"><i /><i /><i /></div>
        <div className="hero"><b /><i /></div>
        <div className="row"><i /><i /><i /></div>
      </div>
    </div>
  );
}

function Preview({ entry, thumb, sheet, duration }: { entry: LibraryBrowseEntry; thumb: string | null; sheet: boolean; duration: string | null }) {
  // Realm's own drawing: a saved view is never run to make its tile.
  // off-ladder: the mark is the size of every file's mark on a tile.
  if (entry.fileKind === "view") return <div className="pv pv-mark"><Icon name="app-view" size={32} /></div>;
  if (thumb || entry.fileKind === "video") return (
    <div className="pv" style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}>
      {entry.fileKind === "video" && <span className="play"><Icon name="play" size={14} /></span>}
      {duration && <span className="dur">{duration}</span>}
    </div>
  );
  if (sheet) return <div className="pv pv-sheet" />;
  if (entry.fileKind === "pdf") return (
    <div className="pv pv-pdf"><div className="sheet"><b /><i /><i className="s" /><div className={entry.kind === "output" ? "fig warm" : "fig"} /><i /><i /><i className="s" /></div></div>
  );
  if (entry.fileKind === "document") return (
    <div className="pv pv-doc"><div className="sheet"><b /><i /><i /><i className="s" /><u /><i /><i /><i className="s" /></div></div>
  );
  return <div className="pv pv-mark"><FileMark path={entry.path} size={32} folder={entry.fileKind === "folder"} /></div>;
}

export function LibraryItem({ entry, space, teammate, view, wide = false, onOpen, onStar, onAttach, onRemove }: {
  entry: LibraryBrowseEntry;
  space?: Space;
  teammate?: Teammate;
  view: "grid" | "list";
  wide?: boolean;
  onOpen: () => void;
  onStar?: () => void;
  /** The documents pane's way to put the file in the next message to its session. */
  onAttach?: { on: boolean; toggle: () => void };
  onRemove?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | "more" | null>(null);
  const grid = view === "grid";
  const isPicture = entry.fileKind === "image" || entry.fileKind === "video";
  const isGuide = grid && entry.fileKind === "guide";
  const isWeb = grid && entry.fileKind === "web";
  const seen = useSeen(root, isPicture || isGuide || isWeb);
  const thumb = useThumbnail(isPicture ? entry.path : null, grid ? "card" : "tile", seen);
  const kind = LIBRARY_KINDS[entry.fileKind];
  const sheet = documentKindFor(entry.path) === "sheet";
  const glyph = sheet ? "librarySheet" : kind.icon;
  const label = sheet ? "Spreadsheet" : entry.ext === "md" || entry.ext === "markdown" ? "Markdown"
    : entry.fileKind === "image" || entry.fileKind === "other" ? (entry.ext === "jpg" ? "JPEG" : entry.ext.toUpperCase()) || kind.singular : kind.singular;
  const detail = detailLabel(entry);
  const isView = entry.kind === "view";
  const typeAndDetail = isView ? `${label} · Made by the agent` : detail ? `${label} · ${detail}` : label;
  const metadata = entry.sessionTitle ? `${typeAndDetail} · from ${entry.sessionTitle}` : typeAndDetail;
  const metadataText = <>{typeAndDetail}{entry.sessionTitle && <> · <span className="from">from {entry.sessionTitle}</span></>}</>;
  const video = entry.details?.detail;
  const duration = video?.kind === "duration"
    ? `${Math.floor(video.seconds / 60)}:${String(video.seconds % 60).padStart(2, "0")}` : null;
  const unread = entry.isNew && <span className="nd" title="New" />;
  const provenance = isView ? "Made by the agent" : entry.kind === "added" ? "Added by you"
    : `${entry.kind === "upload" ? "Attached to" : "Made in"} ${entry.sessionTitle || "a session"}`;
  const at = new Date(entry.ts);
  const minutes = Math.max(0, Math.floor((Date.now() - entry.ts) / 60_000));
  const when = entry.day === "today" ? (minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`)
    : entry.day === "yesterday" ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : entry.day === "week" ? at.toLocaleDateString(undefined, { weekday: "short" })
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // A file only found by name in a checkout carries no time.
  const date = entry.ts > 0 ? <time className="when" dateTime={at.toISOString()} title={at.toLocaleString()}>{when}</time> : <span className="when" />;
  const maker = <Maker entry={entry} teammate={teammate} />;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isMenuKey(event)) { event.preventDefault(); setMenu("more"); return; }
    if (!removeOnDelete(onRemove ?? null)(event) && !isView) quickLookOnSpace(entry.path)(event);
  };
  const moreButton = (
    <button ref={more} type="button" className={grid ? "glass-more" : "library-row-more"} aria-label={`More for ${entry.name}`}
      title="More" aria-haspopup="menu" aria-expanded={menu !== null} onClick={() => setMenu("more")}>
      <Icon name="more" size={16} />
    </button>
  );

  // The name holds still and the state is `aria-pressed`: added, it reads "…, pressed".
  const attachButton = onAttach && !isView && (
    <button type="button" className={grid ? "glass-more attach" : "library-row-more attach"} aria-pressed={onAttach.on}
      aria-label={`Add ${entry.name} to the next message`}
      title={onAttach.on ? "In the next message — click to take it out" : "Add to the next message"} onClick={onAttach.toggle}>
      <Icon name={onAttach.on ? "check" : "attach"} size={16} />
    </button>
  );

  return (
    <div ref={root} role="listitem" data-entry={entry.id} className={grid ? "gi" : wide ? "li wide" : "li"}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }}>
      {/* A saved view has no file to drag out, look at or reveal: it opens in its sandboxed frame alone. */}
      <button type="button" className="library-open" data-press-row="" title={isView ? entry.name : entry.path} aria-label={`${entry.name}, ${provenance}${entry.isNew ? ", new" : ""}`}
        onClick={onOpen} onKeyDown={onKeyDown} {...(isView ? {} : fileDragProps(entry.path))} />
      {grid ? (
        <>
          <div className="th">
            {isGuide ? <GuidePreview entry={entry} seen={seen} />
              : isWeb ? <WebPreview entry={entry} seen={seen} />
              : <Preview entry={entry} thumb={thumb} sheet={sheet} duration={duration} />}
            {unread}
            {space && <LibrarySpaceTile space={space} thumb />}
            {attachButton}{moreButton}
          </div>
          <div className="tx">
            <span className="nm">{entry.name}</span>
            <span className="meta" title={typeAndDetail}><Icon name={glyph} size={12} /><span className="detail-text">{typeAndDetail}</span></span>
            <div className="ft-line">{maker}{date}</div>
          </div>
        </>
      ) : (
        <>
          {unread}
          {thumb ? (
            <span className="ft thumb" style={{ backgroundImage: `url("${thumb}")` }}>
              {/* off-ladder: the list play mark fits inside its 18px badge. */}
              {entry.fileKind === "video" && <span className="play"><Icon name="play" size={10} /></span>}
            </span>
          ) : (
            <span className="ft" data-kind={sheet ? "sheet" : entry.fileKind}>
              {entry.fileKind === "folder" ? <FileMark path={entry.path} folder size={20} />
                : entry.fileKind === "other" && !sheet ? <FileMark path={entry.path} type={artifactTypeOf(entry.ext)} size={20} /> : <Icon name={glyph} size={20} />}
            </span>
          )}
          <div className="txt"><span className="nm">{entry.name}</span>
            <span className="meta" title={metadata}>{metadataText}</span>
          </div>
          {wide && <span className="spc">{space && <><LibrarySpaceTile space={space} /><span className="t">{space.name}</span></>}</span>}
          {maker}{date}
          <span className="acts">{attachButton}{moreButton}</span>
        </>
      )}
      {entry.starred && <span className="library-star" title="Starred"><Icon name="star" size={12} /></span>}
      {menu !== null && (
        <Menu label={entry.name} onClose={() => setMenu(null)}
          {...(menu === "more" ? { anchorRef: more, align: "right" as const } : { at: menu })}
          items={[
            ...(onStar ? [{ label: entry.starred ? "Unstar" : "Star", icon: <Icon name="star" size={14} />, onSelect: onStar }] : []),
            ...(isView
              ? [{ label: "Open", onSelect: onOpen }, ...(onRemove ? [{ kind: "separator" } as const, removeFromLibraryItem(onRemove)] : [])]
              : fileMenuItems({ path: entry.path, onOpen, shareFrom: () => (menu === "more" ? more.current : menu), ...(onRemove ? { onRemove } : {}) })),
          ]} />
      )}
    </div>
  );
}
