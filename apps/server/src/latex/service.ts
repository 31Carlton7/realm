import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, relative, sep } from "node:path";
import { isSecretPath, type LatexCompileParams, type LatexCompileResult, type LatexEngineStatus, type LatexExportPaper, type LatexExportPaperParams, type LatexMainFile, type LatexMainFileParams, type LatexPaperFiles, type LatexPaperFilesParams, type LatexPdfPlace, type LatexSourcePlace, type LatexSyncToPdfParams, type LatexSyncToSourceParams } from "@realm/contracts";
import { relInRoot } from "../documents/paths";
import { RpcError } from "../store/rows";
import { LatexCompiler, resolveProject, type LatexCompilerDeps } from "./compile";
import { TectonicEngine, type TectonicEngineDeps } from "./engine";
import { CompileRecord, type PaperCompile } from "./compile-record";
import { exportPaper } from "./export";
import { MainFileSearch, TexSources } from "./main-file";
import { paperFiles, TexFactsCache } from "./paper-files";
import { SyncTexCache, type SyncTex } from "./synctex";

/** The `latex.*` methods: the engine's install and the compiles on it. */
export class LatexService {
  readonly engine: TectonicEngine;
  readonly compiler: LatexCompiler;
  private readonly publishCompiled: (result: LatexCompileResult) => void;
  private readonly spaceFolders: (spaceId: string) => string[];
  private readonly userHome: string | undefined;
  private readonly confined: () => boolean;
  private readonly sources = new TexSources();
  private readonly synctex = new SyncTexCache();
  private readonly facts = new TexFactsCache();
  private readonly compiled = new CompileRecord();

  constructor(d: {
    home: string;
    /** The person's home folder, which is refused as a project. */
    userHome?: string;
    platform?: string;
    arch?: string;
    /** Whether macOS's sandbox applies on this machine (`ExecutionSandboxService.availability`). */
    sandboxAvailable: () => boolean;
    /** The folders a space works in (its checkout and worktrees). Throws for an unknown space. */
    spaceFolders: (spaceId: string) => string[];
    publishStatus: (status: LatexEngineStatus) => void;
    publishCompiled: (result: LatexCompileResult) => void;
    fetch?: TectonicEngineDeps["fetch"];
    unpack?: TectonicEngineDeps["unpack"];
    compiler?: Partial<Pick<LatexCompilerDeps, "spawn" | "killGroup" | "killChild" | "setTimeout" | "clearTimeout" | "now">>;
  }) {
    const platform = d.platform ?? process.platform;
    const confined = () => platform === "darwin" && d.sandboxAvailable();
    this.confined = confined;
    this.spaceFolders = d.spaceFolders;
    this.userHome = d.userHome;
    this.engine = new TectonicEngine({ home: d.home, platform, arch: d.arch, fetch: d.fetch, unpack: d.unpack, confined, publish: d.publishStatus });
    this.compiler = new LatexCompiler({
      home: d.home, userHome: d.userHome, platform, confined,
      binary: () => this.engine.binary(),
      installed: () => this.engine.installed(),
      ...d.compiler,
    });
    this.publishCompiled = d.publishCompiled;
  }

  status(): LatexEngineStatus {
    return this.engine.status();
  }

  install(): LatexEngineStatus {
    return this.engine.install();
  }

  cancelInstall(): LatexEngineStatus {
    return this.engine.cancelInstall();
  }

  /**
   * Refuses before anything runs when the compile could not be confined: off the Mac a document's
   * `\openout` writes wherever the person can, so there is no compile there at all. And the project
   * must sit in one of the space's own folders once symlinks are followed, so a session can only
   * compile what its space holds, never a secret.
   */
  async compile(p: LatexCompileParams): Promise<LatexCompileResult> {
    if (!this.confined()) throw new RpcError("LATEX_UNCONFINED", "Realm makes PDFs only where it can sandbox the compile, which is macOS with sandbox-exec.");
    const { project, main } = this.paper(p);
    const result = await this.compiler.compile({ spaceId: p.spaceId, project, main: relative(project, main), timeoutMs: p.timeoutMs });
    if (result.state !== "superseded") this.publishCompiled(result);
    this.compiled.note(p.spaceId, result);
    return result;
  }

  /** The last compile of each of the space's papers, for an agent in that space. */
  compilesForSpace(spaceId: string): PaperCompile[] {
    return this.compiled.forSpace(spaceId);
  }

  /**
   * The paper's folder and main file, symlinks followed, once the folder is found inside one of the
   * space's folders. The folder that was checked is the one used: p.project again would follow a
   * symlink swapped in after the check.
   */
  private paper(p: { spaceId: string; project: string; main: string }): { project: string; main: string } {
    const real = isAbsolute(p.project) ? realOrNull(p.project) : null;
    const inSpace = real !== null && this.spaceFolders(p.spaceId).some((folder) => {
      const root = realOrNull(folder);
      return root !== null && relInRoot(root, real) !== null;
    });
    if (!inSpace) throw new RpcError("BAD_PATH", `${p.project} is not in this space's folders`);
    const paper = resolveProject(real, p.main, this.userHome ?? homedir());
    if (isSecretPath(paper.project) || isSecretPath(paper.main)) throw new RpcError("BAD_PATH", `${p.project} holds secrets, so Realm does not compile it`);
    return paper;
  }

  /** The SyncTeX of the paper's last good build, read on the first jump and kept for the next ones.
   *  Never a path the window names: the build folder is the one `compile` writes for this paper. */
  private async built(p: { spaceId: string; project: string; main: string }): Promise<{ project: string; sync: SyncTex } | null> {
    const { project, main } = this.paper(p);
    const sync = await this.synctex.get(this.compiler.synctexOf(p.spaceId, project, relative(project, main)), project);
    return sync ? { project, sync } : null;
  }

  /** Where a line of one of the paper's files is in its PDF. Null when the build made nothing from that
   *  file, there is no build yet, or its SyncTeX could not be read. */
  async syncToPdf(p: LatexSyncToPdfParams): Promise<LatexPdfPlace | null> {
    if (!isAbsolute(p.file) || p.file.includes("\0")) return null;
    const file = realOrNull(p.file);
    const b = await this.built(p);
    if (!b || !file || relInRoot(b.project, file) === null) return null;
    return b.sync.toPdf(file, p.line);
  }

  /** The source line that made a point on the PDF, as a file in the paper's folder. */
  async syncToSource(p: LatexSyncToSourceParams): Promise<LatexSourcePlace | null> {
    const b = await this.built(p);
    const at = b?.sync.toSource(p.page, p.x, p.y);
    if (!b || !at) return null;
    const rel = relative(b.project, at.file);
    if (rel.startsWith("..") || isAbsolute(rel)) return null;
    return { file: rel.split(sep).join("/"), line: at.line };
  }

  /**
   * The paper an open `.tex` belongs to, for the pane to compile in its place. Null when the file is
   * not a `.tex` inside the space's folders, is a secret, or no main file was found: the pane then
   * compiles the file alone. Reads only inside the space's folders, symlinks followed.
   */
  mainFile(p: LatexMainFileParams): LatexMainFile | null {
    if (!isAbsolute(p.path) || p.path.includes("\0")) return null;
    const file = realOrNull(p.path);
    // Anything but a regular file, such as a named pipe called x.tex, or a file gone since, reads as
    // nothing in the search (TexSources), so the answer is null.
    if (file === null || isSecretPath(file) || extname(file).toLowerCase() !== ".tex") return null;
    const roots = this.spaceFolders(p.spaceId).map(realOrNull).filter((r): r is string => r !== null);
    if (!roots.some((root) => relInRoot(root, file) !== null)) return null;
    return new MainFileSearch(roots, this.sources).find(file);
  }

  /** The paper's files and outline as on disk, for the column beside the source. Same checks as a
   *  compile: the paper's folder must be in the space's folders, and its main file in that folder. */
  paperFiles(p: LatexPaperFilesParams): LatexPaperFiles {
    const { main } = this.paper(p);
    const roots = this.spaceFolders(p.spaceId).map(realOrNull).filter((r): r is string => r !== null);
    return paperFiles(roots, main, this.facts);
  }

  /** The paper as a ZIP in its own build folder (export.ts), with the same checks as a compile. */
  async exportPaper(p: LatexExportPaperParams): Promise<LatexExportPaper> {
    const { project, main } = this.paper(p);
    const roots = this.spaceFolders(p.spaceId).map(realOrNull).filter((r): r is string => r !== null);
    return exportPaper({ project, main, roots, build: this.compiler.buildOf(p.spaceId, project, relative(project, main)), facts: this.facts });
  }

  stop(): void {
    this.engine.cancelInstall();
    this.compiler.stopAll();
  }
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}
