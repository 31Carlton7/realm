import { beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { fillInstances, servedCard } from "./card-page";
import { IN_COMPONENT, setStyles, setText } from "./html-edit";
import { findLibrary, listLibraries, tokensCss, usesOf, type LibraryRoots } from "./library";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const SECRET = "outside-the-library-secret";

let root: string;
let boardDir: string;
let imported: string;
let shipped: string;

const write = (path: string, text: string | Buffer) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A made-up library, written for these tests, in `parent/<id>`. */
function kit(parent: string, id: string, o: { name?: string; scope?: string; components?: unknown[]; files?: Record<string, string> } = {}) {
  write(join(parent, id, "library.json"), JSON.stringify({
    id, name: o.name ?? id, source: { kind: "file" }, license: { id: "test", scope: o.scope ?? "board" },
    styles: "styles.css", components: o.components ?? [],
  }));
  for (const [rel, text] of Object.entries(o.files ?? {})) write(join(parent, id, rel), text);
}

const roots = (userImport: string[] | null = []): LibraryRoots => ({ board: boardDir, userImport: userImport && new Set(userImport), imported, shipped });

beforeEach(() => {
  root = realpathSync(tempDir("library-"));
  boardDir = join(root, "space", "boards", "a.board");
  imported = join(root, "home", "libraries");
  shipped = join(root, "shipped");
  mkdirSync(join(boardDir, "cards"), { recursive: true });
  mkdirSync(imported, { recursive: true });
  mkdirSync(shipped, { recursive: true });
  write(join(boardDir, "assets", "board.png"), SECRET);
  write(join(root, "outside.png"), SECRET);
  kit(join(boardDir, "libraries"), "kit", {
    name: "Test kit",
    components: [
      { name: "Button", properties: { Style: ["Filled", "Plain"], Size: ["Large", "Small"] }, variants: [
        { props: { Style: "Filled", Size: "Large" }, file: "c/button-filled-large.html" },
        { props: { Style: "Filled", Size: "Small" }, file: "c/button-filled-small.html" },
        { props: { Style: "Plain", Size: "Large" }, file: "c/button-plain-large.html" },
      ] },
      { name: "Bar", variants: [{ file: "c/bar.html" }] },
      { name: "Loop", variants: [{ file: "c/loop.html" }] },
      { name: "Sneaky", variants: [{ file: "c/sneaky.html" }] },
      { name: "Pictures", variants: [{ file: "c/pictures.html" }] },
    ],
    files: {
      "styles.css": ".kit-button { border-radius: var(--radius-md); background: url(assets/dot.png) }",
      "assets/dot.png": PNG.toString("binary"),
      "c/button-filled-large.html": `<button class="kit-button big"><slot name="label">Button</slot></button>`,
      "c/button-filled-small.html": `<button class="kit-button small"><slot name="label">Button</slot></button>`,
      "c/button-plain-large.html": `<button class="kit-button plain"><slot name="label">Button</slot></button>`,
      "c/bar.html": `<nav class="bar"><slot name="title">Title</slot><div data-rc="kit/Button" data-variant="Size=Small" data-prop-label="Done"></div></nav>`,
      "c/loop.html": `<div class="loop"><div data-rc="kit/Loop"></div></div>`,
      "c/sneaky.html": [
        `<div class="sneaky" onclick="parent.postMessage('x','*')" onmouseover="fetch('https://x.example')">`,
        `<script>parent.document.body.remove(); fetch("https://x.example")</script>`,
        `<a href="javascript:parent.alert(1)">go</a><iframe src="https://x.example"></iframe><link rel="stylesheet" href="https://x.example/a.css">`,
        `<img src="https://x.example/beacon.png"><template><script>alert(1)</script></template>`,
        `</div>`,
      ].join(""),
      "c/pictures.html": [
        `<img class="in" src="assets/dot.png">`,
        `<img class="up" src="../../assets/board.png">`,
        `<img class="far" src="../../../../../outside.png">`,
        `<img class="abs" src="${join(root, "outside.png")}">`,
        `<img class="linked" src="assets/out.png">`,
      ].join(""),
    },
  });
  symlinkSync(join(root, "outside.png"), join(boardDir, "libraries", "kit", "assets", "out.png"));
});

describe("finding a library", () => {
  it("takes the board's own first, then the person's imports, then Realm's", async () => {
    kit(imported, "kit", { name: "Imported kit" });
    kit(shipped, "kit", { name: "Realm kit" });
    kit(imported, "mine", { name: "Imported mine" });
    kit(shipped, "mine", { name: "Realm mine" });
    kit(shipped, "realm-web", { name: "Realm web" });
    expect((await findLibrary("kit", roots()))?.file.name).toBe("Test kit");
    expect(await findLibrary("mine", roots())).toMatchObject({ place: "imported", file: { name: "Imported mine" } });
    expect(await findLibrary("realm-web", roots())).toMatchObject({ place: "realm" });
    expect(await findLibrary("nothing", roots())).toBeNull();
    expect(await findLibrary("../kit", roots())).toBeNull();
  });

  it("never reads a user-import library from inside a board", async () => {
    kit(join(boardDir, "libraries"), "apple", { name: "In the board", scope: "user-import" });
    expect(await findLibrary("apple", roots())).toBeNull();
    kit(imported, "apple", { name: "On this Mac", scope: "user-import" });
    expect(await findLibrary("apple", roots())).toMatchObject({ place: "imported", file: { name: "On this Mac" } });
    // Listed as user-import in board.json: the board's copy is passed over even when its own file says otherwise.
    expect(await findLibrary("kit", roots(["kit"]))).toBeNull();
    // board.json unreadable: which ids are user-import is unknown, so nothing is read from the board.
    expect(await findLibrary("kit", roots(null))).toBeNull();
  });

  it("refuses a library folder that is a link out of its place", async () => {
    kit(join(root, "away"), "far", { name: "Far" });
    symlinkSync(join(root, "away", "far"), join(boardDir, "libraries", "far"));
    expect(await findLibrary("far", roots())).toBeNull();
  });

  it("lists every library once, with its components and the values each axis takes", async () => {
    kit(shipped, "kit", { name: "Realm kit" });
    kit(shipped, "realm-web", { name: "Realm web" });
    const { libraries, notices } = await listLibraries(roots(), ["gone"]);
    expect(libraries.map((l) => [l.id, l.place])).toEqual([["kit", "board"], ["realm-web", "realm"]]);
    expect(libraries[0]!.components[0]).toEqual({ name: "Button", properties: { Style: ["Filled", "Plain"], Size: ["Large", "Small"] } });
    expect(notices).toEqual(["Library gone is named by the board but is not on this Mac."]);
  });
});

describe("filling in an instance", () => {
  it("chooses the variant, taking the first value for an axis left out", async () => {
    const { html } = await fillInstances([
      `<div data-rc="kit/Button" data-variant="Style=Filled, Size=Small" data-prop-label="Save"></div>`,
      `<div data-rc="kit/Button" data-variant="Style=Plain"></div>`,
      `<div data-rc="kit/Button"></div>`,
    ].join("\n"), roots());
    const [small, plain, first] = html.split("\n");
    expect(small).toBe(`<div data-rc="kit/Button" data-variant="Style=Filled, Size=Small" data-prop-label="Save"><button class="kit-button small" data-rc-in="">Save</button></div>`);
    expect(plain).toContain(`class="kit-button plain" data-rc-in="">Button</button>`);
    expect(first).toContain(`class="kit-button big"`);
  });

  it("puts a slot's text in as text, never as markup", async () => {
    const { html } = await fillInstances(`<div data-rc="kit/Button" data-prop-label="<img src=x onerror=alert(1)> &amp; <b>bold</b>"></div>`, roots());
    expect(html).toContain(`>&lt;img src=x onerror=alert(1)&gt; &amp; &lt;b&gt;bold&lt;/b&gt;</button>`);
    const drawn = html.slice(html.indexOf("<button"));
    expect(drawn).not.toContain("<img");
    expect(drawn).not.toContain("<b>");
  });

  it("lets a component hold another, and stops one that holds itself", async () => {
    const { html } = await fillInstances(`<header data-rc="kit/Bar" data-prop-title="Settings"></header><main data-rc="kit/Loop"></main>`, roots());
    expect(html).toContain(`<nav class="bar" data-rc-in="">Settings<div data-rc="kit/Button" data-variant="Size=Small" data-prop-label="Done" data-rc-in=""><button class="kit-button small" data-rc-in="">Done</button></div></nav>`);
    expect(html).toContain(`kit/Loop holds itself</span>`);
    expect(html.split(`class="loop"`)).toHaveLength(2);
  });

  it("drops a component's scripts, handlers, frames and links, and keeps its markup", async () => {
    const { html } = await fillInstances(`<div data-rc="kit/Sneaky"></div>`, roots());
    expect(html).toContain(`<div class="sneaky" data-rc-in="">`);
    expect(html).not.toMatch(/<script|onclick|onmouseover|javascript:|<iframe|<link|<template/i);
    expect(html).toContain(`<a data-rc-in="">go</a>`);
    // A web address stays as written, and the card's policy refuses to load it.
    expect(html).toContain(`<img src="https://x.example/beacon.png" data-rc-in="">`);
  });

  it("reads a component's files only from inside its library's folder", async () => {
    const { html } = await fillInstances(`<div data-rc="kit/Pictures"></div>`, roots());
    expect(html).toContain(`<img class="in" src="data:image/png;base64,`);
    expect(html).toContain(`<img class="up" src="../../assets/board.png"`);
    expect(html).toContain(`<img class="far" src="../../../../../outside.png"`);
    expect(html).toContain(`<img class="linked" src="assets/out.png"`);
    expect(html).not.toContain(Buffer.from(SECRET).toString("base64"));
  });

  it("puts the library's stylesheet in once, only when something of it is used", async () => {
    const one = await fillInstances(`<div data-rc="kit/Button"></div><div data-rc="kit/Bar"></div>`, roots());
    expect(one.css.split(".kit-button {")).toHaveLength(2);
    expect(one.css).toContain("background: url(data:image/png;base64,");
    expect((await fillInstances(`<p>no instances</p>`, roots())).css).toBe("");
  });

  it("leaves a small plain placeholder naming what is missing", async () => {
    const { html } = await fillInstances([
      `<div data-rc="kit/Nothing"></div>`, `<div data-rc="nolib/Button"></div>`, `<div data-rc="kit/Button" data-variant="Style=Weird"></div>`,
    ].join(""), roots());
    expect(html).toContain(`>Missing component kit/Nothing</span>`);
    expect(html).toContain(`>Missing component nolib/Button</span>`);
    expect(html).toContain(`>kit/Button has no variant Style=Weird, Size=Large</span>`);
  });

  it("changes nothing else in the card, and records the files it read", async () => {
    const source = `<!-- kept -->\n<p class="x"  id=a>Hi</p>\n<div data-rc="kit/Button"  data-prop-label=Go>old</div>\n<p>after</p>`;
    const { html, files } = await fillInstances(source, roots());
    expect(html).toBe(source.replace(">old<", `><button class="kit-button big" data-rc-in="">Go</button><`));
    const lib = join(boardDir, "libraries", "kit");
    expect([...files.keys()].sort()).toEqual([join(lib, "c", "button-filled-large.html"), join(lib, "library.json"), join(lib, "styles.css")].sort());
  });

  it("serves the page with the card's scripts given the nonce, and the component's given nothing", async () => {
    const page = await servedCard(`<script>mine()</script><div data-rc="kit/Sneaky"></div>`, "abcdefghijklmnopqrstuv", boardDir, { format: "realm-board/1", title: "", cards: [], removed: [], variants: [], libraries: [], fonts: [] });
    expect(page.html).toContain(`<script nonce="abcdefghijklmnopqrstuv">mine()</script>`);
    expect(page.html.match(/<script/g)).toHaveLength(2);
  });
});

describe("tokens", () => {
  it("become custom properties by group and name, with their modes", () => {
    const css = tokensCss({
      modes: ["light", "dark"],
      color: { ink: { light: "#111", dark: "#eee" }, "Brand Blue": "#06f" },
      spacing: { md: 12 }, radius: { lg: 16 },
      type: { body: { family: "Inter", size: 17, lineHeight: 22, weight: 400 } },
      shadow: { card: "0 1px 2px #0003" },
      bad: { end: "red; } body { display: none" },
    });
    expect(css.split("\n")).toEqual([
      ":root { --color-ink: #111; --color-brand-blue: #06f; --type-body-family: Inter; --type-body-size: 17px; --type-body-line-height: 22px; " +
        "--type-body-weight: 400; --spacing-md: 12px; --radius-lg: 16px; --shadow-card: 0 1px 2px #0003; }",
      `[data-mode="light"] { --color-ink: #111; }`,
      `[data-mode="dark"] { --color-ink: #eee; }`,
    ]);
  });

  it("are on the served page, the library's first so the board's win", async () => {
    write(join(boardDir, "tokens.json"), JSON.stringify({ radius: { md: 8 } }));
    write(join(boardDir, "libraries", "kit", "tokens.json"), JSON.stringify({ radius: { md: 4 }, color: { ink: "#000" } }));
    const page = await servedCard(`<div data-rc="kit/Button"></div>`, "abcdefghijklmnopqrstuv", boardDir, null);
    // board.json unread, so the board's own library is not used; the tokens still are.
    expect(page.html).toContain("--radius-md: 8px");
    const listed = await servedCard(`<div data-rc="kit/Button"></div>`, "abcdefghijklmnopqrstuv", boardDir, { format: "realm-board/1", title: "", cards: [], removed: [], variants: [], libraries: [], fonts: [] });
    expect(listed.html.indexOf("--radius-md: 4px")).toBeLessThan(listed.html.indexOf("--radius-md: 8px"));
    expect(listed.files.has(join(boardDir, "tokens.json"))).toBe(true);
  });
});

describe("what an edit sees", () => {
  it("knows the components a card's HTML uses", () => {
    expect(usesOf(`<div data-rc="kit/Button" data-variant="Style=Plain"></div><div data-rc="kit/Button" data-variant="Style=Plain"></div><span data-rc="kit/Bar"></span><i data-rc="bad"></i>`))
      .toEqual([{ component: "kit/Button", variant: { Style: "Plain" } }, { component: "kit/Bar", variant: {} }]);
  });

  it("refuses to edit inside an instance, and its text, with a plain sentence", () => {
    const html = `<div><div data-rc="kit/Button" data-prop-label="Save"><button>Save</button></div></div>`;
    expect(setText(html, "div > div", "", "Go")).toEqual({ ok: false, reason: IN_COMPONENT });
    expect(setText(html, "div > div > button", "Save", "Go")).toEqual({ ok: false, reason: IN_COMPONENT });
    expect(setStyles(html, "div > div > button", [{ prop: "color", value: "red" }])).toEqual({ ok: false, reason: IN_COMPONENT });
    // The instance's own element is the card's: its style may change.
    expect(setStyles(html, "div > div", [{ prop: "padding-top", value: "8px" }])).toMatchObject({ ok: true });
  });
});
