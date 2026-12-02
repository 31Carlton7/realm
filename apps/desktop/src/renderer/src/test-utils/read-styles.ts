import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

function rendererDir(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "apps/desktop/src/renderer/src");
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error(`cannot locate renderer source from ${process.cwd()}`);
}

function indexedFiles(folder: string): { files: string[]; directory: string } {
  const directory = join(rendererDir(), folder);
  const index = readFileSync(join(directory, "index.css"), "utf8");
  const files = [...index.matchAll(/^@import "\.\/([^\"]+)";$/gm)].map((match) => match[1]!);
  return { files, directory };
}

export function readStyles(): string {
  const { files, directory } = indexedFiles("styles");
  return files.map((file) => readFileSync(join(directory, file), "utf8")).join("");
}

export function readTokens(): string {
  const { files, directory } = indexedFiles("theme/tokens");
  return files.map((file) => readFileSync(join(directory, file), "utf8")).join("");
}

export function indexedStyleFiles(folder: "styles" | "theme/tokens"): { imports: string[]; files: string[] } {
  const { files, directory } = indexedFiles(folder);
  return { imports: files, files: readdirSync(directory).filter((file) => file.endsWith(".css") && file !== "index.css").sort() };
}
