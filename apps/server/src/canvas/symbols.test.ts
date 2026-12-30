import { beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { tempDir } from "@realm/test-utils";
import { servedCard } from "./card-page";
import { askKey, drawSymbols, helperDrawer, type DrawnSymbol, type SymbolAsk, type SymbolDrawer } from "./symbols";

const NONCE = "abcdefghijklmnopqrstuv";
/** Not a real symbol: a mask the stand-in drawer makes up from the ask, so each one is told apart. */
const fakeMask = (a: SymbolAsk): DrawnSymbol => ({ png: Buffer.from(`mask:${a.name}:${a.weight}:${a.scale}`).toString("base64"), w: 1.25, h: 1.125, baseline: 0.25 });

/** A drawer that knows the names given, and records every ask. */
function standIn(known = ["house.fill", "gearshape", "star"]) {
  const asked: SymbolAsk[][] = [];
  const drawer: SymbolDrawer = async (asks) => {
    asked.push(asks);
    return new Map(asks.map((a) => [askKey(a), known.includes(a.name) ? fakeMask(a) : null]));
  };
  return { drawer, asked };
}

let root: string;
let boardDir: string;
let shipped: string;
let home: string;

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

function kit(id: string, platform: string | null, files: Record<string, string>, components: unknown[]) {
  write(join(shipped, id, "library.json"), JSON.stringify({
    id, name: id, source: { kind: "realm" }, license: { id: "MIT", scope: "any" }, ...(platform ? { platform } : {}), components,
  }));
  for (const [rel, text] of Object.entries(files)) write(join(shipped, id, rel), text);
}

beforeEach(() => {
  root = realpathSync(tempDir("symbols-"));
  boardDir = join(root, "space", "boards", "a.board");
  shipped = join(root, "shipped");
  home = join(root, "home");
  mkdirSync(join(boardDir, "cards"), { recursive: true });
  mkdirSync(join(home, "libraries"), { recursive: true });
  kit("phone", "apple", {
    "c/bar.html": `<nav class="bar"><span data-symbol="gearshape" data-symbol-weight="bold"></span><slot name="trailing"></slot><slot></slot></nav>`,
  }, [{ name: "Bar", variants: [{ file: "c/bar.html" }] }]);
  kit("webkit", null, { "c/row.html": `<div class="row"><slot></slot></div>` }, [{ name: "Row", variants: [{ file: "c/row.html" }] }]);
});

const libraries = () => ({ imported: join(home, "libraries"), shipped });
const serve = (source: string, drawer: SymbolDrawer | null) => servedCard(source, NONCE, boardDir, null, libraries(), drawer);

describe("Apple's symbols on a screen", () => {
  it("are gathered through instances and slots, asked for once per page, and drawn as masks in the text's colour", async () => {
    const { drawer, asked } = standIn();
    const page = await serve([
      `<div data-rc="phone/Bar"><span slot="trailing" data-symbol="star" data-symbol-scale="large"></span><b><span data-symbol="house.fill" aria-label="Home"></span></b></div>`,
      `<p>Back <span data-symbol="house.fill"></span></p>`,
    ].join(""), drawer);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.map(askKey).sort()).toEqual([
      askKey({ name: "gearshape", weight: "bold", scale: "medium" }),
      askKey({ name: "house.fill", weight: "regular", scale: "medium" }),
      askKey({ name: "house.fill", weight: "regular", scale: "medium" }),
      askKey({ name: "star", weight: "regular", scale: "large" }),
    ].sort());
    // One rule per distinct symbol, each element pointed at its own.
    expect(page.html.match(/<\w+ data-symbol-drawn="\d"/g)).toHaveLength(4);
    expect(page.html.match(/\[data-symbol-drawn="\d"\] \{/g)).toHaveLength(3);
    expect(page.html).toContain(fakeMask({ name: "gearshape", weight: "bold", scale: "medium" }).png);
    expect(page.html).toContain("background-color: currentColor; -webkit-mask: url(data:image/png;base64,");
    expect(page.html).toContain("width: 1.25em; height: 1.125em; vertical-align: -0.25em;");
    // A label is kept and read as a picture; without one the symbol is hidden from a screen reader.
    expect(page.html).toMatch(/<span data-symbol-drawn="\d" role="img" data-symbol="house.fill" aria-label="Home">/);
    expect(page.html).toMatch(/<span data-symbol-drawn="\d" aria-hidden="true" data-symbol="house.fill">/);
    expect(page.notice).toBeNull();
  });

  it("asks nothing and draws stand-ins on a screen that uses no Apple-platform library", async () => {
    const { drawer, asked } = standIn();
    const page = await serve(`<div data-rc="webkit/Row"><span data-symbol="house.fill"></span></div>`, drawer);
    expect(asked).toHaveLength(0);
    expect(page.html).not.toContain("data-symbol-drawn=");
    expect(page.html).not.toContain("mask:");
    expect(page.html).toContain(`<span title="house.fill" aria-hidden="true" data-symbol="house.fill"`);
    expect(page.notice).toMatch(/only on a screen that uses an Apple-platform library/);
  });

  it("keeps an unknown name's element as a stand-in titled with the name, and names it in the notice", async () => {
    const page = await serve(`<div data-rc="phone/Bar"></div><span data-symbol="not.a.symbol" title="Mine"></span><i data-symbol="nor.this"></i>`, standIn().drawer);
    expect(page.html).toContain(`<span aria-hidden="true" data-symbol="not.a.symbol" title="Mine"></span>`);
    expect(page.html).toContain(`<i title="nor.this" aria-hidden="true" data-symbol="nor.this"></i>`);
    // The stand-in is drawn whatever the page: a box the symbol's size, never a gap.
    expect(page.html).toContain("[data-symbol] { display: inline-block; box-sizing: border-box; width: 1em; height: 1em;");
    expect(page.html).toContain("flex: none; }");
    expect(page.notice).toBe(`This Mac has no symbol named "not.a.symbol", "nor.this", so they are drawn as a stand-in.`);
  });

  it("serves stand-ins with no drawer, as on a server with no helper", async () => {
    const page = await serve(`<div data-rc="phone/Bar"></div>`, null);
    expect(page.html).toContain(`<span title="gearshape" aria-hidden="true" data-symbol="gearshape" data-symbol-weight="bold"`);
    expect(page.notice).toMatch(/only by Realm's app on a Mac/);
  });

  it("serves stand-ins when the drawer fails, and says so", async () => {
    const page = await serve(`<div data-rc="phone/Bar"></div>`, async () => { throw new Error("gone"); });
    expect(page.html).toContain(`title="gearshape"`);
    expect(page.notice).toMatch(/could not ask this Mac/);
  });

  it("treats a name as data: quotes, angle brackets or ../ reach neither the page's CSS nor the helper", async () => {
    const { drawer, asked } = standIn();
    const names = [`a"b`, `x</style><script>alert(1)</script>`, `../../etc/passwd`, `house.fill\\" } body { color: red`];
    const source = names.map((n) => `<span data-symbol="${n.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"></span>`).join("");
    const page = await serve(`<div data-rc="phone/Bar"></div>${source}`, drawer);
    // Only the bar's own symbol is asked for.
    expect(asked.flat().map((a) => a.name)).toEqual(["gearshape"]);
    const style = page.html.slice(page.html.lastIndexOf("<style>"), page.html.lastIndexOf("</style>"));
    for (const n of names) expect(style).not.toContain(n);
    expect(style).not.toContain("passwd");
    expect(page.html).not.toContain("<script>alert(1)");
    expect(page.html).toContain(`title="../../etc/passwd"`);
    expect(page.html).toContain(`title="x&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt;"`);
  });

  it("leaves nothing on disk: the board's folder and the home are as they were", async () => {
    const list = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => `${relative(dir, join(dir, f))}:${statSync(join(dir, f)).mtimeMs}`).sort();
    const before = [list(boardDir), list(home), list(shipped)];
    await serve(`<div data-rc="phone/Bar"><span data-symbol="star"></span></div>`, standIn().drawer);
    expect([list(boardDir), list(home), list(shipped)]).toEqual(before);
  });

  it("changes only each element's start tag", async () => {
    const source = `<p>One <span data-symbol="star">x</span> two</p><template><span data-symbol="star"></span></template>`;
    const { html } = await drawSymbols(source, true, standIn().drawer);
    expect(html).toBe(`<p>One <span data-symbol-drawn="0" aria-hidden="true" data-symbol="star">x</span> two</p><template><span data-symbol="star"></span></template>`);
    expect((await drawSymbols("<p>none</p>", true, standIn().drawer)).css).toBe("");
  });
});

describe("the helper", () => {
  /** A made-up helper: a shell script with this body. */
  function helper(body: string): string {
    const path = join(root, "symboldraw");
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  }
  const ask = (name: string): SymbolAsk => ({ name, weight: "regular", scale: "medium" });

  it("is started once for what it has not answered, and its answers are kept in memory", async () => {
    const log = join(root, "starts");
    const bin = helper(`echo started >> "${log}"\nwhile read line; do id=$(echo "$line" | sed 's/.*"id":\\([0-9]*\\).*/\\1/'); case "$line" in *nope*) echo "{\\"id\\":$id,\\"symbol\\":null}";; *) echo "{\\"id\\":$id,\\"symbol\\":{\\"png\\":\\"QUJD\\",\\"w\\":1,\\"h\\":1,\\"baseline\\":0.2}}";; esac; done`);
    const draw = helperDrawer(bin);
    const first = await draw([ask("star"), ask("nope"), ask("star")]);
    expect(first.get(askKey(ask("star")))).toEqual({ png: "QUJD", w: 1, h: 1, baseline: 0.2 });
    expect(first.get(askKey(ask("nope")))).toBeNull();
    const again = await draw([ask("star"), ask("nope")]);
    expect(again.size).toBe(2);
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("is ended when it hangs, and the page goes out with stand-ins", async () => {
    const bin = helper("exec sleep 30");
    const started = Date.now();
    const answers = await helperDrawer(bin, 300)([ask("star")]);
    expect(answers.size).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
    const page = await drawSymbols(`<span data-symbol="star"></span>`, true, helperDrawer(bin, 300));
    expect(page.html).toContain(`title="star"`);
    expect(page.notice).toMatch(/could not ask this Mac/);
  });

  it("answers nothing when it is missing or says nonsense", async () => {
    expect((await helperDrawer(join(root, "no-such-helper"))([ask("star")])).size).toBe(0);
    const bin = helper(`cat > /dev/null\necho '{"id":0,"symbol":{"png":"<x>","w":1,"h":1,"baseline":0}}'\necho 'not json'`);
    expect((await helperDrawer(bin)([ask("star")])).size).toBe(0);
  });
});
