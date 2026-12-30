import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LatexTemplate } from "@realm/contracts";
import { RpcError } from "../store/rows";
import { latexTemplate } from "./templates";

const NAME_CHARS = 80;
const TRIES = 1000;

/**
 * Writes `template` into a new folder at the top of `root`, named `name` or, when that is taken, the
 * next free name (`paper-2`, `problem-set-5` after `problem-set-4`). The folder is made without
 * `recursive`, so one that already exists is never written into, and each file is opened with `wx`,
 * so nothing is ever written over. Answers with main.tex's path, relative to `root`.
 */
export async function newLatexDocument(root: string, template: LatexTemplate, name: string): Promise<string> {
  const stem = folderName(name);
  if (!stem) throw new RpcError("BAD_NAME", "Give the document a name.");
  const files = latexTemplate(template, texTitle(stem));
  for (let i = 0; i < TRIES; i++) {
    const dir = nthName(stem, i);
    try {
      await mkdir(join(root, dir));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw e;
    }
    for (const [file, text] of Object.entries(files)) await writeFile(join(root, dir, file), text, { flag: "wx" });
    return `${dir}/main.tex`;
  }
  throw new RpcError("NAME_TAKEN", `Every name from ${stem} on is taken.`);
}

/** A name that is one folder: no separators, no control characters, not hidden, not `.` or `..`. */
export function folderName(name: string): string {
  return name.replace(/[/\\:\p{Cc}]+/gu, "-").replace(/^[.\s]+/, "").trim().slice(0, NAME_CHARS).trim();
}

/** The `i`th try at a name: the name itself, then its number counted on (`problem-set-5` after
 *  `problem-set-4`), or `-2`, `-3` after a name that ends in none. */
export function nthName(stem: string, i: number): string {
  if (i === 0) return stem;
  const m = /^(.*?)(\d+)$/.exec(stem);
  return m ? `${m[1]}${Number(m[2]) + i}` : `${stem}-${i + 1}`;
}

/** `problem-set-4` as the title "Problem set 4", with TeX's special characters written as text. */
export function texTitle(stem: string): string {
  const words = stem.replace(/[-_]+/g, " ").trim();
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return title.replace(/[\\{}$&#^_%~]/g, (c) => TEX_ESCAPES[c]!);
}

const TEX_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", $: "\\$", "&": "\\&", "#": "\\#",
  "^": "\\textasciicircum{}", _: "\\_", "%": "\\%", "~": "\\textasciitilde{}",
};
