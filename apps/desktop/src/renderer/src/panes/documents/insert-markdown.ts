/**
 * What the formatting bar's Link and Image buttons write into a document: a picture's path as the
 * Markdown line says it, relative to the document that holds it.
 */

/** `picture` as a path from the folder of `document`, both absolute. Each segment is percent-encoded
 *  so a space or a bracket in a file name cannot end the `![alt](…)` early; `documentImageSrc` decodes it. */
export function relativePicturePath(document: string, picture: string): string {
  const from = document.split("/").slice(0, -1).filter(Boolean);
  const to = picture.split("/").filter(Boolean);
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  const parts = [...from.slice(shared).map(() => ".."), ...to.slice(shared)];
  return parts.map((part) => part === ".." ? part : encodeURIComponent(part).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
}

/** A picture's alt text: its file name without the extension. */
export function altFromFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
