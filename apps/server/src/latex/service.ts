import type { LatexCompileParams, LatexCompileResult, LatexEngineStatus } from "@realm/contracts";
import { LatexCompiler, type LatexCompilerDeps } from "./compile";
import { TectonicEngine, type TectonicEngineDeps } from "./engine";

/** The `latex.*` methods: the engine's install and the compiles on it. */
export class LatexService {
  readonly engine: TectonicEngine;
  readonly compiler: LatexCompiler;
  private readonly publishCompiled: (result: LatexCompileResult) => void;

  constructor(d: {
    home: string;
    /** The person's home folder, which is refused as a project. */
    userHome?: string;
    platform?: string;
    arch?: string;
    /** Whether macOS's sandbox applies on this machine (`ExecutionSandboxService.availability`). */
    sandboxAvailable: () => boolean;
    publishStatus: (status: LatexEngineStatus) => void;
    publishCompiled: (result: LatexCompileResult) => void;
    fetch?: TectonicEngineDeps["fetch"];
    unpack?: TectonicEngineDeps["unpack"];
    compiler?: Partial<Pick<LatexCompilerDeps, "spawn" | "killGroup" | "killChild" | "setTimeout" | "clearTimeout" | "now">>;
  }) {
    const platform = d.platform ?? process.platform;
    const confined = () => platform === "darwin" && d.sandboxAvailable();
    this.engine = new TectonicEngine({ home: d.home, platform, arch: d.arch, fetch: d.fetch, unpack: d.unpack, confined, publish: d.publishStatus });
    this.compiler = new LatexCompiler({
      home: d.home, userHome: d.userHome, platform, confined,
      binary: () => this.engine.binary(),
      cacheDir: () => this.engine.cacheDir(),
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

  async compile(p: LatexCompileParams): Promise<LatexCompileResult> {
    const result = await this.compiler.compile(p);
    if (result.state !== "superseded") this.publishCompiled(result);
    return result;
  }

  stop(): void {
    this.engine.cancelInstall();
    this.compiler.stopAll();
  }
}
