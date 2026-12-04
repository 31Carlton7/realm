import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

// jsdom can rewrite import.meta.url away from a file URL.
export function rendererDir(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "apps/desktop/src/renderer/src");
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error(`cannot locate renderer source from ${process.cwd()}`);
}

type StyleFolder = "styles" | "theme/tokens";

function indexedFiles(folder: StyleFolder): { files: string[]; directory: string } {
  const directory = join(rendererDir(), folder);
  const index = readFileSync(join(directory, "index.css"), "utf8");
  const files = [...index.matchAll(/^@import "\.\/([^"]+)";$/gm)].map((match) => match[1]!);
  return { files, directory };
}

function readIndex(folder: StyleFolder): string {
  const { files, directory } = indexedFiles(folder);
  return files.map((file) => readFileSync(join(directory, file), "utf8")).join("");
}

export const readStyles = () => readIndex("styles");
export const readTokens = () => readIndex("theme/tokens");
export const readTokenFixture = () => readFileSync(join(rendererDir(), "theme/fixtures/approved-tokens.css"), "utf8");

export function indexedStyleFiles(folder: StyleFolder): { imports: string[]; files: string[] } {
  const { files, directory } = indexedFiles(folder);
  return { imports: files, files: readdirSync(directory).filter((file) => file.endsWith(".css") && file !== "index.css").sort() };
}

export function zIndexOf(body: string, tokens: string): number {
  const token = /\bz-index:\s*var\((--z-[\w-]+)\)/.exec(body)?.[1];
  if (!token) return NaN;
  return Number(new RegExp(`${token}:\\s*(-?\\d+)\\s*;`).exec(tokens)?.[1]);
}
