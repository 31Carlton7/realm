import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { NotebookKernelVia, NotebookServerVia } from "@realm/contracts";
import type { NotebookMachine } from "./machine";

/**
 * How to run a notebook's cells on this machine (specs-3.1/jupyter-notebooks.md §6.2): which command
 * starts the Jupyter Server, and which Python the kernel runs. Found fresh on each ask and never
 * written anywhere: a `.venv` made a minute ago counts at once.
 */
export type JupyterPlan = {
  server: { via: NotebookServerVia; argv: string[] } | null;
  kernel: { via: NotebookKernelVia; name: string; displayName: string | null; argv: string[] | null } | null;
};

/** The kernel every ipykernel install registers, used when the project brings no Python of its own. */
export const DEFAULT_KERNEL = "python3";

/**
 * The folder the notebook's project lives in: the nearest one up from the notebook with a `.venv`, a
 * `pyproject.toml` or a `uv.lock`, stopping at `stop` (the space's folder) when the notebook is under
 * it. Null when there is none.
 */
export function projectDir(notebook: string, stop: string | null, m: Pick<NotebookMachine, "exists">): string | null {
  for (let dir = dirname(notebook); ; dir = dirname(dir)) {
    if (["pyproject.toml", "uv.lock", ".venv"].some((f) => m.exists(join(dir, f)))) return dir;
    if (dir === stop || dirname(dir) === dir) return null;
  }
}

/** The kernelspec name Realm registers for a project, the same for the same folder every time. */
export const projectKernelName = (via: "venv" | "uv-project", dir: string) =>
  `realm-${via === "venv" ? "venv" : "uv"}-${createHash("sha256").update(dir).digest("hex").slice(0, 12)}`;

export async function planJupyter(notebook: string, stop: string | null, m: NotebookMachine): Promise<JupyterPlan> {
  const project = projectDir(notebook, stop, m);
  const venvBin = project ? join(project, ".venv", "bin") : null;
  const uv = m.which("uv");
  const jupyter = m.which("jupyter");

  const server: JupyterPlan["server"] =
    venvBin && m.exists(join(venvBin, "jupyter-server")) ? { via: "venv", argv: [join(venvBin, "jupyter-server")] }
    : uv ? { via: "uv", argv: [uv, "tool", "run", "--from", "jupyter-server", "--with", "ipykernel", "jupyter-server"] }
    : jupyter ? { via: "jupyter", argv: [jupyter, "server"] }
    : null;

  let kernel: JupyterPlan["kernel"] = null;
  const python = venvBin ? join(venvBin, "python") : null;
  if (project && python && m.exists(python) && (await m.imports(python, "ipykernel"))) {
    kernel = {
      via: "venv", name: projectKernelName("venv", project), displayName: "Python (.venv)",
      argv: [python, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
    };
  } else if (project && uv && (m.exists(join(project, "pyproject.toml")) || m.exists(join(project, "uv.lock")))) {
    kernel = {
      via: "uv-project", name: projectKernelName("uv-project", project), displayName: "Python (uv project)",
      argv: [uv, "run", "--project", project, "--with", "ipykernel", "python", "-m", "ipykernel_launcher", "-f", "{connection_file}"],
    };
  } else if (server) {
    kernel = { via: "server", name: DEFAULT_KERNEL, displayName: null, argv: null };
  }
  return { server, kernel };
}
