import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { LibraryFileSchema } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { fillInstances } from "./card-page";
import { attribute, tokensCss, type LibraryRoots } from "./library";

/** The Realm Web kit as it ships (`apps/server/libraries/web`), read whole. */
const SHIPPED = join(__dirname, "..", "..", "libraries");
const KIT = join(SHIPPED, "web");
const SCREENS = join(__dirname, "fixtures", "web-kit.board", "cards");

const library = LibraryFileSchema.parse(JSON.parse(readFileSync(join(KIT, "library.json"), "utf8")));
const styles = readFileSync(join(KIT, "styles.css"), "utf8");
const tokens = tokensCss(JSON.parse(readFileSync(join(KIT, "tokens.json"), "utf8")));
const bodies = new Map(library.components.flatMap((c) => c.variants.map((v) => [v.file, readFileSync(join(KIT, v.file), "utf8")] as const)));

type Element = DefaultTreeAdapterTypes.Element;
const elements = (node: DefaultTreeAdapterTypes.ParentNode): Element[] =>
  node.childNodes.filter((n): n is Element => "tagName" in n).flatMap((el) => [el, ...elements(el)]);

const roots = (): LibraryRoots => ({ board: tempDir("web-kit-"), userImport: new Set(), imported: null, shipped: SHIPPED });
const draw = (html: string) => fillInstances(html, roots());

describe("the Realm Web kit", () => {
  it("is a library under its own id, with its stylesheet and tokens", () => {
    expect(library.id).toBe("web");
    expect(library.license.id).toBe("MIT");
    expect(existsSync(join(KIT, library.styles!))).toBe(true);
    expect(tokens).toContain("--color-accent:");
    expect(tokens).toContain('[data-mode="dark"]');
  });

  it("has a body for every variant, and every combination of every axis", () => {
    for (const component of library.components) {
      const combos = Object.values(component.properties).reduce((n, values) => n * values.length, 1);
      expect(component.variants, component.name).toHaveLength(combos);
      const keys = new Set(component.variants.map((v) => JSON.stringify(Object.entries(v.props).sort())));
      expect(keys.size, component.name).toBe(combos);
      for (const v of component.variants) expect(existsSync(join(KIT, v.file)), v.file).toBe(true);
    }
    const listed = new Set(library.components.flatMap((c) => c.variants.map((v) => v.file)));
    for (const file of readdirSync(join(KIT, "c"))) expect(listed.has(`c/${file}`), file).toBe(true);
  });

  it("names every component the brief asks for, and about eighty icons", () => {
    const names = library.components.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining([
      "Button", "IconButton", "Input", "Textarea", "Select", "Checkbox", "Radio", "Switch", "Slider", "Label", "FieldError",
      "Tabs", "Segmented", "Card", "StatCard", "Table", "TableRow", "Pagination", "Badge", "Avatar", "AvatarStack", "Breadcrumb",
      "NavBar", "Sidebar", "SidebarItem", "Dialog", "Sheet", "Menu", "MenuItem", "Tooltip", "Toast", "Alert", "Progress",
      "Skeleton", "EmptyState", "SearchInput", "DateField", "Separator", "Icon",
    ]));
    expect(library.components.find((c) => c.name === "Icon")!.properties.Name?.length ?? 0).toBeGreaterThanOrEqual(80);
  });

  it("takes every colour from a token, and reads only custom properties that exist", () => {
    // A var() with a fallback is a knob a card may set (--table-columns); one without must exist.
    const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(|(?<![-\w])(?:white|black)(?![-\w])/gi;
    const own = new Set([...styles.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    const known = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    for (const [file, text] of [["styles.css", styles.replace(/\/\*[\s\S]*?\*\//g, "")], ...bodies] as const) {
      expect(text.match(literal), file).toBeNull();
      for (const [, name] of text.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/gi)) expect(known.has(name!) || own.has(name!), `${file} reads ${name}`).toBe(true);
    }
  });

  it("brings no script, handler, address or Apple name", () => {
    for (const [file, text] of [["styles.css", styles], ...bodies] as const) {
      expect(text, file).not.toMatch(/<script|\son[a-z]+\s*=|javascript:|https?:\/\/(?!www\.w3\.org\/2000\/svg)|@import|\bsf-|SF Pro/i);
    }
  });

  it("never puts a slot where the parser would move a card's markup out", () => {
    const holdsOnlyPhrasing = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "select", "option", "ul", "ol", "dl"]);
    for (const [file, text] of bodies) {
      for (const slot of elements(parseFragment(text)).filter((el) => el.tagName === "slot")) {
        for (let up = slot.parentNode as Element | null; up && "tagName" in up; up = up.parentNode as Element | null) {
          // A list holds the card's own <li>s: Breadcrumb's slot sits in an <ol> on purpose.
          if (up.tagName === "ol" && file.startsWith("c/breadcrumb")) continue;
          expect(holdsOnlyPhrasing.has(up.tagName), `${file}: <slot> inside <${up.tagName}>`).toBe(false);
        }
      }
    }
  });

  it("draws every variant with no Missing box", async () => {
    for (const component of library.components) {
      for (const v of component.variants) {
        const variant = Object.entries(v.props).map(([a, x]) => `${a}=${x}`).join(",");
        const { html } = await draw(`<div data-rc="web/${component.name}" data-variant="${variant}"></div>`);
        expect(html, `${component.name} ${variant}`).not.toContain("data-rc-missing");
      }
    }
  });

  it("keeps a card's TableRows inside the Table once the browser parses the page", async () => {
    const card = `<div data-rc="web/Table" data-variant="Columns=3"><div data-rc="web/TableRow"><div>Ada</div><div>Owner</div><div>Today</div></div>`
      + `<div data-rc="web/TableRow" data-variant="State=Selected"><div>Lin</div><div>Editor</div><div>Monday</div></div></div>`;
    const { html, css } = await draw(card);
    const page = elements(parse(html));
    const table = page.find((el) => attribute(el, "class")?.split(" ").includes("rw-table"))!;
    const inside = elements(table);
    const rows = inside.filter((el) => attribute(el, "role") === "row");
    expect(rows.map((r) => attribute(r, "class"))).toEqual(["rw-tr rw-tr-head", "rw-tr rw-tr-body", "rw-tr rw-tr-body rw-tr-selected"]);
    expect(inside.some((el) => el.childNodes.some((n) => n.nodeName === "#text" && (n as DefaultTreeAdapterTypes.TextNode).value === "Lin"))).toBe(true);
    // The default rows give way to the card's.
    expect(html).not.toContain("Northwind");
    expect(css).toContain(".rw-table");
    expect(css).toContain("data:font/woff2;base64,");
  });

  it("keeps a card's own heading inside a Card's title", async () => {
    const { html } = await draw(`<div data-rc="web/Card"><h2 slot="title">Usage</h2><p>Body text</p></div>`);
    const title = elements(parse(html)).find((el) => attribute(el, "class") === "rw-card-title")!;
    expect(elements(title).map((el) => el.tagName)).toEqual(["h2"]);
  });

  it("draws the three whole screens from the kit alone", async () => {
    for (const file of readdirSync(SCREENS)) {
      const source = readFileSync(join(SCREENS, file), "utf8");
      const { html } = await draw(source);
      expect(html, file).not.toContain("data-rc-missing");
      expect(source, file).toMatch(/data-rc="web\//);
    }
  });
});
