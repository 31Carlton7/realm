import { AGENT_META, artifactTypeOf, documentKindFor, type AgentKind, type LibraryBrowseEntry, type LibraryFileKind, type Space, type Teammate } from "@realm/contracts";
import { Icon, TeammateIcon } from "@realm/ui";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FileMark } from "../file-icon";
import { fileDragProps, quickLookOnSpace } from "../file-actions";
import { fileMenuItems, isMenuKey, removeOnDelete } from "../file-menu";
import { useSeen } from "../FileCard";
import { Menu } from "../Menu";
import { SpaceIcon } from "../SpaceIcon";
import { useThumbnail } from "../use-thumbnail";
import { useCardPreview } from "../../panes/documents/card-preview";

export const LIBRARY_KINDS: Record<LibraryFileKind, { label: string; singular: string; icon: string }> = {
  document: { label: "Documents", singular: "Document", icon: "libraryDocument" },
  pdf: { label: "PDFs", singular: "PDF", icon: "libraryPdf" },
  image: { label: "Images", singular: "Image", icon: "image" },
  video: { label: "Videos", singular: "Video", icon: "video" },
  guide: { label: "Study guides", singular: "Study guide", icon: "cap" },
  web: { label: "Web pages", singular: "Web page", icon: "libraryHtml" },
  folder: { label: "Folders", singular: "Folder", icon: "folder" },
  other: { label: "Other files", singular: "File", icon: "libraryDocument" },
};

export function LibrarySpaceTile({ space, thumb = false }: { space: Pick<Space, "name" | "icon" | "color">; thumb?: boolean }) {
  return (
    <span className={thumb ? "space-tile sp" : "space-tile"} style={{ backgroundColor: space.color }}
      title={thumb ? space.name : undefined} aria-hidden="true">
      <SpaceIcon icon={space.icon} size={thumb ? 12 : 10} />
    </span>
  );
}

function Maker({ entry, teammate }: { entry: LibraryBrowseEntry; teammate?: Teammate }) {
  const agent = entry.agentKind && Object.hasOwn(AGENT_META, entry.agentKind) ? AGENT_META[entry.agentKind as AgentKind] : null;
  if (entry.kind !== "output") return <span className="who"><span className="mk person">Y</span><span className="t">You</span></span>;
  const name = teammate?.name ?? agent?.label ?? "Agent";
  const color = (entry.agentKind === "claude" ? "var(--claude)" : entry.agentKind === "codex" ? "var(--codex)" : undefined);
  return (
    <span className="who">
      {teammate ? <TeammateIcon icon={teammate.icon} size={16} lead={teammate.lead} /> : (
        <span className={color ? "mk" : "mk person"} style={{ backgroundColor: color }}>
          {agent ? <Icon name={agent.icon} size={12} /> : name[0]}
        </span>
      )}
      <span className="t">{name}</span>
    </span>
  );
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
    if (!first || !prompt) return null;
    const answers = Array.from(first.querySelectorAll(".rg-options > li"), (choice) => choice.textContent?.trim() ?? "");
    return { prompt, answers: answers.filter(Boolean).slice(0, 3) };
  }, [head]);
  return question ? (
    <div className="pv pv-guide" aria-hidden="true">
      <div className="q"><b>{question.prompt}</b>{question.answers.map((answer, index) => <span key={index}>{answer}</span>)}</div>
    </div>
  ) : <div className="pv pv-mark pv-guide" aria-hidden="true"><Icon name="cap" size={20} /></div>;
}

function Preview({ entry, thumb, sheet }: { entry: LibraryBrowseEntry; thumb: string | null; sheet: boolean }) {
  if (thumb) return (
    <div className="pv" style={{ backgroundImage: `url("${thumb}")` }}>
      {entry.fileKind === "video" && <span className="play"><Icon name="play" size={14} /></span>}
    </div>
  );
  if (sheet) return <div className="pv pv-sheet" />;
  if (entry.fileKind === "pdf") return (
    <div className="pv pv-pdf"><div className="sheet"><b /><i /><i className="s" /><div className="fig" /><i /><i /><i className="s" /></div></div>
  );
  if (entry.fileKind === "document") return (
    <div className="pv pv-doc"><div className="sheet"><b /><i /><i /><i className="s" /><u /><i /><i /><i className="s" /></div></div>
  );
  if (entry.fileKind === "web") return (
    <div className="pv pv-html"><div className="site">
      <div className="top"><i /><i /><i /></div><div className="hero"><b /><i /></div><div className="row"><i /><i /><i /></div>
    </div></div>
  );
  return <div className="pv pv-mark"><FileMark path={entry.path} size={32} folder={entry.fileKind === "folder"} /></div>;
}

export function LibraryItem({ entry, space, teammate, view, wide = false, onOpen, onStar, onRemove }: {
  entry: LibraryBrowseEntry;
  space?: Space;
  teammate?: Teammate;
  view: "grid" | "list";
  wide?: boolean;
  onOpen: () => void;
  onStar?: () => void;
  onRemove?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | "more" | null>(null);
  const grid = view === "grid";
  const isPicture = entry.fileKind === "image" || entry.fileKind === "video";
  const isGuide = grid && entry.fileKind === "guide";
  const seen = useSeen(root, isPicture || isGuide);
  const thumb = useThumbnail(isPicture ? entry.path : null, grid ? "card" : "tile", seen);
  const kind = LIBRARY_KINDS[entry.fileKind];
  const sheet = documentKindFor(entry.path) === "sheet";
  const label = sheet ? "Spreadsheet" : entry.fileKind === "image" || entry.fileKind === "other"
    ? entry.ext.toUpperCase() || kind.singular : kind.singular;
  const provenance = entry.kind === "added" ? "Added by you"
    : `${entry.kind === "upload" ? "Attached to" : "Made in"} ${entry.sessionTitle || "a session"}`;
  const at = new Date(entry.ts);
  const minutes = Math.max(0, Math.floor((Date.now() - entry.ts) / 60_000));
  const when = entry.day === "today" ? (minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`)
    : entry.day === "yesterday" ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : entry.day === "week" ? at.toLocaleDateString(undefined, { weekday: "short" })
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const date = <time className="when" dateTime={at.toISOString()} title={at.toLocaleString()}>{when}</time>;
  const maker = <Maker entry={entry} teammate={teammate} />;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isMenuKey(event)) { event.preventDefault(); setMenu("more"); return; }
    if (!removeOnDelete(onRemove ?? null)(event)) quickLookOnSpace(entry.path)(event);
  };
  const moreButton = (
    <button ref={more} type="button" className={grid ? "glass-more" : "library-row-more"} aria-label={`More for ${entry.name}`}
      title="More" aria-haspopup="menu" aria-expanded={menu !== null} onClick={() => setMenu("more")}>
      <Icon name="more" size={16} />
    </button>
  );

  return (
    <div ref={root} role="listitem" data-entry={entry.id} className={grid ? "gi" : wide ? "li wide" : "li"}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }}>
      <button type="button" className="library-open" title={entry.path} aria-label={`${entry.name}, ${provenance}`}
        onClick={onOpen} onKeyDown={onKeyDown} {...fileDragProps(entry.path)} />
      {grid ? (
        <>
          <div className="th">
            {isGuide ? <GuidePreview entry={entry} seen={seen} /> : <Preview entry={entry} thumb={thumb} sheet={sheet} />}
            {space && <LibrarySpaceTile space={space} thumb />}
            {moreButton}
          </div>
          <div className="tx">
            <span className="nm">{entry.name}</span>
            <span className="meta"><Icon name={kind.icon} size={12} />{label}</span>
            <div className="ft-line">{maker}{date}</div>
          </div>
        </>
      ) : (
        <>
          {thumb ? (
            <span className="ft thumb" style={{ backgroundImage: `url("${thumb}")` }}>
              {entry.fileKind === "video" && <span className="play"><Icon name="play" size={12} /></span>}
            </span>
          ) : (
            <span className="ft" data-kind={sheet ? "sheet" : entry.fileKind}>
              {entry.fileKind === "other" ? <FileMark path={entry.path} type={artifactTypeOf(entry.ext)} size={20} /> : <Icon name={kind.icon} size={20} />}
            </span>
          )}
          <div className="txt"><span className="nm">{entry.name}</span>
            <span className="meta" title={provenance}>{label}{entry.sessionTitle && <> · <span className="from">from {entry.sessionTitle}</span></>}</span>
          </div>
          {wide && <span className="spc">{space && <><LibrarySpaceTile space={space} /><span className="t">{space.name}</span></>}</span>}
          {maker}{date}
          <span className="acts">{moreButton}</span>
        </>
      )}
      {entry.starred && <span className="library-star" title="Starred"><Icon name="star" size={12} /></span>}
      {menu !== null && (
        <Menu label={entry.name} onClose={() => setMenu(null)}
          {...(menu === "more" ? { anchorRef: more, align: "right" as const } : { at: menu })}
          items={[
            ...(onStar ? [{ label: entry.starred ? "Unstar" : "Star", icon: <Icon name="star" size={14} />, onSelect: onStar }] : []),
            ...fileMenuItems({ path: entry.path, onOpen, shareFrom: () => (menu === "more" ? more.current : menu), ...(onRemove ? { onRemove } : {}) }),
          ]} />
      )}
    </div>
  );
}
