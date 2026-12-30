import { describe, expect, it, vi } from "vitest";
import { DEFAULT_KEYBINDINGS, KEY_COMMANDS, type Keybinding } from "@realm/contracts";
import type { MenuItemConstructorOptions } from "electron";
import { MENU_LAYOUT, acceleratorFor, appMenuTemplate, pageChords, shouldPageOwn } from "./app-menu";

const build = (over: Partial<Parameters<typeof appMenuTemplate>[0]> = {}) => {
  const send = vi.fn();
  const openExternal = vi.fn();
  const showAbout = vi.fn();
  const playIntro = vi.fn();
  const template = appMenuTemplate({ appName: "Realm", version: "2.6.3", rules: DEFAULT_KEYBINDINGS, send, openExternal, playIntro, showAbout, developer: false, darwin: true, ...over });
  return { template, send, openExternal, showAbout, playIntro };
};
/** Every item in the menu bar, depth first. */
const all = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? all(i.submenu) : [])]);
const find = (items: MenuItemConstructorOptions[], label: string) => all(items).find((i) => i.label === label);
const keyDown = (code: string, key: string, mods: { meta?: boolean; shift?: boolean; alt?: boolean; control?: boolean } = {}) =>
  ({ type: "keyDown" as const, code, key, meta: !!mods.meta, shift: !!mods.shift, alt: !!mods.alt, control: !!mods.control });

describe("the menu bar", () => {
  it("offers only commands the keybinding catalog has", () => {
    const ids = new Set(KEY_COMMANDS.map((c) => c.id));
    for (const r of Object.values(MENU_LAYOUT).flat()) if (r) expect(ids, r.command).toContain(r.command);
  });

  it("puts Settings… under the app's name with ⌘, beside it, as every Mac app does", () => {
    const { template } = build();
    const appMenu = template[0]!;
    expect(appMenu.label).toBe("Realm");
    const settings = (appMenu.submenu as MenuItemConstructorOptions[]).find((i) => i.label === "Settings…");
    expect(settings?.accelerator).toBe("Command+,");
  });

  /* Measured against Electron 45's real NSMenu for this template: a ⌘ key-down with no characters
     lands on About, flagged `triggeredByAccelerator`; a pick from the menu arrives with it false. */
  it("opens the About panel when About Realm is picked, and not when a keystroke lands on it", () => {
    const { template, showAbout } = build();
    const about = (template[0]!.submenu as MenuItemConstructorOptions[])[0]!;
    expect(about.label).toBe("About Realm");
    expect(all(template).some((i) => i.role === "about")).toBe(false);
    const click = about.click as (item: unknown, win: unknown, event: { triggeredByAccelerator?: boolean }) => void;
    click({}, undefined, { triggeredByAccelerator: true });
    expect(showAbout).not.toHaveBeenCalled();
    click({}, undefined, { triggeredByAccelerator: false });
    expect(showAbout).toHaveBeenCalledOnce();
  });

  /* THE mutant: a menu that hardcodes its shortcuts. A person who rebinds a command in Settings ▸ Keys
     would see the menu bar go on advertising a chord that now does something else. */
  it("shows the person's own shortcut, follows a rebinding, and shows none for an unbound command", () => {
    const rebound: Keybinding[] = [...DEFAULT_KEYBINDINGS, { key: "mod+alt+n", command: "session.new" }, { key: "mod+n", command: "" }];
    const { template } = build({ rules: rebound });
    expect(find(template, "New Session")?.accelerator).toBe("Command+Alt+N");
    const unbound: Keybinding[] = [...DEFAULT_KEYBINDINGS, { key: "mod+b", command: "" }];
    expect(find(build({ rules: unbound }).template, "Toggle Sidebar")).not.toHaveProperty("accelerator");
    expect(find(build().template, "Split Down")?.accelerator).toBe("Command+Shift+\\");
  });

  /* THE mutant: the row gone from File, which leaves New Window reachable only by a chord nobody can
     discover. */
  it("opens a new window from File on ⌘⇧N, and on Ctrl+Shift+N off a Mac", () => {
    const { template, send } = build();
    const file = template.find((m) => m.label === "File")!.submenu as MenuItemConstructorOptions[];
    expect(file[0]).toMatchObject({ label: "New Window", accelerator: "Command+Shift+N" });
    (file[0]!.click as () => void)();
    expect(send).toHaveBeenCalledWith("window.new");
    expect(find(build({ darwin: false }).template, "New Window")?.accelerator).toBe("Control+Shift+N");
    expect(find(template, "New Quick Chat")?.accelerator).toBe("Command+Alt+N");
  });

  it("runs a row's command in the renderer when clicked", () => {
    const { template, send } = build();
    (find(template, "Close Tab or Split")!.click as () => void)();
    expect(send).toHaveBeenCalledWith("pane.close");
  });

  /* ⌘R reloading the whole app was the default menu's gift to every user. */
  it("keeps Reload and Developer Tools for a development build only", () => {
    const roles = (t: MenuItemConstructorOptions[]) => all(t).map((i) => i.role).filter(Boolean);
    expect(roles(build().template)).not.toContain("reload");
    expect(roles(build().template)).not.toContain("toggleDevTools");
    expect(roles(build({ developer: true }).template)).toEqual(expect.arrayContaining(["reload", "toggleDevTools"]));
  });

  it("never binds ⌘W to the window — a tab or a split closes, the window keeps its red button", () => {
    const items = all(build().template);
    expect(items.map((i) => i.role)).not.toContain("close");
    expect(items.filter((i) => i.accelerator === "Command+W").map((i) => i.label)).toEqual(["Close Tab or Split"]);
  });

  it("files Find under Edit with the Mac's chords, and keeps the system's edit commands", () => {
    const { template, send } = build();
    const edit = template.find((m) => m.label === "Edit")!;
    const rows = edit.submenu as MenuItemConstructorOptions[];
    expect(rows.map((r) => r.role).filter(Boolean)).toEqual(expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll"]));
    const findRows = (rows.find((r) => r.label === "Find")!.submenu as MenuItemConstructorOptions[]).filter((r) => r.label);
    expect(findRows.map((r) => [r.label, r.accelerator])).toEqual([
      ["Find…", "Command+F"], ["Find Next", "Command+G"], ["Find Previous", "Command+Shift+G"], ["Use Selection for Find", "Command+E"],
    ]);
    (findRows[0]!.click as () => void)();
    expect(send).toHaveBeenCalledWith("find.open");
  });

  it("gives Help its search field and the window list its place", () => {
    const { template } = build();
    expect(template.some((m) => m.role === "help")).toBe(true);
    expect(template.some((m) => m.role === "window")).toBe(true);
  });

  it("opens the What's new sheet from Help, a catalog command the renderer runs", () => {
    const { template, send } = build();
    (find(template, "What's New")!.click as () => void)();
    expect(send).toHaveBeenCalledWith("app.whatsNew");
    expect(KEY_COMMANDS.map((c) => c.id)).toContain("app.whatsNew");
  });

  it("plays the intro again from Help, in main, over the window in front", () => {
    const { template, playIntro, send } = build();
    (find(template, "Play the Intro")!.click as () => void)();
    expect(playIntro).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("opens Realm's repository from Help: a bug report with the version filled in, an idea, and the page itself", () => {
    const { template, openExternal } = build();
    const help = template.find((m) => m.role === "help")!.submenu as MenuItemConstructorOptions[];
    expect(help.map((i) => i.label ?? i.type)).toEqual([
      "Realm Website", "What's New", "Play the Intro", "separator", "Report a Bug", "Request a Feature", "separator", "Star Realm on GitHub", "Realm on GitHub",
    ]);
    const opened = (label: string) => { openExternal.mockClear(); (find(template, label)!.click as () => void)(); return openExternal.mock.calls[0]?.[0]; };
    expect(opened("Report a Bug")).toBe("https://github.com/31Carlton7/realm/issues/new?template=bug.yml&version=2.6.3");
    expect(opened("Request a Feature")).toBe("https://github.com/31Carlton7/realm/issues/new?template=feature.yml");
    expect(opened("Star Realm on GitHub")).toBe("https://github.com/31Carlton7/realm");
    expect(opened("Realm on GitHub")).toBe("https://github.com/31Carlton7/realm");
  });
});

describe("whose keystroke is it", () => {
  const owned = pageChords(DEFAULT_KEYBINDINGS);

  /* THE mutant this kills is the reason the routing exists: a menu accelerator firing first, so ⌘B in
     a rich field toggles the sidebar instead of making bold. */
  it("hands the app's own chords to the page, and leaves the system's to the menu", () => {
    expect(shouldPageOwn(keyDown("KeyB", "b", { meta: true }), owned, "darwin")).toBe(true);
    expect(shouldPageOwn(keyDown("KeyW", "w", { meta: true }), owned, "darwin")).toBe(true);
    expect(shouldPageOwn(keyDown("Comma", ",", { meta: true }), owned, "darwin")).toBe(true);
    // A shifted chord is matched by its physical key, whatever character the layout reports.
    expect(shouldPageOwn(keyDown("Backslash", "|", { meta: true, shift: true }), owned, "darwin")).toBe(true);
    for (const [code, key] of [["KeyC", "c"], ["KeyV", "v"], ["KeyZ", "z"], ["KeyQ", "q"], ["KeyH", "h"], ["KeyM", "m"]])
      expect(shouldPageOwn(keyDown(code!, key!, { meta: true }), owned, "darwin"), key).toBe(false);
    expect(shouldPageOwn({ ...keyDown("KeyB", "b", { meta: true }), type: "keyUp" }, owned, "darwin")).toBe(false);
  });

  it("on Linux and Windows, hands the page the same chords held with Ctrl", () => {
    expect(shouldPageOwn(keyDown("KeyB", "b", { control: true }), owned, "win32")).toBe(true);
    expect(shouldPageOwn(keyDown("KeyB", "b", { meta: true }), owned, "linux")).toBe(false);
    expect(shouldPageOwn(keyDown("KeyC", "c", { control: true }), owned, "win32")).toBe(false);
  });

  /* The file's own precedence: the last rule for a chord wins. THE mutant is claiming any chord any
     rule ever bound, which keeps a key the person explicitly freed away from the menu forever. */
  it("frees a chord the person unbound, and keeps one a later rule binds again", () => {
    expect(pageChords([...DEFAULT_KEYBINDINGS, { key: "mod+b", command: "" }]).has("mod+b")).toBe(false);
    expect(pageChords([{ key: "mod+b", command: "" }, { key: "mod+b", command: "sidebar.toggle" }]).has("mod+b")).toBe(true);
    // A conditional unbinding frees the key only in its context, so the page still needs it elsewhere.
    expect(pageChords([...DEFAULT_KEYBINDINGS, { key: "mod+b", command: "", when: "inputFocus" }]).has("mod+b")).toBe(true);
  });
});

describe("accelerators", () => {
  it("spell each canonical chord the way the menu bar prints it", () => {
    expect(acceleratorFor("mod+,")).toBe("Command+,");
    expect(acceleratorFor("mod+shift+\\")).toBe("Command+Shift+\\");
    expect(acceleratorFor("ctrl+shift+tab")).toBe("Control+Shift+Tab");
    expect(acceleratorFor("mod+alt+left")).toBe("Command+Alt+Left");
    expect(acceleratorFor("escape")).toBe("Escape");
    expect(acceleratorFor("mod+shift+enter")).toBe("Command+Shift+Return");
    expect(acceleratorFor("not a chord")).toBeUndefined();
  });
  it("hold mod with Control on Linux and Windows, and ctrl with Super", () => {
    expect(acceleratorFor("mod+shift+\\", false)).toBe("Control+Shift+\\");
    expect(acceleratorFor("ctrl+shift+tab", false)).toBe("Super+Shift+Tab");
  });
});
