import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FigmaBox, FigmaNode, FigmaNodes } from "./types";

/*
 * A made-up Figma file served by the test on localhost. Nothing here is from a real file, and no call
 * leaves this computer.
 */

export const SPACE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
export const TOKEN = "figd_made-up-token-0123456789";
export const KEY = "MadeUpFileKey0123456789";
export const LINK = `https://www.figma.com/design/${KEY}/Made-Up-Kit?node-id=1-1`;
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
export const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0h16v16z"/></svg>';

export const box = (x: number, y: number, width: number, height: number): FigmaBox => ({ x, y, width, height });
export const solid = (r: number, g: number, b: number) => ({ type: "SOLID", color: { r, g, b, a: 1 } });
export const frame = (id: string, name: string, b: FigmaBox, extra: Partial<FigmaNode> = {}): FigmaNode =>
  ({ id, name, type: "FRAME", absoluteBoundingBox: b, fills: [], strokes: [], effects: [], ...extra });

/** An instance as Figma gives one: all its component draws, each child's id behind the instance's own. */
export function instanceOf(main: FigmaNode, id: string, b: FigmaBox, extra: Partial<FigmaNode> = {}): FigmaNode {
  const from = main.absoluteBoundingBox!;
  const inside = (node: FigmaNode): FigmaNode => {
    const own = node.absoluteBoundingBox;
    return {
      ...node, id: `${id.replace(/^I?/, "I")};${node.id.replace(/^I/, "")}`,
      ...(own ? { absoluteBoundingBox: { ...own, x: own.x - from.x + b.x, y: own.y - from.y + b.y } } : {}),
      ...(node.children ? { children: node.children.map(inside) } : {}),
    };
  };
  const { componentPropertyDefinitions: _, ...look } = main;
  return { ...look, id, type: "INSTANCE", componentId: main.id, absoluteBoundingBox: b, ...(main.children ? { children: main.children.map(inside) } : {}), ...extra };
}

const variant = (id: string, name: string, x: number, fill: ReturnType<typeof solid>): FigmaNode => frame(id, name, box(x, 0, 120, 40), {
  type: "COMPONENT", fills: [fill], cornerRadius: 8,
  children: [
    { id: `${id}1`, name: "Label", type: "TEXT", characters: "Go", absoluteBoundingBox: box(x + 40, 9, 40, 22), fills: [solid(1, 1, 1)],
      style: { fontFamily: "Inter", fontWeight: 500, fontSize: 14, lineHeightPx: 22, textAutoResize: "WIDTH_AND_HEIGHT" },
      componentPropertyReferences: { characters: "Label#1:0" } },
    { id: `${id}2`, name: "Arrow", type: "VECTOR", absoluteBoundingBox: box(x + 90, 12, 16, 16), fills: [solid(1, 1, 1)] },
  ],
});

/** What a test changes in the made-up file: the button's look, whether the chip and the Home frame are there, Home's name and width, and the file's version. */
export type Kit = { buttonFill: ReturnType<typeof solid>; buttonName: string; chip: boolean; home: boolean; homeName: string; homeWidth: number; version: string };

export function kit(k: Partial<Kit> = {}): { file: unknown; nodes: FigmaNodes } {
  const { buttonFill = solid(0, 0.4, 1), buttonName = "Push Button", chip = true, home = true, homeName = "Home", homeWidth = 390, version = "42" } = k;
  const set: FigmaNode = {
    id: "1:1", name: buttonName, type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40),
    componentPropertyDefinitions: { State: { type: "VARIANT", variantOptions: ["Rest", "Pressed"] }, "Label#1:0": { type: "TEXT", defaultValue: "Go" } },
    children: [variant("1:2", "State=Rest", 0, buttonFill), variant("1:3", "State=Pressed", 200, solid(0, 0.2, 0.6))],
  };
  const send = instanceOf(set.children![1]!, "3:2", box(1020, 100, 120, 40), {
    name: "Push Button",
    componentProperties: { State: { type: "VARIANT", value: "Pressed" }, "Label#1:0": { type: "TEXT", value: "Send" } },
  });
  send.children![0]!.characters = "Send";
  const chipNode = frame("2:1", "Chip", box(0, 100, 80, 24), { type: "COMPONENT", fills: [solid(0.9, 0.9, 0.9)] });
  const screen = frame("3:1", homeName, box(1000, 0, homeWidth, 844), {
    fills: [{ type: "IMAGE", imageRef: "abcdef0123456789", scaleMode: "FILL" }],
    children: [send],
  });
  const meta = {
    components: { "1:2": { key: "k-rest", name: "State=Rest", componentSetId: "1:1" }, "1:3": { key: "k-pressed", name: "State=Pressed", componentSetId: "1:1" }, "2:1": { key: "k-chip", name: "Chip" } },
    componentSets: { "1:1": { key: "k-button", name: buttonName } },
  };
  const nodes: FigmaNodes = {
    "1:1": { document: set, ...meta },
    ...(chip ? { "2:1": { document: chipNode, ...meta } } : {}),
    ...(home ? { "3:1": { document: screen, ...meta } } : {}),
  };
  const file = {
    name: "Made Up Kit", version, lastModified: "2026-12-30T00:00:00Z",
    document: { children: [
      { id: "0:1", name: "Components", type: "CANVAS", children: [
        { id: "1:1", name: buttonName, type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40) },
        { id: "2:1", name: "Chip", type: "COMPONENT", absoluteBoundingBox: box(0, 100, 80, 24) },
        { id: "9:9", name: "Note", type: "TEXT" },
      ] },
      { id: "0:2", name: "Screens", type: "CANVAS", children: [{ id: "3:1", name: "Home", type: "FRAME", absoluteBoundingBox: box(1000, 0, 390, 844) }] },
    ] },
    ...meta,
  };
  return { file, nodes };
}

/* ── The fake Figma ────────────────────────────────────────────────────────────────────────────── */

export type Seen = { path: string; query: URLSearchParams; token: string | undefined };
export type Fake = {
  url: string; seen: Seen[];
  kit: { file: unknown; nodes: FigmaNodes };
  /** Answers a call before the normal route does; return true when it answered. */
  before?: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean | Promise<boolean>;
  /** Where the picture routes point; `localhost` by default. */
  pictureUrl?: (path: string) => string;
  scopes: Set<string>;
  close(): Promise<void>;
};

export async function fakeFigma(): Promise<Fake> {
  const fake = { seen: [] as Seen[], kit: kit(), scopes: new Set(["file_content:read", "library_content:read", "current_user:read"]) } as Fake;
  const json = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const token = req.headers["x-figma-token"] as string | undefined;
    fake.seen.push({ path: url.pathname, query: url.searchParams, token });
    if (fake.before && await fake.before(req, res, url)) return;
    const p = url.pathname;
    if (p.startsWith("/pictures/")) {
      const body = p.endsWith(".svg") ? SVG : PNG;
      res.writeHead(200); res.end(body); return;
    }
    // Figma's own words echo what it was sent, to prove Realm never passes them on with the token in.
    if (token !== TOKEN) return json(res, 403, { status: 403, err: `Invalid token ${token ?? ""}` });
    const need = (scope: string) => { if (fake.scopes.has(scope)) return false; json(res, 403, { status: 403, err: `Invalid scope(s): this endpoint requires the ${scope} scope` }); return true; };
    const picture = (path: string) => (fake.pictureUrl ?? ((x: string) => `http://localhost:${port}${x}`))(path);
    if (p === "/v1/me") { if (need("current_user:read")) return; return json(res, 200, { handle: "made-up maker", email: "maker@example.com" }); }
    const m = /^\/v1\/(files|images)\/([^/]+)(\/[a-z_]+)?$/.exec(p);
    if (!m) return json(res, 404, { status: 404, err: "Not found" });
    const [, kind, key, tail] = m;
    if (tail === "/components") { if (need("library_content:read")) return; }
    else if (need("file_content:read")) return;
    if (key !== KEY) return json(res, 404, { status: 404, err: "Not found" });
    if (kind === "files" && !tail) return json(res, 200, fake.kit.file);
    if (tail === "/nodes") {
      const ids = url.searchParams.get("ids")!.split(",");
      return json(res, 200, { name: "Made Up Kit", nodes: Object.fromEntries(ids.map((id) => [id, fake.kit.nodes[id] ?? null])) });
    }
    if (tail === "/images") return json(res, 200, { error: false, status: 200, meta: { images: { abcdef0123456789: picture("/pictures/fill.png"), ffffffffffffffff: picture("/pictures/unused.png") } } });
    if (kind === "images") {
      const ids = url.searchParams.get("ids")!.split(",");
      const ext = url.searchParams.get("format") === "svg" ? "svg" : "png";
      return json(res, 200, { err: null, images: Object.fromEntries(ids.map((id) => [id, picture(`/pictures/${encodeURIComponent(id)}.${ext}`)])) });
    }
    json(res, 404, { status: 404, err: "Not found" });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as AddressInfo).port;
  fake.url = `http://localhost:${port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });
  return fake;
}
