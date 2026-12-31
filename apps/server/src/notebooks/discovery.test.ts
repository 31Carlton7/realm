import { describe, expect, it } from "vitest";
import { planJupyter, projectDir, projectKernelName } from "./discovery";
import type { NotebookMachine } from "./machine";

/** A machine of named files and binaries; `importable` lists the Pythons that have ipykernel. */
const machine = (o: { files?: string[]; bins?: Record<string, string>; importable?: string[] } = {}): NotebookMachine => ({
  platform: "darwin",
  which: (bin) => o.bins?.[bin] ?? null,
  exists: (p) => (o.files ?? []).includes(p),
  imports: async (python) => (o.importable ?? []).includes(python),
  installUv: async () => {},
  freePort: async () => 0,
  startServer: () => { throw new Error("discovery starts nothing"); },
  writeFile: () => {},
});

const NB = "/space/proj/nb/a.ipynb";

describe("planJupyter", () => {
  it("finds nothing on a machine with no uv, no jupyter and no project", async () => {
    expect(await planJupyter(NB, null, machine())).toEqual({ server: null, kernel: null });
  });

  it("runs the server through uv tool run, and the server's own kernel, when the notebook has no project", async () => {
    const plan = await planJupyter(NB, null, machine({ bins: { uv: "/u/uv", jupyter: "/j/jupyter" } }));
    expect(plan.server).toEqual({ via: "uv", argv: ["/u/uv", "tool", "run", "--from", "jupyter-server", "--with", "ipykernel", "jupyter-server"] });
    expect(plan.kernel).toEqual({ via: "server", name: "python3", displayName: null, argv: null });
  });

  it("falls back to jupyter on PATH without uv", async () => {
    const plan = await planJupyter(NB, null, machine({ bins: { jupyter: "/j/jupyter" } }));
    expect(plan.server).toEqual({ via: "jupyter", argv: ["/j/jupyter", "server"] });
  });

  it("prefers the project's own jupyter-server and runs its .venv when ipykernel imports there", async () => {
    const files = ["/space/proj/.venv", "/space/proj/.venv/bin/jupyter-server", "/space/proj/.venv/bin/python"];
    const plan = await planJupyter(NB, null, machine({ files, bins: { uv: "/u/uv" }, importable: ["/space/proj/.venv/bin/python"] }));
    expect(plan.server).toEqual({ via: "venv", argv: ["/space/proj/.venv/bin/jupyter-server"] });
    expect(plan.kernel).toEqual({
      via: "venv", name: projectKernelName("venv", "/space/proj"), displayName: "Python (.venv)",
      argv: ["/space/proj/.venv/bin/python", "-m", "ipykernel_launcher", "-f", "{connection_file}"],
    });
  });

  it("runs a uv project through uv run when its .venv has no ipykernel", async () => {
    const files = ["/space/proj/pyproject.toml", "/space/proj/.venv", "/space/proj/.venv/bin/python"];
    const plan = await planJupyter(NB, null, machine({ files, bins: { uv: "/u/uv" } }));
    expect(plan.kernel).toEqual({
      via: "uv-project", name: projectKernelName("uv-project", "/space/proj"), displayName: "Python (uv project)",
      argv: ["/u/uv", "run", "--project", "/space/proj", "--with", "ipykernel", "python", "-m", "ipykernel_launcher", "-f", "{connection_file}"],
    });
  });

  it("does not take a project's kernel without a server to run it in", async () => {
    const files = ["/space/proj/.venv", "/space/proj/.venv/bin/python"];
    const plan = await planJupyter(NB, null, machine({ files, importable: ["/space/proj/.venv/bin/python"] }));
    expect(plan.server).toBeNull();
    expect(plan.kernel?.via).toBe("venv");
  });
});

describe("projectDir", () => {
  it("stops at the space's folder", () => {
    const m = machine({ files: ["/pyproject.toml"] });
    expect(projectDir("/space/nb/a.ipynb", "/space", m)).toBeNull();
    expect(projectDir("/space/nb/a.ipynb", null, m)).toBe("/");
  });

  it("takes the nearest folder with a project file", () => {
    const m = machine({ files: ["/space/uv.lock", "/space/nb/pyproject.toml"] });
    expect(projectDir("/space/nb/deep/a.ipynb", "/space", m)).toBe("/space/nb");
  });
});

describe("projectKernelName", () => {
  it("names the same folder the same way every time, and two folders apart", () => {
    expect(projectKernelName("venv", "/a")).toBe(projectKernelName("venv", "/a"));
    expect(projectKernelName("venv", "/a")).not.toBe(projectKernelName("venv", "/b"));
    expect(projectKernelName("venv", "/a")).toMatch(/^realm-venv-[0-9a-f]{12}$/);
  });
});
