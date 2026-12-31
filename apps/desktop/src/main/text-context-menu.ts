import { clipboard, Menu, shell, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from "electron";
import type { LinksOpenIn } from "@realm/contracts";
import { isWebLink } from "./link-open";

/** The slice of Chromium's context-menu params the menu is built from. */
export type TextMenuParams = Pick<ContextMenuParams,
  "x" | "y" | "isEditable" | "selectionText" | "misspelledWord" | "dictionarySuggestions" | "linkURL" | "mediaType" | "editFlags">;

export type TextMenuActions = {
  replaceMisspelling(word: string): void;
  learnSpelling(word: string): void;
  /** The Mac's dictionary panel; absent elsewhere, where there is no Look Up to offer. */
  lookUp?(): void;
  openLink(url: string): void;
  copyLink(url: string): void;
  copyImageAt(x: number, y: number): void;
  /** Present for a Realm window, where a web link can also open in a Realm Browser tab. `linksOpenIn`
   *  is Settings ▸ General ▸ Links, whose choice the menu lists first. */
  realmBrowser?: { open(url: string): void; linksOpenIn: LinksOpenIn };
  /** Present where a web link can open in a new incognito tab: a browser pane's page, a Realm window. */
  openIncognito?(url: string): void;
  /** Present for a web page (a browser pane), where right-clicking empty page is how you go back. */
  navigation?: { canGoBack: boolean; canGoForward: boolean; back(): void; forward(): void; reload(): void };
  /** Present for a browser pane's page: opens its DevTools on the element under the pointer. */
  inspect?(x: number, y: number): void;
};

const MAX_GUESSES = 5;
const LOOKUP_CHARS = 24;

/**
 * The menu a right-click gets in text, the way every Cocoa text view builds it: spelling guesses
 * first when the word under the pointer is misspelled, then Look Up, then the link or image under
 * the pointer, then the edit commands. Electron ships none of this — a page with no `contextmenu`
 * handler gets no menu at all, so right-clicking a misspelling in the prompter, or a selection in the
 * transcript, did nothing. Returns null when there is nothing to offer, so an empty right-click stays
 * empty rather than opening a menu of disabled rows.
 *
 * The edit rows are ROLES, so they act on whatever webContents has focus — the page the menu is for.
 */
export function textMenuTemplate(p: TextMenuParams, act: TextMenuActions): MenuItemConstructorOptions[] | null {
  const groups: MenuItemConstructorOptions[][] = [];
  const selection = p.selectionText.trim();

  if (p.isEditable && p.misspelledWord) {
    const guesses = p.dictionarySuggestions.slice(0, MAX_GUESSES);
    groups.push([
      ...(guesses.length > 0
        ? guesses.map((g): MenuItemConstructorOptions => ({ label: g, click: () => act.replaceMisspelling(g) }))
        : [{ label: "No Guesses Found", enabled: false }]),
      { label: "Learn Spelling", click: () => act.learnSpelling(p.misspelledWord) },
    ]);
  }
  if (selection && act.lookUp) {
    // Cut back to a whole word, so the row never names half of one.
    const cut = selection.slice(0, LOOKUP_CHARS - 1);
    const shown = selection.length > LOOKUP_CHARS ? `${cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut}…` : selection;
    const lookUp = act.lookUp;
    groups.push([{ label: `Look Up “${shown}”`, click: () => lookUp() }]);
  }
  if (/^(https?|mailto):/i.test(p.linkURL)) {
    const inDefault: MenuItemConstructorOptions = { label: "Open Link in Default Browser", click: () => act.openLink(p.linkURL) };
    const realm = act.realmBrowser;
    const opens = realm && isWebLink(p.linkURL)
      ? [inDefault, { label: "Open Link in Realm Browser", click: () => realm.open(p.linkURL) }]
      : [inDefault];
    if (realm?.linksOpenIn === "realm") opens.reverse();
    const incognito = act.openIncognito;
    if (incognito && isWebLink(p.linkURL)) opens.push({ label: "Open Link in Incognito Tab", click: () => incognito(p.linkURL) });
    groups.push([...opens, { label: "Copy Link", click: () => act.copyLink(p.linkURL) }]);
  }
  if (p.mediaType === "image") groups.push([{ label: "Copy Image", click: () => act.copyImageAt(p.x, p.y) }]);
  if (p.isEditable) {
    groups.push([
      { role: "cut", enabled: p.editFlags.canCut },
      { role: "copy", enabled: p.editFlags.canCopy },
      { role: "paste", enabled: p.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: p.editFlags.canSelectAll },
    ]);
  } else if (selection) {
    groups.push([{ role: "copy" }]);
  }
  if (groups.length === 0 && act.navigation) {
    const nav = act.navigation;
    groups.push([
      { label: "Back", enabled: nav.canGoBack, click: () => nav.back() },
      { label: "Forward", enabled: nav.canGoForward, click: () => nav.forward() },
      { label: "Reload", click: () => nav.reload() },
    ]);
  }
  // Last, on every right-click, as in Chrome and Safari: the page's own menu always ends in it.
  if (act.inspect) {
    const inspect = act.inspect;
    groups.push([{ label: "Inspect Element", click: () => inspect(p.x, p.y) }]);
  }
  if (groups.length === 0) return null;
  return groups.flatMap((g, i) => (i === 0 ? g : [{ type: "separator" as const }, ...g]));
}

/** Give a webContents the text menu. `page` marks a browser pane, which adds Back/Forward/Reload
 *  for a right-click on nothing in particular, as every browser does. `realmBrowser` is a Realm
 *  window's, read at each right-click so the menu follows the setting as it changes. */
export function attachTextContextMenu(wc: WebContents, { page = false, realmBrowser, openIncognito, inspect, byPerson }: {
  page?: boolean; realmBrowser?: () => NonNullable<TextMenuActions["realmBrowser"]>; openIncognito?: (url: string) => void; inspect?: (x: number, y: number) => void;
  /** Whether the right-click was the person's. One that was not opens no menu. */
  byPerson?: () => boolean;
} = {}): void {
  wc.on("context-menu", (_e, params) => {
    if (byPerson && !byPerson()) return;
    const template = textMenuTemplate(params, {
      replaceMisspelling: (w) => wc.replaceMisspelling(w),
      learnSpelling: (w) => wc.session.addWordToSpellCheckerDictionary(w),
      ...(process.platform === "darwin" ? { lookUp: () => wc.showDefinitionForSelection() } : {}),
      openLink: (url) => void shell.openExternal(url),
      copyLink: (url) => void clipboard.writeText(url),
      copyImageAt: (x, y) => wc.copyImageAt(x, y),
      ...(realmBrowser ? { realmBrowser: realmBrowser() } : {}),
      ...(openIncognito ? { openIncognito } : {}),
      ...(page ? {
        navigation: {
          canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward(),
          back: () => wc.navigationHistory.goBack(), forward: () => wc.navigationHistory.goForward(), reload: () => wc.reload(),
        },
      } : {}),
      ...(inspect ? { inspect } : {}),
    });
    if (template) Menu.buildFromTemplate(template).popup();
  });
}
