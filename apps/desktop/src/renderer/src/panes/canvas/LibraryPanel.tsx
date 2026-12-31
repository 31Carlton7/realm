import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@realm/ui";
import { USER_IMPORT, figmaShownNames, type FigmaJob, type LibraryListing } from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { thisComputer } from "../../platform";
import { SearchField } from "../../components/SearchField";
import { Menu } from "../../components/Menu";
import { useDissolve } from "../../components/ScrollFades";
import { PLACE_NAMES, cellBackground, instanceTexts, searchLibraries, type Instance } from "./library-panel";
import { figmaSource, isRunning } from "./figma-sheet";

type Sheet = { url: string; names: string[]; columns: number };

/** Each library's sheet as last drawn, by board and library, so the column opened again shows its tiles at once. */
const sheets = new Map<string, Promise<Sheet | null>>();

/**
 * The board's Library column: a search, then a group per library this board can use with where it is
 * from, and a tile per component drawn small from its library's one sheet. A tile pressed goes into
 * the chosen screen, or onto a new one; carried, it goes where it is dropped (`carry`, BoardView's).
 * With an instance chosen in a screen, the column heads with its axes, its texts and Detach. Under the
 * search, a row brings a Figma file in, and says how far an import under way has got. A library from
 * Figma has a menu on its name, with Get the latest from Figma.
 *
 * `served` is the board as the screens' pages name it; without it the tiles are names alone.
 */
export function LibraryPanel({ spaceId, served, listing, instance, figma, onPut, onCarry, onInstance, onDetach }: {
  spaceId: string; served: string | null;
  /** `canvas.libraries` as read, or null while it is on its way. */
  listing: { libraries: LibraryListing[]; notices: string[] } | null;
  instance: (Instance & { listing: LibraryListing["components"][number] | null }) | null;
  /** The board's latest Figma import, what opens its sheet, and Get the latest for a library from Figma. */
  figma: { job: FigmaJob | null; open: () => void; refresh: (library: string) => void };
  onPut: (component: string) => void;
  onCarry: (component: string, e: ReactPointerEvent) => void;
  onInstance: (variant: Record<string, string>, props: Record<string, string>) => void;
  onDetach: () => void;
}) {
  const libraries = listing?.libraries ?? null;
  const notices = listing?.notices ?? [];
  const [query, setQuery] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  const groups = useMemo(() => searchLibraries(libraries ?? [], query), [libraries, query]);

  return (
    <aside className="board-library" aria-label="Library">
      {instance && <InstanceFields key={JSON.stringify(instance)} instance={instance} onInstance={onInstance} onDetach={onDetach} />}
      <div className="board-library-head">
        <SearchField aria-label="Search components" placeholder="Search components" value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && query) { e.stopPropagation(); setQuery(""); } }} />
        <FigmaRow job={figma.job} onOpen={figma.open} />
      </div>
      <div ref={scroller} className="board-library-scroll">
        {notices.map((n) => <p key={n} className="board-library-line">{n}</p>)}
        {libraries && groups.length === 0 && (
          <p className="board-library-line">{query.trim() ? `No components match “${query.trim()}”.` : "This board has no component libraries yet."}</p>
        )}
        {groups.map(({ library, components }) => { const label = tileLabels(library); return (
          <section key={library.id} className="board-library-group" aria-label={library.name}>
            <LibraryName library={library} onRefresh={() => figma.refresh(library.id)} />
            {library.license.scope === USER_IMPORT && <p className="board-library-line">Licensed for use on {thisComputer()} only.</p>}
            <div className="board-library-tiles">
              {components.map((c) => (
                <Tile key={c.name} spaceId={spaceId} served={served} library={library} name={c.name} label={label(c)}
                  onPut={() => onPut(`${library.id}/${c.name}`)} onCarry={(e) => onCarry(`${library.id}/${c.name}`, e)} />
              ))}
            </div>
          </section>
        ); })}
      </div>
    </aside>
  );
}

/** A library's name and where it came from; one from Figma has a menu, on ⋯ and on a right-click. */
function LibraryName({ library, onRefresh }: { library: LibraryListing; onRefresh: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | "button" | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const fromFigma = figmaSource(library) !== null;
  return (
    <div className="board-library-name" data-figma={fromFigma || undefined} onContextMenu={fromFigma ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); } : undefined}>
      <span>{library.name}</span>
      <Place library={library} />
      {fromFigma && (
        <button ref={more} type="button" className="icon-btn board-library-more" aria-label={`More for ${library.name}`} title="More"
          aria-haspopup="menu" aria-expanded={menu !== null} onClick={() => setMenu("button")}>
          <Icon name="more" size={14} />
        </button>
      )}
      {menu && (
        <Menu items={[{ label: "Get the latest from Figma", icon: <Icon name="figma" size={14} colored />, onSelect: onRefresh }]}
          {...(menu === "button" ? { anchorRef: more, align: "right" as const } : { at: menu })} returnFocusRef={more} label={library.name} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

/** Where a library came from: Figma's mark and its name for an imported file, else its place. */
function Place({ library }: { library: LibraryListing }) {
  const figma = figmaSource(library);
  if (!figma) return <span className="board-library-place">{PLACE_NAMES[library.place]}</span>;
  return <span className="board-library-place" title={figma.title}><Icon name="figma" size={12} colored />{figma.label}</span>;
}

/** "Bring in from Figma", or while an import runs, its step and count; either opens the sheet. */
function FigmaRow({ job, onOpen }: { job: FigmaJob | null; onOpen: () => void }) {
  const running = isRunning(job) ? job : null;
  const progress = running ? (running.state === "waiting" ? "Waiting on Figma" : running.total > 0 ? `${running.done} of ${running.total}` : "Working") : null;
  return (
    <button type="button" className="board-figma-row" aria-label={running ? `Bringing in from Figma: ${running.step}` : "Bring in from Figma"}
      title={running ? running.step : "Bring components and screens in from a Figma file"} onClick={onOpen}>
      <Icon name="figma" size={14} colored />
      <span className="board-figma-row-name">{running ? "Bringing in from Figma" : "Bring in from Figma"}</span>
      {progress && <span className="board-figma-row-meta">{progress}</span>}
    </button>
  );
}

/** What a library's tiles say: Figma's own name, shown as the Done list shows it, for a library from Figma; the name itself otherwise. */
function tileLabels(library: LibraryListing): (c: LibraryListing["components"][number]) => string {
  if ((library.source as { kind: string }).kind !== "figma") return (c) => c.name;
  const shown = figmaShownNames(library.components.map((c) => c.figmaName ?? c.name));
  return (c) => shown.get(c.figmaName ?? c.name) ?? c.name;
}

/** A component's tile: its cell of the library's sheet, asked for only once the tile comes into view. */
function Tile({ spaceId, served, library, name, label, onPut, onCarry }: {
  spaceId: string; served: string | null; library: LibraryListing; name: string;
  /** The name the tile shows; `name` is what the library's sheet and an instance know it by. */
  label: string;
  onPut: () => void; onCarry: (e: ReactPointerEvent) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || !served) return;
    // A library imported again draws a new sheet.
    const key = `${spaceId}\n${served}\n${library.id}\n${String(library.source.importedAt ?? "")}`;
    let asked = sheets.get(key);
    if (!asked) {
      asked = rpc().call("canvas.libraryPicture", { spaceId, board: served, library: library.id })
        .then((r) => ({ url: `data:image/png;base64,${r.png}`, names: r.names, columns: r.columns }), () => { sheets.delete(key); return null; });
      sheets.set(key, asked);
    }
    let live = true;
    void asked.then((s) => { if (live) setSheet(s); });
    return () => { live = false; };
  }, [seen, served, spaceId, library.id, library.source.importedAt]);
  const index = sheet ? sheet.names.indexOf(name) : -1;
  const cell = sheet && index >= 0 ? cellBackground(index, sheet.columns, sheet.names.length) : null;
  return (
    <button ref={ref} type="button" className="board-library-tile" title={`${label}: press to put it in, or drag it onto a screen`}
      onPointerDown={onCarry} onClick={(e) => { if (e.detail === 0) onPut(); }}>
      <span className="board-library-picture" data-drawn={cell ? "" : undefined}
        style={cell ? { backgroundImage: `url("${sheet!.url}")`, backgroundSize: cell.size, backgroundPosition: cell.position } : undefined} />
      <span className="board-library-tile-name">{label}</span>
    </button>
  );
}

/** The chosen instance: a picker per axis, a field per text, and Detach. */
function InstanceFields({ instance, onInstance, onDetach }: {
  instance: Instance & { listing: LibraryListing["components"][number] | null };
  onInstance: (variant: Record<string, string>, props: Record<string, string>) => void;
  onDetach: () => void;
}) {
  const axes = Object.entries(instance.listing?.properties ?? {});
  const texts = instanceTexts(instance, instance.listing);
  const [typed, setTyped] = useState(instance.props);
  const valueOf = (axis: string, values: string[]) => instance.variant[axis] ?? values[0]!;
  // Only what was changed here is sent, so an agent's change to the same instance is not written over.
  const retyped = Object.fromEntries(Object.entries(typed).filter(([name, words]) => words !== (instance.props[name] ?? "")));
  const commit = () => { if (Object.keys(retyped).length) onInstance({}, retyped); };
  return (
    <div className="board-library-instance" aria-label="Component">
      <div className="dm-head">
        <div className="dm-name">{instance.component.split("/").slice(1).join("/")}<span className="dm-tagchip">Component</span></div>
      </div>
      {axes.map(([axis, values]) => (
        <div key={axis} className="dm-sec">
          <div className="dm-sec-t">{axis}</div>
          <fieldset className="seg board-library-seg">
            <legend className="visually-hidden">{axis}</legend>
            {values.map((v) => (
              <label key={v} className="seg-opt" data-selected={valueOf(axis, values) === v || undefined}>
                <input type="radio" name={`axis-${axis}`} value={v} checked={valueOf(axis, values) === v}
                  onChange={() => onInstance({ [axis]: v }, retyped)} />
                {v}
              </label>
            ))}
          </fieldset>
        </div>
      ))}
      {texts.length > 0 && (
        <div className="dm-sec">
          <div className="dm-sec-t">Text</div>
          {texts.map(({ name, words }) => (
            <label key={name} className="dm-field board-library-text">
              <span className="dm-quiet">{name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_]+/g, " ")}</span>
              <input value={typed[name] ?? ""} placeholder={words} onChange={(e) => setTyped({ ...typed, [name]: e.target.value })}
                onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
            </label>
          ))}
        </div>
      )}
      <div className="dm-sec">
        <button type="button" className="btn" title="Write the component's own markup in its place" onClick={onDetach}>Detach</button>
      </div>
    </div>
  );
}
