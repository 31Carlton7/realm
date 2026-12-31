import { z } from "zod";

/**
 * Running a notebook's cells (specs-3.1/jupyter-notebooks.md §6). realm-server starts a headless
 * Jupyter Server per folder, on the first Run, and talks to its kernels for the window. The window
 * never sees the server's port or token: it asks through `notebooks.*` and hears back through the
 * events below.
 */

/** How the Jupyter Server is started, first match wins: the project's own `.venv` when it has
 *  `jupyter-server` in it, uv (`uv tool run`, nothing installed globally), then `jupyter` on PATH. */
export const NotebookServerViaSchema = z.enum(["venv", "uv", "jupyter"]);
export type NotebookServerVia = z.infer<typeof NotebookServerViaSchema>;

/** Which Python the kernel runs. `venv`: the project's `.venv` with ipykernel importable. `uv-project`:
 *  a uv project (`pyproject.toml` or `uv.lock`), run through `uv run --with ipykernel`. `server`: the
 *  Python the Jupyter Server itself runs on. */
export const NotebookKernelViaSchema = z.enum(["venv", "uv-project", "server"]);
export type NotebookKernelVia = z.infer<typeof NotebookKernelViaSchema>;

/**
 * Whether this Mac can run a notebook's cells, and how. `server` null means Realm found no way to
 * start Jupyter; `canInstallUv` then says whether the one action on offer is installing uv, which
 * only ever happens on the person's confirm (`notebooks.installUv`).
 */
export const NotebookSetupSchema = z.object({
  server: NotebookServerViaSchema.nullable(),
  kernel: NotebookKernelViaSchema.nullable(),
  canInstallUv: z.boolean(),
  installing: z.boolean(),
  /** What the last uv install said when it failed, verbatim; null otherwise. */
  installError: z.string().nullable(),
});
export type NotebookSetup = z.infer<typeof NotebookSetupSchema>;

export const KernelStateSchema = z.enum(["starting", "idle", "busy", "restarting", "dead"]);
export type KernelState = z.infer<typeof KernelStateSchema>;

export const NotebookKernelSchema = z.object({
  kernelId: z.string(),
  displayName: z.string(),
  state: KernelStateSchema,
  /** The notebook it runs, absolute. */
  path: z.string(),
});
export type NotebookKernel = z.infer<typeof NotebookKernelSchema>;

/**
 * One output exactly as nbformat 4 stores it (`output_type` with its own fields), so writing a run
 * back into the `.ipynb` copies it through unchanged. The page draws it through the same parse a
 * saved output takes.
 */
export const NotebookOutputSchema = z.object({ output_type: z.enum(["stream", "display_data", "execute_result", "error"]) }).passthrough();
export type NotebookOutput = z.infer<typeof NotebookOutputSchema>;

/** Where one cell's run stands. `failed`: the code raised. `aborted`: it never ran, because a cell
 *  before it failed, the kernel was interrupted or restarted, or it died. */
export const CellRunStateSchema = z.enum(["queued", "running", "done", "failed", "aborted"]);
export type CellRunState = z.infer<typeof CellRunStateSchema>;
