import type { Input, MenuItemConstructorOptions } from "electron";
import { FEATURE_REQUEST_URL, REALM_REPO_URL, bugReportUrl, chordFromEvent, chordsForCommand, normalizeKeyChord, parseKeyChord, type Keybinding } from "@realm/contracts";

/**
 * The menu bar.
 *
 * A Mac user reaches for the menu bar without thinking: Settings… under the app's name with ⌘, beside
 * it, File ▸ New, a View menu that names what it shows, a Window menu that lists the window, a Help
 * menu with its search field. Electron's default gave none of that, and gave Reload and Developer
 * Tools to every user instead — ⌘R reloaded the whole app.
 *
 * Every app item is a command from the keybinding catalog (`KEY_COMMANDS`), and the shortcut it shows
 * is whatever the person's own keybindings currently resolve that command to (`chordsForCommand`), so
 * a rebinding in Settings ▸ Keys is a rebinding in the menu bar too. A CLICK sends the command id to
 * the renderer, which runs the same runner the keystroke does.
 *
 * The keystroke itself never goes through the menu. A menu accelerator fires BEFORE the page sees the
 * key — on macOS `registerAccelerator: false` does not stop it — and would walk straight past the
 * keybinding layer's `when` clauses: ⌘B would toggle the sidebar from inside a rich field instead of
 * making bold. So every chord the person's rules bind belongs to the page (`shouldPageOwn`, asked per
 * keystroke from `before-input-event`), and the menu keeps only the system's own: copy, paste, undo,
 * quit, hide, minimize, full screen.
 */

/** A menu row for a catalog command, with the title-case label a menu bar uses. */
type CommandRow = { command: string; label: string };
const row = (command: string, label: string): CommandRow => ({ command, label });

/** Which catalog commands the menu bar offers, and where. Each id must be in `KEY_COMMANDS` with a
 *  runner in the renderer — `app-menu.test.ts` holds both. */
export const MENU_LAYOUT = {
  app: [row("settings.open", "Settings…")],
  file: [
    row("window.new", "New Window"),
    null,
    row("session.new", "New Session"), row("session.quickChat", "New Quick Chat"),
    row("terminal.new", "New Terminal"), row("browser.new", "New Browser"),
    null,
    row("session.attachFiles", "Attach Files…"),
    null,
    // A tab or a split, never the window and never a session alone: closing leaves the object
    // behind it (design.md), a session is left from the sidebar, and the window's own close is its
    // red button.
    row("pane.close", "Close Tab or Split"),
  ],
  view: [
    row("sidebar.toggle", "Toggle Sidebar"), row("palette.toggle", "Command Palette…"), row("spaces.toggle", "All Spaces"),
    null,
    row("pane.toggleFocus", "Focus Pane"), row("terminal.toggle", "Show Terminal"), row("diff.open", "Show Changes"),
    row("documents.open", "Documents"), row("activity.open", "MCP Activity"),
  ],
  // Edit ▸ Find, as every Mac app files it. The rest of Edit is the system's own commands.
  find: [
    row("find.open", "Find…"), row("find.next", "Find Next"), row("find.previous", "Find Previous"),
    null,
    row("find.useSelection", "Use Selection for Find"),
  ],
  go: [
    // Where the WINDOW has been, rooms included (Plan 26 W4) — then the focused pane's own trail.
    row("window.back", "Go Back"), row("window.forward", "Go Forward"),
    null,
    row("pane.navBack", "Back"), row("pane.navForward", "Forward"),
    null,
    row("space.previous", "Previous Space"), row("space.next", "Next Space"),
    null,
    row("palette.files", "Open File…"), row("palette.grep", "Find in Files…"),
  ],
  window: [row("pane.splitRight", "Split Right"), row("pane.splitDown", "Split Down")],
} satisfies Record<string, readonly (CommandRow | null)[]>;

/** A canonical chord (`mod+shift+\`) as an Electron accelerator (`Command+Shift+\`), or undefined
 *  for a key the menu bar cannot print. */
const ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  escape: "Escape", enter: "Return", tab: "Tab", space: "Space", backspace: "Backspace", delete: "Delete",
  up: "Up", down: "Down", left: "Left", right: "Right", home: "Home", end: "End",
  pageup: "PageUp", pagedown: "PageDown", "+": "Plus",
};
export function acceleratorFor(chord: string, darwin = true): string | undefined {
  const c = parseKeyChord(chord);
  if (!c) return undefined;
  const key = ACCELERATOR_KEYS[c.key] ?? (/^f\d+$/.test(c.key) ? c.key.toUpperCase() : c.key.length === 1 ? c.key.toUpperCase() : undefined);
  if (!key) return undefined;
  // Off a Mac `mod` is Ctrl and `ctrl` the Super key (key-event.ts).
  return [c.mod && (darwin ? "Command" : "Control"), c.ctrl && (darwin ? "Control" : "Super"), c.alt && "Alt", c.shift && "Shift", key].filter(Boolean).join("+");
}

/**
 * Every chord the person's rules bind to something, under the file's own precedence: the LAST rule
 * for a chord wins. An unconditional unbinding (`command: ""`, no `when`) frees the key — the person
 * asked for it back, for the menu or for the page's own editor — and earlier rules for it no longer
 * count. A conditional rule claims the chord, since in some context the page needs it.
 */
export function pageChords(rules: readonly Keybinding[]): Set<string> {
  const owned = new Set<string>();
  const settled = new Set<string>();
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i]!;
    const chord = normalizeKeyChord(r.key);
    if (!chord || settled.has(chord)) continue;
    const conditional = r.when !== undefined && r.when.trim() !== "";
    if (r.command !== "") { owned.add(chord); settled.add(chord); }
    else if (!conditional) settled.add(chord);
  }
  return owned;
}

/** Whether a keystroke belongs to the page rather than to the menu bar. */
export function shouldPageOwn(input: Pick<Input, "type" | "key" | "code" | "meta" | "shift" | "alt" | "control">, owned: Set<string>, platform: string = process.platform): boolean {
  if (input.type !== "keyDown") return false;
  const chord = chordFromEvent({ key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift }, platform);
  return chord !== null && owned.has(chord);
}

export type MenuDeps = {
  appName: string;
  /** The running version, which Report a Bug fills in on the form. */
  version: string;
  /** The person's keybindings, as the renderer last reported them (the shipped table until then). */
  rules: readonly Keybinding[];
  /** Run a catalog command in the focused window's renderer. */
  send: (command: string) => void;
  openExternal: (url: string) => void;
  /** Help ▸ Play the Intro: the opening again, over the window in front (first-launch.ts). */
  playIntro: () => void;
  showAbout: () => void;
  /** Reload and Developer Tools, for a build someone is working on. */
  developer: boolean;
  darwin: boolean;
};

export const WEBSITE_URL = "https://realm.computer";
export const CHANGELOG_URL = "https://realm.computer/changelog";

export function appMenuTemplate({ appName, version, rules, send, openExternal, playIntro, showAbout, developer, darwin }: MenuDeps): MenuItemConstructorOptions[] {
  const sep: MenuItemConstructorOptions = { type: "separator" };
  const items = (rows: readonly (CommandRow | null)[]): MenuItemConstructorOptions[] => rows.map((r) => {
    if (r === null) return sep;
    const chord = chordsForCommand(rules, r.command)[0];
    const accelerator = chord ? acceleratorFor(chord, darwin) : undefined;
    return { label: r.label, ...(accelerator ? { accelerator } : {}), click: () => send(r.command) };
  });
  return [
    ...(darwin ? [{
      label: appName,
      submenu: [
        // Not `role: "about"`. About has no shortcut, and AppKit matches a ⌘ key-down that carries no
        // characters (a modifier sent as a key event, a key the layout maps to nothing) against the
        // first menu row with an empty key equivalent: this one. With no Realm window key, that
        // keystroke reaches the menu and the panel opened by itself (#321). Only a pick opens it.
        { label: `About ${appName}`, click: (_item, _window, event) => { if (!event.triggeredByAccelerator) showAbout(); } }, sep,
        ...items(MENU_LAYOUT.app), sep,
        { role: "services" }, sep,
        { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, sep,
        { role: "quit" },
      ],
    } satisfies MenuItemConstructorOptions] : []),
    { label: "File", submenu: [...items(MENU_LAYOUT.file), ...(darwin ? [] : [sep, { role: "quit" } satisfies MenuItemConstructorOptions])] },
    {
      // The rows `role: "editMenu"` gives a Mac app, with Find added where AppKit puts it.
      label: "Edit",
      submenu: [
        { role: "undo" }, { role: "redo" }, sep,
        { role: "cut" }, { role: "copy" }, { role: "paste" },
        ...(darwin ? [{ role: "pasteAndMatchStyle" } satisfies MenuItemConstructorOptions] : []), { role: "delete" },
        { role: "selectAll" }, sep,
        { label: "Find", submenu: items(MENU_LAYOUT.find) },
        ...(darwin ? [sep, { label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] }] satisfies MenuItemConstructorOptions[] : []),
      ],
    },
    {
      label: "View",
      submenu: [
        ...items(MENU_LAYOUT.view), sep,
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, sep,
        { role: "togglefullscreen" },
        ...(developer ? [sep, { label: "Developer", submenu: [
          { role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" },
        ] } satisfies MenuItemConstructorOptions] : []),
      ],
    },
    { label: "Go", submenu: items(MENU_LAYOUT.go) },
    {
      // A submenu under the plain `window` role, not `role: "windowMenu"`: this is what lets macOS
      // append the window list below these rows itself.
      role: "window",
      submenu: [
        { role: "minimize" }, { role: "zoom" }, sep,
        ...items(MENU_LAYOUT.window),
        ...(darwin ? [sep, { role: "front" } satisfies MenuItemConstructorOptions] : []),
      ],
    },
    {
      // `role: "help"` is what gets the Help menu its search field on macOS.
      role: "help",
      submenu: [
        { label: `${appName} Website`, click: () => openExternal(WEBSITE_URL) },
        // The sheet, which carries this version's notes and the link to the rest (whats-new.ts).
        { label: "What's New", click: () => send("app.whatsNew") },
        { label: "Play the Intro", click: () => playIntro() },
        sep,
        { label: "Report a Bug", click: () => openExternal(bugReportUrl(version)) },
        { label: "Request a Feature", click: () => openExternal(FEATURE_REQUEST_URL) },
        sep,
        // The repository's own page is where its Star button is: GitHub has no link that stars.
        { label: "Star Realm on GitHub", click: () => openExternal(REALM_REPO_URL) },
        { label: "Realm on GitHub", click: () => openExternal(REALM_REPO_URL) },
      ],
    },
  ];
}
