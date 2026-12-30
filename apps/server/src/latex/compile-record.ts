import type { LatexCompileResult, LatexCompileState, LatexError } from "@realm/contracts";

/** What an agent may be told of one paper's last compile: never where its PDF is kept. `main` is
 *  absolute, as a compile answers with it. */
export type PaperCompile = { project: string; main: string; state: LatexCompileState; errors: LatexError[]; at: number };

const PAPERS_PER_SPACE = 20;

/**
 * Each space's last compile of each paper, for `docs_state`. Kept by the space that asked, so one
 * space's papers and errors are never read out to an agent in another.
 */
export class CompileRecord {
  private readonly bySpace = new Map<string, Map<string, PaperCompile>>();

  note(spaceId: string, result: LatexCompileResult, at = Date.now()): void {
    if (result.state === "superseded") return;
    let papers = this.bySpace.get(spaceId);
    if (!papers) { papers = new Map(); this.bySpace.set(spaceId, papers); }
    const key = `${result.project}\n${result.main}`;
    papers.delete(key);
    papers.set(key, { project: result.project, main: result.main, state: result.state, errors: result.errors, at });
    if (papers.size > PAPERS_PER_SPACE) papers.delete(papers.keys().next().value!);
  }

  /** The space's papers, the latest compile first. */
  forSpace(spaceId: string): PaperCompile[] {
    return [...(this.bySpace.get(spaceId)?.values() ?? [])].reverse();
  }
}
