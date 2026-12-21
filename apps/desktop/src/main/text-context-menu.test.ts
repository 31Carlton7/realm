import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ clipboard: {}, Menu: {}, shell: {} }));
const { textMenuTemplate } = await import("./text-context-menu");

const base = {
  x: 0, y: 0, isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [] as string[], linkURL: "",
  mediaType: "none" as const,
  editFlags: { canUndo: false, canRedo: false, canCut: false, canCopy: false, canPaste: false, canDelete: false, canSelectAll: false, canEditRichly: false },
};
const act = () => ({ replaceMisspelling: vi.fn(), learnSpelling: vi.fn(), lookUp: vi.fn(), openLink: vi.fn(), copyLink: vi.fn(), copyImageAt: vi.fn() });
const shape = (t: ReturnType<typeof textMenuTemplate>) => t?.map((i) => i.type === "separator" ? "—" : (i.label ?? i.role));

describe("the text context menu", () => {
  it("offers nothing for a right-click on nothing, rather than a menu of disabled rows", () => {
    expect(textMenuTemplate(base, act())).toBeNull();
  });

  it("leads with spelling guesses in a field, then the edit commands, Cocoa's order", () => {
    const a = act();
    const t = textMenuTemplate({ ...base, isEditable: true, misspelledWord: "recieve", dictionarySuggestions: ["receive", "relieve"],
      editFlags: { ...base.editFlags, canPaste: true, canSelectAll: true } }, a);
    expect(shape(t)).toEqual(["receive", "relieve", "Learn Spelling", "—", "cut", "copy", "paste", "—", "selectAll"]);
    (t![0]!.click as () => void)();
    expect(a.replaceMisspelling).toHaveBeenCalledWith("receive");
    // Cut and Copy are there but say they cannot run — the field has nothing selected.
    expect(t!.find((i) => i.role === "cut")!.enabled).toBe(false);
    expect(t!.find((i) => i.role === "paste")!.enabled).toBe(true);
  });

  it("says when it has no guess instead of dropping the spelling group", () => {
    const t = textMenuTemplate({ ...base, isEditable: true, misspelledWord: "xqzv" }, act());
    expect(shape(t)!.slice(0, 2)).toEqual(["No Guesses Found", "Learn Spelling"]);
  });

  it("gives a transcript selection Look Up and Copy, and names what it will look up", () => {
    const t = textMenuTemplate({ ...base, selectionText: "  an unusually long phrase to define  " }, act());
    expect(shape(t)).toEqual(["Look Up “an unusually long…”", "—", "copy"]);
  });

  it("offers no Look Up where there is no dictionary panel (Linux, Windows)", () => {
    const { lookUp: _none, ...offMac } = act();
    const t = textMenuTemplate({ ...base, selectionText: "a phrase" }, offMac);
    expect(shape(t)).toEqual(["copy"]);
  });

  it("offers a link's two actions, and only for a scheme the OS should open", () => {
    const a = act();
    const t = textMenuTemplate({ ...base, linkURL: "https://realm.computer" }, a);
    expect(shape(t)).toEqual(["Open Link in Default Browser", "Copy Link"]);
    (t![1]!.click as () => void)();
    expect(a.copyLink).toHaveBeenCalledWith("https://realm.computer");
    expect(textMenuTemplate({ ...base, linkURL: "javascript:alert(1)" }, act())).toBeNull();
  });

  it("offers a Realm window's web link a Realm Browser tab too, the chosen browser first", () => {
    const open = vi.fn();
    const a = act();
    const asDefault = textMenuTemplate({ ...base, linkURL: "https://realm.computer" }, { ...a, realmBrowser: { open, linksOpenIn: "default" } });
    expect(shape(asDefault)).toEqual(["Open Link in Default Browser", "Open Link in Realm Browser", "Copy Link"]);
    (asDefault![1]!.click as () => void)();
    expect(open).toHaveBeenCalledWith("https://realm.computer");
    (asDefault![0]!.click as () => void)();
    expect(a.openLink).toHaveBeenCalledWith("https://realm.computer");

    const asRealm = textMenuTemplate({ ...base, linkURL: "http://localhost:3000/" }, { ...act(), realmBrowser: { open, linksOpenIn: "realm" } });
    expect(shape(asRealm)).toEqual(["Open Link in Realm Browser", "Open Link in Default Browser", "Copy Link"]);
  });

  it("offers a web link an incognito tab where one can open, after the other ways to open it", () => {
    const openIncognito = vi.fn();
    const t = textMenuTemplate({ ...base, linkURL: "https://realm.computer/a" }, { ...act(), openIncognito });
    expect(shape(t)).toEqual(["Open Link in Default Browser", "Open Link in Incognito Tab", "Copy Link"]);
    (t![1]!.click as () => void)();
    expect(openIncognito).toHaveBeenCalledWith("https://realm.computer/a");
    expect(shape(textMenuTemplate({ ...base, linkURL: "mailto:a@b.co" }, { ...act(), openIncognito }))).not.toContain("Open Link in Incognito Tab");
  });

  it("keeps a mail link to the OS alone, since a browser tab cannot open one", () => {
    const t = textMenuTemplate({ ...base, linkURL: "mailto:a@b.co" }, { ...act(), realmBrowser: { open: vi.fn(), linksOpenIn: "realm" } });
    expect(shape(t)).toEqual(["Open Link in Default Browser", "Copy Link"]);
  });

  it("gives a web page Back, Forward and Reload where nothing more specific is under the pointer", () => {
    const nav = { canGoBack: true, canGoForward: false, back: vi.fn(), forward: vi.fn(), reload: vi.fn() };
    const t = textMenuTemplate(base, { ...act(), navigation: nav });
    expect(shape(t)).toEqual(["Back", "Forward", "Reload"]);
    expect(t![1]!.enabled).toBe(false);
    // …and not over a selection, where the page's own words are what the click was about.
    expect(shape(textMenuTemplate({ ...base, selectionText: "x" }, { ...act(), navigation: nav }))).not.toContain("Back");
  });

  it("ends a page's menu in Inspect Element on every right-click, aimed at the point that was clicked", () => {
    const inspect = vi.fn();
    const nav = { canGoBack: false, canGoForward: false, back: vi.fn(), forward: vi.fn(), reload: vi.fn() };
    const t = textMenuTemplate({ ...base, x: 40, y: 72 }, { ...act(), navigation: nav, inspect });
    expect(shape(t)).toEqual(["Back", "Forward", "Reload", "—", "Inspect Element"]);
    (t!.at(-1)!.click as () => void)();
    expect(inspect).toHaveBeenCalledWith(40, 72);
    expect(shape(textMenuTemplate({ ...base, selectionText: "x" }, { ...act(), inspect }))).toEqual(["Look Up “x”", "—", "copy", "—", "Inspect Element"]);
    // Realm's own text menus have no DevTools to open.
    expect(textMenuTemplate(base, act())).toBeNull();
  });
});
