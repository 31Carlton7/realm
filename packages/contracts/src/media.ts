import { basenameOf, isImageMime, mimeForPath } from "./attachments";

/**
 * Local media in the transcript — the picture, the movie, the sound file an agent just made.
 *
 * The renderer cannot read a file and CSP refuses `file://`, so an attachment could until now only
 * ever be a 96px data: URL minted in main (`attachment-thumbnail`). That is the right answer for a
 * tile and the wrong one for a 20 MB mp4: base64 across the bridge is a third bigger than the file,
 * arrives all at once, and cannot be seeked. `realm-media://` is the streaming channel instead —
 * main serves the bytes with Range support, so a video starts on the first frame and scrubs.
 *
 * Nothing in here reads the filesystem. These are the shapes and the string handling both sides
 * agree on; whether a path actually exists is a question only main can answer, and every caller
 * asks it before drawing anything (`window.realm.media.stat`).
 */

/** The scheme main registers and CSP admits. Not `file:`: a scheme of our own is one main can gate. */
export const MEDIA_SCHEME = "realm-media";

/** The URL's host. A standard scheme must have one, and a fixed literal makes a malformed URL
 *  obvious rather than something that happens to parse as a path. */
const MEDIA_HOST = "f";

export const isVideoMime = (mime: string): boolean => mime.startsWith("video/");
export const isAudioMime = (mime: string): boolean => mime.startsWith("audio/");

/** What element plays this, or null for a file no element can. Deliberately mime-driven rather than
 *  extension-driven at the call sites, so one table (`mimeForPath`) governs both. */
export type MediaKind = "image" | "video" | "audio";
export function mediaKindFor(mime: string): MediaKind | null {
  if (isImageMime(mime)) return "image";
  if (isVideoMime(mime)) return "video";
  if (isAudioMime(mime)) return "audio";
  return null;
}

/** A file main will serve, by its path alone. This is the ONLY gate on the scheme, and it is
 *  deliberately a whitelist of inert formats: an `img`/`video`/`audio` element can decode a picture
 *  or a movie and can do nothing else with one. A `.ts` or a `.env` is not media and never resolves. */
export const isPlayablePath = (path: string): boolean => mediaKindFor(mimeForPath(path)) !== null;

const MEDIA_PATH_TOOLS = new Set(["Read", "Write", "view_image", "read_file", "image_generation"]);

/** A file a tool call names that Realm can actually SHOW. `Read`-ing a screenshot and then seeing
 *  the raw well say `file_path: "/tmp/s1.png"` is the transcript at its least useful: the agent
 *  looked at a picture, and the reader is told its name. Only the input is used — a `Read` result
 *  for an image is a base64 block or a stub, never something worth drawing twice. Shared because the
 *  desktop draws it and the phone is allowed to fetch it, and the two must agree on which file. */
export function toolMediaPath(name: string, input: Record<string, unknown>): string | null {
  if (!MEDIA_PATH_TOOLS.has(name)) return null;
  for (const key of ["file_path", "path", "notebook_path"]) {
    const v = input[key];
    if (typeof v === "string" && v !== "") return isPlayablePath(v) ? v : null;
  }
  return null;
}

/**
 * `realm-media://f/<the whole path, percent-encoded>`.
 *
 * The path is ONE encoded segment rather than a path-shaped one: `encodeURIComponent` escapes `/`
 * to `%2F`, which Chromium's URL canonicaliser preserves, so a filename containing a `?`, a `#`, a
 * space or a `%` survives the round trip intact. Building the URL by interpolating the raw path
 * would let any of those four truncate or re-point it.
 */
export function mediaUrl(path: string): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${encodeURIComponent(path)}`;
}

/** The path back out of a media URL, or null if this is not one. Returns the path exactly as it was
 *  given — main is what decides whether it may be served. */
export function pathFromMediaUrl(url: string): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || parsed.hostname !== MEDIA_HOST) return null;
  const encoded = parsed.pathname.replace(/^\//, "");
  if (encoded === "") return null;
  try {
    const path = decodeURIComponent(encoded);
    return path === "" ? null : path;
  } catch { return null; } // a malformed escape is not a path
}

/** The host of a picture a Markdown document shows from its own space (#548). Its own host rather
 *  than `f`, because main serves it under a different gate: inside the space folder, pictures only. */
const SPACE_HOST = "space";

/** `realm-media://space/<the space folder>/<the picture's path under it>`, each one encoded segment. */
export function spaceImageUrl(root: string, path: string): string {
  return `${MEDIA_SCHEME}://${SPACE_HOST}/${encodeURIComponent(root)}/${encodeURIComponent(path)}`;
}

export function spaceImageFromMediaUrl(url: string): { root: string; path: string } | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || parsed.hostname !== SPACE_HOST) return null;
  const [root, path, ...rest] = parsed.pathname.replace(/^\//, "").split("/");
  if (!root || !path || rest.length > 0) return null;
  try { return { root: decodeURIComponent(root), path: decodeURIComponent(path) }; } catch { return null; }
}

const isAbsolutePath = (path: string): boolean => /^(\/|\\\\|[a-z]:[\\/])/i.test(path);
const toSlashes = (path: string): string => path.replace(/\\/g, "/");

/**
 * What an `<img>` in the Documents pane loads for a Markdown image's `src`.
 *
 * A relative src is the file's own folder's, as on GitHub, and a leading `/` is the space folder's,
 * as GitHub reads one against the repository. Anything with a scheme (`https:`, `data:`) or a
 * protocol-relative `//host` is left as written.
 *
 * A file outside the space (`documentPath` absolute) has no space folder, so its relative pictures
 * are asked of the preview listener at `outside` — `http://127.0.0.1:<port>/p/<token>/<documentsId>/`
 * — which serves a picture only while that workspace has the file open, and only from its folder
 * (`DocumentService.readsBesidePage`, #1621). Without `outside`, and for a Windows path, which that
 * address cannot carry, the src is left as written.
 *
 * Only the drawn element sees the result. The document keeps the src it was written with, so a save
 * never writes this URL into the file.
 */
export function documentImageSrc(src: string, documentPath: string, root: string | null, outside: string | null = null): string {
  if (src === "" || src.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
  const isOutside = isAbsolutePath(documentPath);
  if (isOutside ? !outside || !documentPath.startsWith("/") : !root) return src;
  let decoded: string;
  try { decoded = toSlashes(decodeURIComponent(src.replace(/[?#].*$/, ""))); } catch { return src; }
  if (isOutside && decoded.startsWith("/")) return src;
  const parts = decoded.startsWith("/") ? [] : toSlashes(documentPath).split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") continue;
    if (isOutside) {
      // The leading "" is the top of the disk, which nothing climbs past.
      if (part !== "..") parts.push(part);
      else if (parts.length > 1) parts.pop();
      continue;
    }
    // A climb past the folder stays in the path: main refuses it, where a clamp would show another file.
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else parts.push(part);
  }
  return isOutside ? `${outside}${parts.map(encodeURIComponent).join("/")}` : spaceImageUrl(root!, parts.join("/"));
}

/** One media file main confirmed is really there. `size` is a fact about the file on disk, so a card
 *  can say "10 MB" without the renderer having to have read it. */
export type MediaFile = { path: string; mime: string; kind: MediaKind; size: number };

/** How many candidates a single message may put to main. A message is prose, not a directory
 *  listing; past a couple of dozen names the thing being described is not "here is what I made". */
export const MAX_MEDIA_CANDIDATES = 24;

/* A path-shaped token: absolute, home-relative, or explicitly relative. Stops at whitespace and at
 * the punctuation prose wraps paths in — a trailing `.` or `,` belongs to the sentence, and a
 * closing bracket or quote belongs to the markdown around it. */
const PATH_TOKEN = /(?:~|\.{1,2})?(?:\/[^\s"'`()[\]<>|]+)+\/?/g;
/** A bare filename with an extension — what a table cell or a code span holds when the directory
 *  was named once in the surrounding prose. */
const NAME_TOKEN = /[\w][\w .@+-]*\.[A-Za-z0-9]{1,5}/g;

/** A path ending in an extension names a file; one without names a folder. */
const HAS_EXTENSION = /\.[A-Za-z0-9]{1,5}$/;

/** Trailing sentence punctuation, stripped after the match: prose ends "…in `~/Desktop/mockups/`."
 *  and the full stop is not part of the directory. A trailing `/` IS kept — it is what says the
 *  token is a directory. */
const trimEdge = (s: string): string => s.replace(/[.,;:!?)\]}'"`]+$/, "");

/**
 * Every directory a piece of text names: the folder of each path token, and each token that ends in
 * `/`. Paths stay as written (`~/` is not expanded), deduped, in order of first mention.
 *
 * For the turn-media sweep, which reads it over a tool call's input and a reply to learn where a
 * turn might have left files — `cd ~/decks && node compose.mjs` and `D=~/decks/photos; … "$D/01.png"`
 * both name a folder the session's cwd knows nothing about.
 */
export function directoriesNamedIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(PATH_TOKEN)) {
    // A shell command quotes paths for osascript as `\"$D/01.png\"`; the backslash is not the path's.
    const token = trimEdge(m[0].replace(/\\+$/, ""));
    if (token.endsWith("/")) { if (token.length > 1) out.add(token.replace(/\/+$/, "")); continue; }
    // A path without an extension is taken as the folder itself (`cd ~/decks`), not as a file in its
    // parent: a picture always has an extension, and the sweep only walks what is really a directory.
    if (!HAS_EXTENSION.test(token)) { out.add(token); continue; }
    const cut = token.lastIndexOf("/");
    if (cut > 0) out.add(token.slice(0, cut));
  }
  return [...out];
}

/** Every file path a piece of text names (a path token ending in an extension), as written. */
export function filesNamedIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(PATH_TOKEN)) {
    const token = trimEdge(m[0].replace(/\\+$/, ""));
    if (HAS_EXTENSION.test(token) && token.lastIndexOf("/") > 0) out.add(token);
  }
  return [...out];
}

/**
 * Media paths an assistant message is POINTING AT, as absolute-ish candidates for main to check.
 *
 * Harvested from the message text and nothing else. A path that merely passed through a tool result
 * is not something the agent chose to show the reader — an `ls ~/Pictures` would otherwise put forty
 * holiday photos under a message about a build script. When the agent writes "the videos are in
 * `~/Desktop/mockups/`" and lists their names, it is telling the user to go and look, and that is
 * the case this exists for.
 *
 * Two shapes are joined, because that is how agents actually write it:
 *  - a full path (`~/Desktop/mockups/clip.mp4`) is a candidate as it stands;
 *  - a bare name (`clip.mp4`) is a candidate under every DIRECTORY the same message named, and under
 *    `cwd` — which is how the screenshot's table of three filenames plus one directory in the prose
 *    above it resolves to three real files.
 *
 * Everything returned is a GUESS. Nothing is drawn until main has stat'd it, so a wrong join costs
 * one failed stat and shows nothing.
 */
export function mediaCandidatesIn(text: string, cwd: string | null): string[] {
  // A file the reply names in a `realm-file` fence is drawn as a card; it is not also played inline.
  text = text.replace(/^ {0,3}```realm-file[ \t]*\r?\n[\s\S]*?^ {0,3}```[ \t]*\r?$/gm, "");
  const dirs: string[] = [];
  const full: string[] = [];
  const names: string[] = [];
  for (const m of text.matchAll(PATH_TOKEN)) {
    const token = trimEdge(m[0]);
    if (token.endsWith("/")) { dirs.push(token); continue; }
    if (isPlayablePath(token)) full.push(token);
    // A path to a non-media file still names the DIRECTORY its siblings live in — "wrote
    // ~/out/notes.md" is how a message about a folder of renders often starts.
    else {
      const cut = token.lastIndexOf("/");
      if (cut > 0) dirs.push(token.slice(0, cut + 1));
    }
  }
  for (const m of text.matchAll(NAME_TOKEN)) {
    const name = trimEdge(m[0]);
    // Only bare names: anything with a separator was already handled above, and a `.` at the front
    // is a dotfile rather than a render.
    if (!name.includes("/") && isPlayablePath(name)) names.push(name);
  }
  if (cwd) dirs.push(cwd.endsWith("/") ? cwd : `${cwd}/`);

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (p: string) => {
    if (seen.has(p) || out.length >= MAX_MEDIA_CANDIDATES) return;
    seen.add(p); out.push(p);
  };
  // Full paths first: they are stated rather than joined, so they are the ones worth the budget.
  for (const p of full) add(p);
  for (const name of names) {
    // A name that is already the basename of a stated path is that path, not a new candidate —
    // otherwise "`clip.mp4` is in ~/out/clip.mp4" would ask about the same file twice.
    if (full.some((p) => basenameOf(p) === name)) continue;
    for (const dir of dirs) add(dir + name);
  }
  return out;
}
