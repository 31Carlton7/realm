import { z } from "zod";

/**
 * The LaTeX engine Realm manages (`apps/server/src/latex`): one pinned Tectonic, downloaded into
 * `<REALM_HOME>/latex` only when the person presses the button, and the compiles that run on it.
 */

/** `missing`: no engine on disk, and nothing is downloading. `installing`: the download or unpack is
 *  under way, with `receivedBytes` of `totalBytes`. `ready`: the pinned engine is on disk. `failed`:
 *  the last install did not finish, and `error` says why; installing again starts over.
 *  `unsupported`: this platform and CPU have no pinned build, or compiles here could not be
 *  sandboxed (Linux, Windows, a Mac without sandbox-exec), so Realm neither installs nor compiles. */
export const LatexEngineStateSchema = z.enum(["missing", "installing", "ready", "failed", "unsupported"]);
export type LatexEngineState = z.infer<typeof LatexEngineStateSchema>;

export const LatexEngineStatusSchema = z.object({
  state: LatexEngineStateSchema,
  /** The pinned Tectonic version, such as "0.17.0". */
  version: z.string(),
  /** The size of the download, known before it starts. Null when this platform has no pinned build. */
  totalBytes: z.number().int().nonnegative().nullable(),
  /** How much of the download has arrived. 0 unless installing. */
  receivedBytes: z.number().int().nonnegative(),
  error: z.string().nullable(),
  /** Whether compiles on this machine run inside a sandbox. When false the state is `unsupported`:
   *  Realm does not compile unconfined. */
  confined: z.boolean(),
});
export type LatexEngineStatus = z.infer<typeof LatexEngineStatusSchema>;

/** One error out of TeX's log. `file` is relative to the project folder, `/`-separated, and null
 *  when the error is in a file outside it (a package) or the log does not say. `plainMessage` is
 *  Realm's words for the common errors and TeX's own line for the rest; `texMessage` is always
 *  TeX's line. */
export const LatexErrorSchema = z.object({
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  plainMessage: z.string(),
  texMessage: z.string(),
});
export type LatexError = z.infer<typeof LatexErrorSchema>;

/** `ok`: a new PDF is in place. `failed`: TeX stopped on an error, and the last good PDF (if any)
 *  stays where it was. `superseded`: a newer compile of the same project was asked for, so this
 *  one was stopped or its result dropped; the newer one answers. `timeout`: it ran past its time
 *  and was stopped. */
export const LatexCompileStateSchema = z.enum(["ok", "failed", "superseded", "timeout"]);
export type LatexCompileState = z.infer<typeof LatexCompileStateSchema>;

export const LatexCompileResultSchema = z.object({
  state: LatexCompileStateSchema,
  /** The project folder and main file as resolved, symlinks followed. */
  project: z.string(),
  main: z.string(),
  /** The last good PDF and its SyncTeX file: the new ones after `ok`, the earlier ones otherwise,
   *  and null when this project has never compiled. */
  pdfPath: z.string().nullable(),
  synctexPath: z.string().nullable(),
  errors: z.array(LatexErrorSchema),
  /** TeX's log, or Tectonic's own output when TeX did not get as far as writing one. Untrusted text:
   *  show it as plain text. Empty for `superseded`. */
  log: z.string(),
  durationMs: z.number().int().nonnegative(),
  confined: z.boolean(),
});
export type LatexCompileResult = z.infer<typeof LatexCompileResultSchema>;

export const LatexCompileParamsSchema = z.object({
  /** The space asking. The project must be inside one of its folders, symlinks followed. */
  spaceId: z.string().min(1),
  /** The project folder, absolute. */
  project: z.string().min(1),
  /** The main `.tex` file, absolute or relative to `project`. Must be inside it, symlinks followed. */
  main: z.string().min(1),
  /** Overrides the wall-clock limit. Without it a compile gets 60 s, or 5 minutes when the project
   *  has no last good PDF yet, since that run fetches the packages the paper uses. */
  timeoutMs: z.number().int().min(1_000).max(600_000).optional(),
});
export type LatexCompileParams = z.infer<typeof LatexCompileParamsSchema>;

export const LatexMainFileParamsSchema = z.object({
  spaceId: z.string().min(1),
  /** The open `.tex` file, absolute. */
  path: z.string().min(1),
});
export type LatexMainFileParams = z.infer<typeof LatexMainFileParamsSchema>;

/** The paper a `.tex` file is part of: the file itself when it has a `\documentclass`, the file its
 *  `% !TEX root` line names, or a main file in its folder or one above that pulls it in. */
export const LatexMainFileSchema = z.object({
  /** The main file's folder, symlinks followed: what `latex.compile` takes as `project`. */
  project: z.string(),
  /** The main file's name in `project`. */
  main: z.string(),
  /** The main file and every file it pulls in, absolute, symlinks followed. */
  files: z.array(z.string()),
});
export type LatexMainFile = z.infer<typeof LatexMainFileSchema>;

/** A paper's last good build, named as `latex.compile` names it. */
const LatexBuildParams = {
  spaceId: z.string().min(1),
  project: z.string().min(1),
  main: z.string().min(1),
};

/** From a line of one of the paper's files to the place it made in the PDF. */
export const LatexSyncToPdfParamsSchema = z.object({
  ...LatexBuildParams,
  /** The source file, absolute. Must be one of the paper's files in this build. */
  file: z.string().min(1),
  line: z.number().int().positive(),
});
export type LatexSyncToPdfParams = z.infer<typeof LatexSyncToPdfParamsSchema>;

/** A place on the PDF: `page` from 0, and a box in PDF points from the page's top left corner as TeX
 *  laid it out, before any rotation the page has. `line` is the line that made it, which is the one
 *  asked for unless that line made nothing and the nearest one that did is shown instead. */
export const LatexPdfPlaceSchema = z.object({
  page: z.number().int().nonnegative(),
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
  line: z.number().int().positive(),
});
export type LatexPdfPlace = z.infer<typeof LatexPdfPlaceSchema>;

/** From a point on the PDF to the source line that made it. */
export const LatexSyncToSourceParamsSchema = z.object({
  ...LatexBuildParams,
  page: z.number().int().nonnegative(),
  /** PDF points from the page's top left corner, unrotated, as in `LatexPdfPlace`. */
  x: z.number().finite(),
  y: z.number().finite(),
});
export type LatexSyncToSourceParams = z.infer<typeof LatexSyncToSourceParamsSchema>;

export const LatexSourcePlaceSchema = z.object({
  /** The file, relative to the paper's folder, `/`-separated. Always one of the paper's own files. */
  file: z.string(),
  line: z.number().int().positive(),
});
export type LatexSourcePlace = z.infer<typeof LatexSourcePlaceSchema>;

/** The whole paper as a ZIP, for the person to save somewhere. */
export const LatexExportPaperParamsSchema = z.object(LatexBuildParams);
export type LatexExportPaperParams = z.infer<typeof LatexExportPaperParamsSchema>;

/** Why a file the paper names is not in the ZIP. `missing`: not there, or not a plain file.
 *  `outside`: outside the paper's folder or the space's folders. `private`: a file that holds secrets. */
export const LatexLeftOutSchema = z.object({
  name: z.string(),
  why: z.enum(["missing", "outside", "private"]),
});
export type LatexLeftOut = z.infer<typeof LatexLeftOutSchema>;

export const LatexExportPaperSchema = z.object({
  /** The ZIP, absolute, in the paper's own build folder; its name is the one the save dialog offers. */
  path: z.string(),
  /** What it holds, relative to the paper's folder, `/`-separated. */
  files: z.array(z.string()),
  left: z.array(LatexLeftOutSchema),
});
export type LatexExportPaper = z.infer<typeof LatexExportPaperSchema>;
