import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { agentViewCsp, type LibraryFile } from "@realm/contracts";
import { servedCard } from "../card-page";
import type { CardPageServed, PictureBounds } from "../card-picture";
import { INSTANCE_ATTRIBUTE, VARIANT_ATTRIBUTE, within } from "../library";
import { scoreImport, type Scorer } from "./fidelity";
import { fontFace, type CarriedFont } from "./fonts";
import { NotChecked, type FigmaScore } from "./import";
import { escapeAttribute } from "./names";

export type FigmaCheckDeps = {
  /** A folder of Realm's cache: the library is written under it while it is checked, and taken away after. */
  scratch: string;
  /** Whether the app's hidden window is there to draw in. */
  ready(): boolean;
  /** The served page drawn by the hidden window, never kept (`CardPictures.pictureOf` with `keep: false`). */
  picture(page: CardPageServed, o: { w: number; h: number; scale: number; bounds: PictureBounds; urgent: true; keep: false }): Promise<Uint8Array>;
  /** Where the scoring runs; the server's own thread unless a test hands another. */
  score?: Scorer;
};

/**
 * The import's fidelity check: each variant of the library as converted, drawn as a board draws an
 * instance of it, and scored against Figma's picture (`scoreImport`). The library is written to a
 * scratch folder only so the page can be served from it the way a board's is; it is not the library
 * the import writes.
 */
export function figmaCheck(d: FigmaCheckDeps): FigmaScore {
  return {
    ready: d.ready,
    async run(input) {
      const dir = join(d.scratch, randomBytes(6).toString("hex"));
      const board = join(dir, "check.board");
      const libraries = join(dir, "libraries");
      const id = input.library.id;
      // The window can go while the check runs (the app quits, or the server runs without it): then
      // nothing is scored, rather than every component failing for want of a picture.
      const gone = new AbortController();
      const signal = AbortSignal.any([input.signal, gone.signal]);
      try {
        await mkdir(board, { recursive: true });
        await writeLibrary(join(libraries, id), input.folder, input.fonts);
        const result = await scoreImport({
          library: input.library, files: input.files, nodes: input.nodes, pngs: Object.fromEntries(input.pngs),
          svgs: input.svgs, islands: input.islands, signal, progress: input.progress,
          ...(d.score ? { score: d.score } : {}),
          draw: async (job) => {
            const nonce = randomBytes(18).toString("base64url");
            const variant = Object.entries(job.props).map(([axis, value]) => `${axis}=${value}`).join(",");
            const { bounds } = job;
            // The page is the size of Figma's picture with the part placed in it: a page of the part's own size cut its shadow and focus ring.
            const place = `position: absolute; left: ${bounds.x}px; top: ${bounds.y}px; width: ${job.w}px; height: ${job.h}px`;
            const source = `<style>html, body { margin: 0; overflow: hidden; }</style><div style="${place}">` +
              `<div ${INSTANCE_ATTRIBUTE}="${escapeAttribute(`${id}/${job.component}`)}" ${VARIANT_ATTRIBUTE}="${escapeAttribute(variant)}"></div></div>`;
            const page = await servedCard(source, nonce, board, null, { imported: libraries, shipped: null });
            try {
              return await d.picture({ html: page.html, csp: agentViewCsp(nonce) }, {
                w: Math.ceil(bounds.w), h: Math.ceil(bounds.h), scale: job.scale, bounds: { w: bounds.w, h: bounds.h, x: 0, y: 0 }, urgent: true, keep: false,
              });
            } catch (e) {
              if (!d.ready()) gone.abort(new NotChecked("the window to draw in went away"));
              throw e;
            }
          },
        });
        const scores = new Map<string, { kind: "editable" | "picture"; why: string }>();
        for (const c of result.components) {
          const node = nodeOf(result.library.components.find((x) => x.name === c.name));
          if (node && c.kind !== "unscored") scores.set(node, { kind: c.kind, why: c.why });
        }
        return { library: result.library, files: result.files, scores };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

const nodeOf = (c: LibraryFile["components"][number] | undefined): string | undefined =>
  (c as { figma?: { node?: string } } | undefined)?.figma?.node;

/** The converted library as files, with the fonts Realm carries for it, as the import will write them. */
async function writeLibrary(root: string, files: ReadonlyMap<string, Uint8Array | string>, fonts: readonly CarriedFont[]): Promise<void> {
  const out = new Map(files);
  for (const font of fonts) out.set(`assets/${font.name}`, await readFile(font.file));
  if (fonts.length) {
    const head = fonts.map((f) => fontFace(f, `assets/${f.name}`)).join("\n");
    out.set("styles.css", `${head}\n\n${Buffer.from(out.get("styles.css") ?? "").toString("utf8")}`);
  }
  for (const [rel, content] of out) {
    const abs = join(root, rel);
    if (!within(root, abs)) continue;
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}
