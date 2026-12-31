import { SearchField } from "../../components/SearchField";
import { useDissolve } from "../../components/ScrollFades";
import { AppIconPicker, canChooseAppIcon, useAppIcon } from "../../components/settings/AppIconPicker";
import { BackgroundMotionRow, PictureCredits, PicturePicker, YourImages } from "../../components/settings/BackgroundPicker";
import { FoldedList } from "../../components/settings/FoldedList";
import { CaretSettings } from "../../components/settings/CaretSettings";
import { CHAT_PICTURES, CHAT_PICTURES_COPY, SESSION_VIEW_COPY, SESSION_VIEWS, TERMINAL_PROMPTER_COPY, TERMINAL_PROMPTERS, TOOL_THUMBNAILS_COPY, type ReducedMotionPref } from "@realm/contracts";
import { TerminalPreview } from "../session/TerminalTranscript";
import { CONTRAST_RANGE, DEFAULT_GROUND_ALPHA, FONT_FACES, FONT_WEIGHTS, GROUND_ALPHA_RANGE, Icon, REALM_SEED, THEMES, contrastMisses, derivationFor, exportTheme, importTheme, isHexColour, isOverridden, overrideKey, allThemes, paletteFor, seedFor, themeModes, themeSwatches, type FontId, type FontRole, type FontWeight, type Mode, type ThemeName, type ThemeOverride, LEADING_RANGE, CODE_SIZE_RANGE, DEFAULT_PANE_ALPHA, PANE_ALPHA_RANGE, UI_SIZE_RANGE } from "@realm/ui";
import { type EditorTheme, type ThemeSeed } from "@realm/contracts";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Menu, type MenuItem } from "../../components/Menu";
import { RadioMark } from "../../components/Radio";
import { useYourBackgrounds } from "../../state/your-backgrounds";
import { useApp } from "../../state/store";
import { hasWindowMaterial, useResolvedMode, type ThemePref } from "../../theme/useTheme";
import { Slider } from "./SettingsShared";

const THEME_CHOICES: { pref: ThemePref; label: string }[] = [
  { pref: "system", label: "System" }, { pref: "light", label: "Light" }, { pref: "dark", label: "Dark" },
];

/** Opacity ⇄ transparency across a surface's allowed range. Its own involution, so one function
 *  serves the read and the write and the two can never disagree about which end is which. */
const flip = (range: { min: number; max: number }, pct: number): number => range.min + range.max - pct;

/** Only for the sentence explaining why the transparency controls are inert; nothing branches on it. */
const PLATFORM_NAMES: Record<string, string> = { win32: "Windows", linux: "Linux" };

/**
 * One surface's translucency: a switch and an amount over ONE stored number, not two controls that
 * can disagree. Fully opaque IS off, because covering the material completely is the same as not
 * having asked for it — so the switch reads `alpha < max` and writes either the maximum or the
 * surface's default, and the slider is inert while it is off.
 *
 * The slider runs the way its label reads — right is MORE transparent — while the stored value is the
 * ground's OPACITY, because that is what the stylesheet composes; `flip` is the one place the two
 * meet. Step 1, not a coarser grid: a range may span an odd number of points, and any step above 1
 * leaves one of its two ends unreachable.
 *
 * Two of these since Plan 26 rather than one control moving both: the sidebar holds labels and goes
 * to 55%, a pane holds the reading and stops at 84, and someone who wants one see-through and the
 * other solid could not say so.
 */
function TranslucencyRow({ id, label, amount, alpha, range, fallback, material, title, why, onChange }: {
  id: string; label: string; amount: string; alpha: number; range: { min: number; max: number }; fallback: number;
  material: boolean; title: string; why?: string; onChange: (alpha: number) => void;
}) {
  const on = alpha < range.max;
  return (
    <div className="sp-row sp-set" data-setting={id}>
      <div className="txt">
        <div className="lbl">{label}</div>
        {why && <div className="cap">{why}</div>}
      </div>
      <div className="slider-row" title={material ? title : undefined}>
        <input type="checkbox" role="switch" className="switch" aria-label={label}
          disabled={!material} checked={on}
          onChange={(e) => onChange(e.target.checked ? fallback : range.max)} />
        <Slider aria-label={amount} disabled={!material || !on}
          min={range.min} max={range.max} step={1}
          value={flip(range, alpha)} onChange={(e) => onChange(flip(range, Number(e.target.value)))} />
        <span className="slider-value">{100 - alpha}%</span>
      </div>
    </div>
  );
}

/** System is the Mac's own Reduce Motion; On and Off are Realm's answer whatever the Mac says. */
const MOTION_CHOICES: { pref: ReducedMotionPref; label: string }[] = [
  { pref: "system", label: "System" }, { pref: "on", label: "On" }, { pref: "off", label: "Off" },
];

/** The seed a face is really wearing. `seedFor` answers null for an untouched Realm, whose whole
 *  point is to write nothing — but a field showing the current colour and a preview painting it both
 *  need values, and Realm's own seeds are the only honest ones to show. */
function faceSeed(name: ThemeName, face: Mode, override: ThemeOverride | undefined): ThemeSeed {
  return seedFor(name, face, override ?? {}) ?? REALM_SEED[face];
}

/** ...and as the palette it derives to. Realm's face is the static CSS in tokens.css, which a preview
 *  nested in the page cannot reach — `data-mode` only flips the token blocks at `:root` — so it is
 *  derived here like any other palette's. */
function facePalette(name: ThemeName, face: Mode, override: ThemeOverride | undefined, contrast: number): Record<string, string> {
  return derivationFor(name)(faceSeed(name, face, override), face, contrast);
}

/** One Realm window peeking in from the bottom right over the desktop, in the light or the dark
 *  face. Drawn in fixed colours: a mode card shows what the mode looks like, not the palette on now. */
function MiniWindow({ face }: { face: Mode }) {
  const lines = (
    <>
      <span className="sb"><span className="tl"><u /><u /><u /></span><i /><i style={{ width: "80%" }} /><i style={{ width: "60%" }} /></span>
      <span className="pn"><i className="a" style={{ width: "38%" }} /><i /><i style={{ width: "72%" }} /><span className="pr" /></span>
    </>
  );
  return <span className={`w ${face === "light" ? "l" : "d"}`} aria-hidden><span className="sp-win">{lines}</span></span>;
}

/** A diff in the palette on the row above it. The spans carry highlight.js's own class names, which
 *  styles.css already maps onto the ten `--syn-*` roles — so this themes itself off the scope's
 *  custom properties exactly as a real transcript does, and cannot drift from one. */
function CodePreview({ vars }: { vars: Record<string, string> }) {
  return (
    <pre className="code-preview" style={vars as CSSProperties} aria-label="Preview">
      <code>
        <span className="cp-line"><span className="hljs-comment">{"// resolve the palette for this face"}</span></span>
        <span className="cp-line"><span className="hljs-keyword">export function</span>{" "}<span className="hljs-title">paletteFor</span>(<span className="hljs-params">selection</span>: <span className="hljs-type">ThemeSelection</span>) {"{"}</span>
        <span className="cp-line" data-diff="del">  <span className="hljs-keyword">return</span> selection.<span className="hljs-attr">dark</span>;</span>
        <span className="cp-line" data-diff="add">  <span className="hljs-keyword">const</span> name = selection[<span className="hljs-string">&quot;light&quot;</span>];</span>
        <span className="cp-line" data-diff="add">  <span className="hljs-keyword">return</span> faces(name).length &gt; <span className="hljs-number">0</span> ? name : <span className="hljs-string">&quot;realm&quot;</span>;</span>
        <span className="cp-line">{"}"}</span>
      </code>
    </pre>
  );
}

/**
 * Importing a VS Code colour theme, and what is already imported.
 *
 * Under the grid rather than in it: importing is a thing you do once, and a card shaped like a
 * palette that is actually a file picker would be a card that repaints nothing when you press it.
 *
 * Each imported theme gets a line rather than only a card, because a card cannot say the two things
 * an import owes you — where it came from, and how much of it Realm had to work out. A theme whose
 * file stated three of the thirteen colours looks like a theme until you notice it is mostly Realm.
 */
function ImportedThemes({ face, selected, live }: { face: Mode; selected: ThemeName; live?: boolean }) {
  const themes = useApp((s) => s.customThemes);
  const removeCustomTheme = useApp((s) => s.removeCustomTheme);
  const run = useApp((s) => s.run);
  // Only the ones with THIS face. A dark import has nothing to offer the light slot, and listing it
  // under a grid that cannot select it would be a row that does nothing.
  const mine = themes.filter((t) => t.mode === face);
  return (
    <div className="theme-vsc-list" data-setting={live ? "vscode-theme" : undefined}>
      {mine.length > 0 && <FoldedList items={mine} keyOf={(t) => t.id} chosen={selected} listClass="theme-vsc-rows" render={(t) => (
        <div className="theme-vsc">
          <span className="theme-vsc-name">{t.label}</span>
          {/* What the file did not say. Silent when it said everything, because a note that appears
              every time is a note nobody reads by the third import. */}
          {t.source.derived.length > 0 && (
            <span className="theme-vsc-note" title={`Not stated in the file: ${t.source.derived.join(", ")}`}>
              {t.source.derived.length} of 13 worked out
            </span>
          )}
          <button type="button" className="btn-quiet" aria-label={`Remove ${t.label}`}
            onClick={() => run(() => removeCustomTheme(t.id))}>Remove</button>
        </div>
      )} />}
    </div>
  );
}

/**
 * Import a theme: a menu of what needs no typing first, the themes the editors on this Mac have
 * installed for this face, grouped by editor; then a theme file; then a theme described in words.
 * Each opens a new session with the import under way in its prompter, and the agent's
 * `theme_import` puts the theme on when it lands. The list is read when the menu opens, so a theme
 * installed in an editor a minute ago is on it.
 */
export function ImportThemeButton({ face }: { face: Mode }) {
  const listEditorThemes = useApp((s) => s.listEditorThemes);
  const importThemeInSession = useApp((s) => s.importThemeInSession);
  const run = useApp((s) => s.run);
  const anchor = useRef<HTMLButtonElement>(null);
  const [installed, setInstalled] = useState<EditorTheme[] | null>(null);
  const items: MenuItem[] = [];
  let editor: string | null = null;
  for (const theme of installed ?? []) {
    if (theme.editor !== editor) items.push({ kind: "header", label: theme.editor });
    editor = theme.editor;
    items.push({ label: theme.label, title: theme.path, onSelect: () => run(() => importThemeInSession(theme)) });
  }
  if (items.length > 0) items.push({ kind: "separator" });
  items.push(
    { label: "Choose a theme file…", onSelect: () => run(() => importThemeInSession("file")) },
    { label: "Describe a theme…", onSelect: () => run(() => importThemeInSession("describe")) },
  );
  return (
    <>
      <button ref={anchor} type="button" className="sp-btn ghost sm end" aria-haspopup="menu" aria-expanded={installed !== null}
        onClick={() => run(async () => setInstalled((await listEditorThemes()).filter((t) => t.mode === face)))}>
        <Icon name="settingsImport" size={16} className="sp-glyph" />Import a theme…
      </button>
      {installed && <Menu anchorRef={anchor} label="Import a theme" onClose={() => setInstalled(null)} items={items} />}
    </>
  );
}

/**
 * A face for one role: the bundled family, a system stack, anything installed on this Mac, and
 * anything downloaded from Google Fonts.
 *
 * Grouped, because the four sources answer different questions and a flat list of seven hundred
 * families answers none of them. The two Realm ships lead, because they are the ones guaranteed to
 * have the axes the chrome is drawn against.
 *
 * The CODE role is offered only monospace families out of the Google catalog, and every local family
 * regardless — the OS list carries no category, and refusing to show someone a font they have
 * installed because Realm cannot tell what kind it is would be guessing at their expense.
 */
const FONT_ROLE_LABEL: Record<FontRole, string> = { ui: "UI font", code: "Code font", content: "Content font" };

function FontSelect({ role, value, onPick }: { role: FontRole; value: FontId; onPick: (id: FontId) => void }) {
  const installed = useApp((s) => s.installedFonts);
  const local = useApp((s) => s.localFonts);
  const refreshLocalFonts = useApp((s) => s.refreshLocalFonts);
  const run = useApp((s) => s.run);
  // Read when the control mounts, not at boot: it is a permissioned call for a list most launches
  // never look at.
  useEffect(() => { if (local.length === 0) run(() => refreshLocalFonts()); }, [local.length, refreshLocalFonts, run]);
  /* A family that is no longer on offer — uninstalled from the Mac since it was chosen, or a theme
     file edited by hand. Without a matching option the select renders BLANK, which tells the reader
     their font setting is empty when it is not: the stack still names that family and still falls
     through to the fallback behind it. So it gets an option of its own that says what happened. */
  const known = FONT_FACES[role].some((f) => f.id === value)
    || installed.some((f) => f.family === value) || local.includes(value);
  return (
    <select aria-label={FONT_ROLE_LABEL[role]} value={value}
      onChange={(e) => onPick(e.target.value)}>
      {FONT_FACES[role].map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      {!known && <option value={value}>{value} — not installed</option>}
      {installed.length > 0 && (
        <optgroup label="From Google Fonts">
          {installed.map((f) => <option key={f.family} value={f.family}>{f.family}</option>)}
        </optgroup>
      )}
      {local.length > 0 && (
        <optgroup label="On this Mac">
          {local.map((f) => <option key={f} value={f}>{f}</option>)}
        </optgroup>
      )}
    </select>
  );
}

/**
 * Getting a family from Google Fonts, and what has already been got.
 *
 * It DOWNLOADS rather than linking, and the row says so, because that is the fact a person needs:
 * the font is on this Mac afterwards and the app never asks Google about it again. An app that
 * re-fetched its own typeface every launch would have no text the first time you opened it on a
 * plane, and would be telling Google when you open your editor.
 *
 * The catalog is fetched when this is first opened rather than at boot — two thousand entries and a
 * 2.7MB download, for a list most launches never look at.
 */
function FontLibrary() {
  const installed = useApp((s) => s.installedFonts);
  const catalog = useApp((s) => s.fontCatalog);
  const refreshFontCatalog = useApp((s) => s.refreshFontCatalog);
  const installFont = useApp((s) => s.installFont);
  const removeFont = useApp((s) => s.removeFont);
  const run = useApp((s) => s.run);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const results = useRef<HTMLUListElement>(null);
  useDissolve(results);
  useEffect(() => { if (open && !catalog) run(() => refreshFontCatalog()); }, [open, catalog, refreshFontCatalog, run]);

  const have = new Set(installed.map((f) => f.family));
  const q = query.trim().toLowerCase();
  /* Capped at twenty. The catalog is two thousand families and a select of all of them is a list
     nobody scrolls — the search is the way through it, and a cap is what makes typing feel like it
     is doing something. */
  const shown = (catalog ?? []).filter((f) => !have.has(f.family) && (!q || f.family.toLowerCase().includes(q))).slice(0, 20);

  return (
    <div className="font-library" data-setting="font-library">
      {installed.length > 0 && (
        <ul className="font-installed">
          {installed.map((f) => (
            <li key={f.family}>
              {/* Set IN the family it names — the only honest preview of a typeface is the typeface. */}
              <span className="font-installed-name" style={{ fontFamily: `"${f.family}", var(--font-ui)` }}>{f.family}</span>
              <span className="font-installed-size">{Math.round(f.bytes / 1024)} KB</span>
              <button type="button" className="btn-quiet" aria-label={`Remove ${f.family}`}
                onClick={() => run(() => removeFont(f.family))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn-quiet font-library-toggle" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        {open ? "Close" : "Add a font from Google Fonts…"}
      </button>
      {open && (
        <div className="font-browser">
          <SearchField aria-label="Search Google Fonts"
            placeholder={catalog ? `Search ${catalog.length} families…` : "Loading the catalogue…"}
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {catalog === null ? <p className="env-empty">Fetching the list from Google…</p> : shown.length === 0 ? (
            <p className="env-empty">{q ? "No family matches that." : "Everything here is already installed."}</p>
          ) : (
            <ul className="font-results" ref={results}>
              {shown.map((f) => (
                <li key={f.family}>
                  <span className="font-result-name">{f.family}</span>
                  <span className="font-result-cat">{f.category}</span>
                  <button type="button" className="btn-quiet" disabled={busy !== null}
                    onClick={() => run(async () => {
                      setBusy(f.family);
                      try { await installFont(f.family); } finally { setBusy(null); }
                    })}>{busy === f.family ? "Downloading…" : "Add"}</button>
                </li>
              ))}
            </ul>
          )}
          {/* The one fact that is not obvious and that the whole design turns on. */}
          <p className="settings-hint">Realm downloads the files once and keeps them on this Mac. Nothing is fetched from Google afterwards.</p>
        </div>
      )}
    </div>
  );
}

/** The palette the konami sequence pays out, and the only one the grid ever withholds. */
const LOCKED_PALETTE: ThemeName = "phosphor";

/** One face's palette picker. A card is painted in the palette it names, in the face this row is
 *  for, off the same derivation the app applies — so what is on the card is what the window becomes.
 *  Only palettes with that face are offered: a palette that cannot dress a lit window has no honest
 *  card to show in the light row.
 *
 *  The cards and their disclosure, without a row around them: the live face is a row of the
 *  Appearance group and the other face is a disclosure inside one, and a `.settings-row` nested in a
 *  `.settings-row` would paint a second surface on top of the first.
 *
 *  `live` marks the face the window is wearing: its colours and its import are the ones a search
 *  lands on, since the other face's sit inside a disclosure of their own. */
function PaletteChoices({ face, selected, onSelect, live }:
  { face: Mode; selected: ThemeName; onSelect: (name: ThemeName) => void; live?: boolean }) {
  const konamiUnlocked = useApp((s) => s.konamiUnlocked);
  // Hidden rather than disabled: a locked card in the grid would advertise that something is missing
  // and turn the whole thing into a puzzle with a visible answer slot.
  /* `allThemes()` rather than `THEMES`: an imported VS Code theme is a palette like any other once
     it has been translated, and the grid is where you choose a palette. It is read through the store
     so the grid re-renders when one is imported — the registry itself is module state and would not
     notify anyone. */
  useApp((s) => s.customThemes);
  const offered = allThemes().filter((t) => themeModes(t.name).includes(face) && (t.name !== LOCKED_PALETTE || konamiUnlocked));
  const palette = offered.find((t) => t.name === selected) ?? THEMES[0]!;
  // The preview is of the palette AS EDITED, at the contrast in force — a preview of something other
  // than what the window will do is worse than no preview.
  const override = useApp((s) => s.themeOverrides[overrideKey(palette.name, face)]);
  const contrast = useApp((s) => s.contrast);
  return (
    <>
      <FoldedList items={offered} keyOf={(t) => t.name} chosen={selected} listClass="sp-themes"
        label={face === "light" ? "Light theme" : "Dark theme"}
        render={(t) => {
          const [page, , accent, string, ink] = themeSwatches(t.name, face);
          return (
            <label className="sp-th" data-selected={selected === t.name || undefined}>
              <input type="radio" name={`settings-palette-${face}`} value={t.name} checked={selected === t.name}
                onChange={() => onSelect(t.name)} />
              <span className="sw" style={{ background: page }}>
                <span className="dots" aria-hidden>{[accent, string].map((c, i) => <b key={i} style={{ background: c }} />)}</span>
                <span className="ln" style={{ background: ink }} aria-hidden />
              </span>
              <span className="nm">{t.label}</span>
            </label>
          );
        }} />
      <ImportedThemes face={face} selected={selected} live={live} />
      {/* The blurb, the code preview and the three seed fields are all answers to "what does this
          palette actually look like in use" — a question you ask once, while choosing, and never
          again. Open, they were two screens of chrome per face, on a tab whose other six settings
          are one row each. Behind one disclosure they are still a click away and no longer the
          shape of the page. */}
      <details className="theme-detail" data-setting={live ? "theme-colours" : undefined}>
        <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />{palette.label}: preview and colours</summary>
        <p className="settings-hint">{palette.blurb}{palette.credit ? ` ${palette.credit}.` : ""}</p>
        <CodePreview vars={facePalette(palette.name, face, override, contrast)} />
        <ThemeOverrideEditor name={palette.name} face={face} />
      </details>
    </>
  );
}

/** The three seeds that decide what a palette feels like — its paper, its text and its one hue.
 *  Edits go into the SEED and back through the same derivation a vendored palette goes through, so a
 *  moved background gets the surface ladder, the ink ramp and the contrast correction rather than a
 *  raw value written past all three. */
const OVERRIDE_FIELDS = [
  { role: "accent", label: "Accent" }, { role: "bg", label: "Background" }, { role: "ink", label: "Foreground" },
] as const;

function ThemeOverrideEditor({ name, face }: { name: ThemeName; face: Mode }) {
  const override = useApp((s) => s.themeOverrides[overrideKey(name, face)]);
  const contrast = useApp((s) => s.contrast);
  const setThemeOverride = useApp((s) => s.setThemeOverride);
  const resetThemeOverride = useApp((s) => s.resetThemeOverride);
  const run = useApp((s) => s.run);
  const [copied, setCopied] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const seed = faceSeed(name, face, override);
  // Measured at the contrast the app is actually running at, not at the default — the ramp's spread
  // is one of the things a tier's ratio depends on, and a warning computed against a setting the
  // user is not using would name the wrong roles.
  const misses = contrastMisses(seed, face, contrast, derivationFor(name));
  const label = THEMES.find((t) => t.name === name)?.label ?? name;

  return (
    <fieldset className="theme-overrides" aria-label={`${face === "light" ? "Light" : "Dark"} theme colours`}>
      {OVERRIDE_FIELDS.map(({ role, label }) => (
        <label key={role} className="theme-override">
          <span>{label}</span>
          <input type="color" aria-label={`${label} colour`} value={seed[role]}
            onChange={(e) => run(() => setThemeOverride(name, face, { [role]: e.target.value }))} />
          {/* Text as well as a swatch: a hex is a value you paste from somewhere else, and the OS
              colour picker cannot be typed into. Committed on blur/Enter rather than per keystroke —
              every prefix of a hex is a different colour, and "#f" would repaint the window red on
              the way to "#f92672". */}
          <input type="text" className="hex" aria-label={`${label} hex`} defaultValue={seed[role]} key={seed[role]}
            spellCheck={false} maxLength={7}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            onBlur={(e) => {
              const hex = e.target.value.trim();
              if (isHexColour(hex)) run(() => setThemeOverride(name, face, { [role]: hex }));
              else e.target.value = seed[role];
            }} />
        </label>
      ))}
      {isOverridden(override) && (
        <button type="button" className="btn-quiet" onClick={() => run(() => resetThemeOverride(name, face))}>
          Reset to {label}
        </button>
      )}
      {/* Copy emits the face AS EDITED, so what lands on the clipboard is what is on screen — the
          palette's own seeds under a set of overrides would be a theme the user was not looking at. */}
      <button type="button" className="btn-quiet"
        onClick={() => { void navigator.clipboard?.writeText(exportTheme(label, face, seed)); setCopied(true); }}>
        {copied ? "Copied" : "Copy theme"}
      </button>
      <button type="button" className="btn-quiet" aria-expanded={importing}
        onClick={() => { setImporting((o) => !o); setRejected(null); }}>Import</button>
      {importing && (
        // A paste box rather than a button that reads the clipboard: a rejection has to be shown
        // beside the thing that was rejected, and reaching for the clipboard on a click is a
        // permission prompt in exchange for one saved keystroke.
        <div className="theme-vsc">
          <textarea aria-label="Theme to import" spellCheck={false} rows={4}
            placeholder={`{ "realmTheme": 1, "name": …, "mode": "${face}", "seed": { … } }`}
            onChange={() => setRejected(null)} ref={paste} />
          <div className="theme-import-actions">
            <button type="button" className="btn" onClick={() => {
              const result = importTheme(paste.current?.value ?? "", face);
              if (!result.ok) { setRejected(result.reason); return; }
              setRejected(null); setImporting(false);
              run(() => setThemeOverride(name, face, { ...result.doc.seed }));
            }}>Apply</button>
            {rejected && <p className="settings-hint" data-tone="danger">{rejected}</p>}
          </div>
        </div>
      )}
      {/* Named, not corrected. The ground and the ink are the two seeds nothing lifts — moving them
          silently to clear a floor hands back a theme the user did not pick — and a hue that misses
          after its whole lift budget is one this ramp cannot carry. Either way the useful thing to
          show is which colour, and by how much. */}
      {misses.length > 0 && (
        <p className="settings-hint" data-tone="warn">
          {`Below the contrast Realm holds every palette to: ${misses.map((m) => `${m.role} ${m.ratio.toFixed(1)}:1 (needs ${m.floor}:1)`).join(", ")}.`}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Appearance: what the window looks like, and the faces it is set in.
 *
 * Grouped lists, not a form of stacked fields with a paragraph under each. A settings page is
 * scanned for the control you came for; every sentence between two rows is a sentence between every
 * visit and that control. What survives on screen is a label, its control, and the few lines that
 * say something the control cannot — an unavailable option's reason, a consequence that outlives the
 * click. The rest rides the control's own `title`.
 *
 * The first group has no heading: it is what the page is called, and a heading restating the page's
 * own name is the chrome every other page here dropped.
 */
export function AppearanceTab() {
  const themePref = useApp((s) => s.themePref);
  const setThemePref = useApp((s) => s.setThemePref);
  const themeNames = useApp((s) => s.themeNames);
  const themeOverrides = useApp((s) => s.themeOverrides);
  const setThemeName = useApp((s) => s.setThemeName);
  const contrast = useApp((s) => s.contrast);
  const setContrast = useApp((s) => s.setContrast);
  const fonts = useApp((s) => s.fonts);
  const groundAlpha = useApp((s) => s.groundAlpha);
  const setGroundAlpha = useApp((s) => s.setGroundAlpha);
  const paneAlpha = useApp((s) => s.paneAlpha);
  const setPaneAlpha = useApp((s) => s.setPaneAlpha);
  const background = useApp((s) => s.background);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const setReduceMotion = useApp((s) => s.setReduceMotion);
  const themeBubble = useApp((s) => s.themeBubble);
  const setThemeBubble = useApp((s) => s.setThemeBubble);
  const appIcon = useAppIcon();
  const run = useApp((s) => s.run);

  // The face on screen. Both slots are always editable — the point of two is that you set the one
  // you are not looking at — so this only decides which row is marked as the live one.
  const mode = useResolvedMode(themePref);
  const other: Mode = mode === "light" ? "dark" : "light";
  const [shownFace, setShownFace] = useState<Mode | null>(null);
  const face = shownFace ?? mode;
  const material = hasWindowMaterial();

  /** A row of the Window card: its label, then its control. */
  const caret = useApp((s) => s.caret);
  const sessionView = useApp((s) => s.sessionViewDefault);
  const setSessionViewDefault = useApp((s) => s.setSessionViewDefault);
  const terminalPrompter = useApp((s) => s.terminalPrompter);
  const setTerminalPrompter = useApp((s) => s.setTerminalPrompter);
  const agentViews = useApp((s) => s.agentViews);
  const setAgentViews = useApp((s) => s.setAgentViews);
  const agentViewsSend = useApp((s) => s.agentViewsSend !== false);
  const setAgentViewsSend = useApp((s) => s.setAgentViewsSend);
  const pictures = useApp((s) => s.chatPictures);
  const setChatPictures = useApp((s) => s.setChatPictures);
  const toolThumbnails = useApp((s) => s.toolThumbnails);
  const setToolThumbnails = useApp((s) => s.setToolThumbnails);
  const mine = useYourBackgrounds() ?? [];
  const sliderRow = (id: string, label: string, control: React.ReactNode) => (
    <div className="sp-row sp-set" data-setting={id}><div className="txt"><div className="lbl">{label}</div></div>{control}</div>
  );
  const tabs = <T extends string | boolean>(label: string, name: string, value: T, choices: readonly (readonly [T, string])[], set: (v: T) => Promise<unknown>, title?: string) => (
    <fieldset className="sp-seg" aria-label={label} title={title}>
      {choices.map(([v, text]) => (
        <label key={text} data-on={value === v || undefined}>
          <input type="radio" name={name} checked={value === v} onChange={() => run(() => set(v))} />
          {text}
        </label>
      ))}
    </fieldset>
  );
  const moreRow = (id: string, glyph: React.ReactNode, label: string, value: string | null, body: React.ReactNode) => (
    <details className="sp-more sp-row" data-setting={id || undefined}>
      <summary className="sp-set">{glyph}<div className="txt"><div className="lbl">{label}</div></div>{value && <span className="val">{value}</span>}<Icon name="chevronRight" size={16} className="go sp-go" /></summary>
      <div className="sp-more-body">{body}</div>
    </details>
  );

  return (
    <div className="form sp-appearance">
      <div className="sp-sec"><span className="t">Theme</span></div>
      <div className="sp-card sp-pad" data-setting="theme">
        {/* A card per choice, each showing the window it produces. "System" shows both faces because
            that is what choosing it means — the card cannot promise which one you will get. */}
        <fieldset className="sp-modes" aria-label="Theme">
          {THEME_CHOICES.map((t) => (
            <label key={t.pref} className="sp-mode" data-selected={themePref === t.pref || undefined}>
              <input type="radio" name="settings-theme" value={t.pref} checked={themePref === t.pref}
                onChange={() => run(() => setThemePref(t.pref))} />
              <span className="mini" data-split={t.pref === "system" || undefined}>
                {(t.pref === "system" ? (["light", "dark"] as const) : [t.pref as Mode]).map((f) => <MiniWindow key={f} face={f} />)}
              </span>
              <span className="lab">{t.label}<RadioMark on={themePref === t.pref} /></span>
            </label>
          ))}
        </fieldset>
        <div className="sp-divide" />
        {/* The face you are looking at is the one shown first. Both are drawn, and the one not chosen is
            hidden by the stylesheet, so each keeps its place in the page. `data-live` marks the face
            the window is wearing. */}
        <div className="sp-sub">
          <fieldset className="sp-seg" aria-label="Palette to choose">
            {([["dark", "Dark theme"], ["light", "Light theme"]] as const).map(([f, text]) => (
              <label key={f} data-on={face === f || undefined} data-setting={`palette-${f}`}>
                <input type="radio" name="settings-palette-face" checked={face === f} onChange={() => setShownFace(f)} />
                {text}
              </label>
            ))}
          </fieldset>
          <ImportThemeButton face={face} />
        </div>
        {([mode, other] as const).map((f) => (
          <div key={f} className="sp-face" data-off={f !== face || undefined} data-live={f === mode || undefined}>
            <PaletteChoices face={f} selected={themeNames[f]} live={f === mode}
              onSelect={(name) => run(() => setThemeName(f, name))} />
          </div>
        ))}
      </div>

      <div className="sp-sec"><span className="t">Background</span></div>
      <div className="sp-card sp-pad"><PicturePicker mode={mode} /></div>

      <div className="sp-sec"><span className="t">Window</span></div>
      <div className="sp-card group">
        {sliderRow("contrast", "Contrast", (
          <div className="slider-row" title="Adjusts the contrast of labels, metadata, fills, and borders.">
            <Slider aria-label="Contrast"
              min={CONTRAST_RANGE.min} max={CONTRAST_RANGE.max} step={1}
              value={contrast} onChange={(e) => run(() => setContrast(Number(e.target.value)))} />
            <span className="slider-value">{contrast}</span>
          </div>
        ))}
        <TranslucencyRow id="sidebar-translucency" label="Sidebar translucency" amount="Sidebar transparency"
          alpha={groundAlpha} range={GROUND_ALPHA_RANGE} fallback={DEFAULT_GROUND_ALPHA} material={material}
          onChange={(v) => run(() => setGroundAlpha(v))}
          title="How much of the desktop behind the window shows through the sidebar, all the way to none of the sidebar at all. Past the default its labels get harder to read over a bright or busy desktop. Realm also follows the system's Reduce Transparency setting: with it on the sidebar is opaque whatever this says, and your value comes back when you turn it off."
          /* Off macOS both controls are inert, and a disabled control with no reason beside it is
             the one case where the sentence has to stay on the page. Once, on the first of the two:
             the second is disabled for the same reason, directly under it. */
          why={material ? undefined : `${PLATFORM_NAMES[window.realm?.platform ?? ""] ?? "This platform"} has no window material — there is nothing behind the window to reveal. Both settings are kept and apply on a Mac.`} />
        {/* With the background Off the panes are solid whatever this says (other-02.css), so it goes. */}
        {background !== "off" && <TranslucencyRow id="pane-translucency" label="Pane translucency" amount="Pane transparency"
          alpha={paneAlpha} range={PANE_ALPHA_RANGE} fallback={DEFAULT_PANE_ALPHA} material={material}
          onChange={(v) => run(() => setPaneAlpha(v))}
          title="How much of the desktop behind the window shows through the panes, all the way to none of the pane at all. Realm starts at the see-through end; over a bright or busy desktop, move it toward opaque to keep text easy to read. Reduce Transparency makes the panes opaque as well." />}
        {sliderRow("your-messages", "Your messages", tabs("Your messages", "settings-your-messages", themeBubble,
          [[false, "See-through"], [true, "Theme colour"]], setThemeBubble, "See-through follows Pane translucency, and shows a picture kept as it is. Over a dithered background it is solid, so no dots show through. Theme colour keeps the theme's own bubble."))}
        <BackgroundMotionRow />
        {/* The app's one motion mechanism is the system's `prefers-reduced-motion`, and this is an
            answer to that same question rather than a second one: main has the window report the
            chosen value, so every rule and listener that already honours the Mac honours this. */}
        {sliderRow("reduce-motion", "Reduce motion", (
          <fieldset className="sp-seg" aria-label="Reduce motion"
            title="System follows the Mac's own Reduce Motion setting. On and Off decide it for Realm whatever the Mac says.">
            {MOTION_CHOICES.map((m) => (
              <label key={m.pref} data-on={reduceMotion === m.pref || undefined}>
                <input type="radio" name="settings-reduce-motion" value={m.pref} checked={reduceMotion === m.pref}
                  onChange={() => run(() => setReduceMotion(m.pref))} />
                {m.label}
              </label>
            ))}
          </fieldset>
        ))}
      </div>

      <div className="sp-sec"><span className="t">Sessions</span></div>
      <div className="sp-card group">
        <div className="sp-row sp-set" data-setting="session-view">
          <div className="txt"><div className="lbl">{SESSION_VIEW_COPY.label}</div><div className="cap">{SESSION_VIEW_COPY.detail}</div></div>
          {tabs(SESSION_VIEW_COPY.label, "settings-session-view", sessionView, SESSION_VIEWS.map((v) => [v, SESSION_VIEW_COPY.segments[v]] as const), setSessionViewDefault)}
        </div>
        {sessionView === "terminal" && <div className="sp-row sp-session-preview"><TerminalPreview /></div>}
        {/* Any session can be in Terminal view from its own menu, so this shows whatever the default. */}
        <div className="sp-row sp-set" data-setting="terminal-prompter">
          <div className="txt"><div className="lbl">{TERMINAL_PROMPTER_COPY.label}</div><div className="cap">{TERMINAL_PROMPTER_COPY.detail}</div></div>
          {tabs(TERMINAL_PROMPTER_COPY.label, "settings-terminal-prompter", terminalPrompter, TERMINAL_PROMPTERS.map((v) => [v, TERMINAL_PROMPTER_COPY.options[v]] as const), setTerminalPrompter)}
        </div>
        <div className="sp-row sp-set" data-setting="agent-views">
          <div className="txt"><div className="lbl">Views the agent makes</div><div className="cap">Small interactive views an agent writes in its reply, drawn where it put them. Off shows their code.</div></div>
          {tabs("Views the agent makes", "settings-agent-views", agentViews, [[true, "Drawn"], [false, "Code"]], setAgentViews)}
        </div>
        <div className="sp-row sp-set" data-setting="agent-views-send">
          <div className="txt"><div className="lbl">Views can send messages</div><div className="cap">A button you click in a view sends its text. Off, it fills the prompter.</div></div>
          {tabs("Views can send messages", "settings-agent-views-send", agentViewsSend, [[true, "On"], [false, "Off"]], setAgentViewsSend)}
        </div>
        <div className="sp-row sp-set" data-setting="chat-pictures">
          <div className="txt"><div className="lbl">{CHAT_PICTURES_COPY.label}</div><div className="cap">{CHAT_PICTURES_COPY.detail}</div></div>
          {tabs(CHAT_PICTURES_COPY.label, "settings-chat-pictures", pictures, CHAT_PICTURES.map((v) => [v, CHAT_PICTURES_COPY.options[v]] as const), setChatPictures)}
        </div>
        <div className="sp-row sp-set" data-setting="tool-thumbnails">
          <div className="txt"><div className="lbl">{TOOL_THUMBNAILS_COPY.label}</div><div className="cap">{TOOL_THUMBNAILS_COPY.detail}</div></div>
          <input type="checkbox" role="switch" className="switch" aria-label={TOOL_THUMBNAILS_COPY.label} checked={toolThumbnails}
            onChange={(e) => { const on = e.target.checked; run(() => setToolThumbnails(on)); }} />
        </div>
      </div>

      <div className="sp-sec"><span className="t">More</span></div>
      <div className="sp-card group">
        {/* Offered only where main can put it on a Dock. The sentence is the one fact the tiles cannot
            say: a running app can change its own Dock tile and nothing else, so the Finder keeps the
            bundle's icon (main/app-icon.ts). */}
        {canChooseAppIcon() && moreRow("app-icon", <img className="sp-app-icon" src={appIcon.icon.src} alt="" draggable={false} />, "App icon", null, (
          <div className="settings-row" data-stack>
            <div className="settings-row-main">
              <span className="settings-row-desc">Shown in the Dock while Realm is open. The Finder and Launchpad keep the standard icon.</span>
            </div>
            <AppIconPicker {...appIcon} />
          </div>
        ))}
        {moreRow("", <span className="sp-tile28"><Icon name="note02" size={16} /></span>, "Text", `${FONT_FACES.ui.find((f) => f.id === fonts.ui)?.label ?? fonts.ui} · ${fonts.uiSize} px`, <TextSettings />)}
        {moreRow("", <span className="sp-tile28"><Icon name="pointer" size={16} /></span>, "Cursor", `${caret.shape[0]!.toUpperCase()}${caret.shape.slice(1)} · ${caret.animation[0]!.toUpperCase()}${caret.animation.slice(1)}`, <CaretSettings />)}
        {moreRow("", <span className="sp-tile28"><Icon name="image" size={16} /></span>, "Your images", mine.length === 0 ? "None" : String(mine.length), <YourImages />)}
        {moreRow("", <span className="sp-tile28"><Icon name="info" size={16} /></span>, "Picture credits", null, <PictureCredits />)}
      </div>
    </div>
  );
}

/** The faces and sizes the text is set in: the rows the Text row of More opens. */
function TextSettings() {
  const fonts = useApp((s) => s.fonts);
  const setFonts = useApp((s) => s.setFonts);
  const run = useApp((s) => s.run);
  return (
    <>
      <div className="settings-group">
        <div className="settings-row" data-setting="ui-font">
          <div className="settings-row-main"><span className="settings-row-name">UI font</span></div>
          <div className="font-row">
            <FontSelect role="ui" value={fonts.ui} onPick={(id) => run(() => setFonts({ ui: id }))} />
            <select aria-label="UI font weight" value={fonts.uiWeight}
              onChange={(e) => run(() => setFonts({ uiWeight: e.target.value as FontWeight }))}>
              {FONT_WEIGHTS.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </select>
          </div>
        </div>
        <div className="settings-row" data-setting="ui-font-size">
          <div className="settings-row-main"><span className="settings-row-name">UI font size</span></div>
          {/* The size the body text is set at, every other size in proportion to it — what ⌘+ and ⌘−
              do to the text without what they do to the layout. They stay page zoom. */}
          <div className="slider-row" title="Every label, row and message, in proportion — the smallest labels stop at 11px. ⌘+ and ⌘− still zoom the whole window, layout and all.">
            <Slider aria-label="UI font size"
              min={UI_SIZE_RANGE.min} max={UI_SIZE_RANGE.max} step={1}
              value={fonts.uiSize} onChange={(e) => run(() => setFonts({ uiSize: Number(e.target.value) }))} />
            <span className="slider-value">{fonts.uiSize}px</span>
          </div>
        </div>
        <div className="settings-row" data-setting="content-font">
          <div className="settings-row-main"><span className="settings-row-name">Content font</span></div>
          <div className="font-row" title="Messages, rendered markdown and documents. Everything else stays in the UI font.">
            <FontSelect role="content" value={fonts.content} onPick={(id) => run(() => setFonts({ content: id }))} />
          </div>
        </div>
        <div className="settings-row" data-setting="line-height">
          <div className="settings-row-main"><span className="settings-row-name">Line height</span></div>
          {/* An OFFSET, not a value. Prose is 1.6, markdown 1.55 and a code block 1.65, and those
              three are a judgement about each surface — a control that set one number would flatten
              them and lose the reason a code block breathes more than a paragraph. The readout names
              the ratio prose lands on, because "+10" is a number about the control and 1.70 is a
              number about the text. */}
          <div className="slider-row" title="Moves the leading of messages, markdown and the prompter together, each from its own starting ratio. Code panes, terminals and diffs keep theirs — their line box is a grid the gutter is measured against.">
            <Slider aria-label="Line height"
              min={LEADING_RANGE.min} max={LEADING_RANGE.max} step={LEADING_RANGE.step}
              value={fonts.leading} onChange={(e) => run(() => setFonts({ leading: Number(e.target.value) }))} />
            <span className="slider-value">{(1.6 + fonts.leading / 100).toFixed(2)}</span>
          </div>
        </div>
        <div className="settings-row" data-setting="code-font">
          <div className="settings-row-main"><span className="settings-row-name">Code font</span></div>
          <div className="font-row" title="Code, diffs, terminals and keyboard hints. Open terminals change face with this setting.">
            <FontSelect role="code" value={fonts.code} onPick={(id) => run(() => setFonts({ code: id }))} />
          </div>
        </div>
        <div className="settings-row" data-setting="code-font-size">
          <div className="settings-row-main"><span className="settings-row-name">Code font size</span></div>
          <div className="slider-row" title="Everything set in the code font: code blocks, diffs, the editor, terminals and keyboard hints.">
            <Slider aria-label="Code font size"
              min={CODE_SIZE_RANGE.min} max={CODE_SIZE_RANGE.max} step={1}
              value={fonts.codeSize} onChange={(e) => run(() => setFonts({ codeSize: Number(e.target.value) }))} />
            <span className="slider-value">{fonts.codeSize}px</span>
          </div>
        </div>
      </div>
      {/* Kept on the page, where the rest of this page's prose went to a title: it explains a control
          that ISN'T there. The asymmetry is a fact about the stylesheet, not a judgement — every mono
          surface sets its font with the `font:` shorthand, which resets weight by definition, so a
          code weight would mean editing fifty-odd rules or hiding a weight inside a family name. */}
      <p className="settings-hint">Weight follows the app's own scale here.</p>
      <FontLibrary />
    </>
  );
}
