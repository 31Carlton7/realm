import { describe, expect, it } from "vitest";
import type { LatexCompileResult } from "@realm/contracts";
import { CompileRecord } from "./compile-record";

const result = (project: string, state: LatexCompileResult["state"]): LatexCompileResult =>
  ({ state, project, main: `${project}/main.tex`, pdfPath: null, synctexPath: null, errors: [], log: "", durationMs: 1, confined: true });

describe("CompileRecord", () => {
  it("keeps each space's papers apart, latest first, one row per paper", () => {
    const r = new CompileRecord();
    r.note("a", result("/a/one", "failed"), 1);
    r.note("b", result("/b/two", "ok"), 2);
    r.note("a", result("/a/three", "ok"), 3);
    r.note("a", result("/a/one", "ok"), 4);
    expect(r.forSpace("a").map((p) => [p.project, p.state])).toEqual([["/a/one", "ok"], ["/a/three", "ok"]]);
    expect(r.forSpace("b").map((p) => p.project)).toEqual(["/b/two"]);
    expect(r.forSpace("c")).toEqual([]);
  });

  it("skips a superseded compile and keeps at most 20 papers a space", () => {
    const r = new CompileRecord();
    r.note("a", result("/a/p", "superseded"));
    expect(r.forSpace("a")).toEqual([]);
    for (let i = 0; i < 25; i++) r.note("a", result(`/a/p${i}`, "ok"));
    expect(r.forSpace("a")).toHaveLength(20);
    expect(r.forSpace("a")[19]!.project).toBe("/a/p5");
  });
});
