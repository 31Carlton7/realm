import type { CellRunState, EventPayload, KernelState, NotebookKernel, NotebookOutput, NotebookSetup } from "@realm/contracts";

/** The calls a notebook's page makes to run its cells (`notebooks.*`, contracts/rpc.ts). */
export type NotebooksApi = {
  notebookSetup(path: string): Promise<NotebookSetup>;
  /** Only ever called from the confirm card's Install uv. */
  notebookInstallUv(path: string): Promise<NotebookSetup>;
  notebookKernelStart(spaceId: string, path: string): Promise<NotebookKernel>;
  notebookKernels(): Promise<NotebookKernel[]>;
  notebookRun(kernelId: string, cellId: string, code: string): Promise<void>;
  notebookInterrupt(kernelId: string): Promise<void>;
  notebookRestart(kernelId: string): Promise<void>;
};

/** One output as the kernel sent it, with the display a later update may replace. */
export type RunOutput = { output: NotebookOutput; displayId: string | null };

/** A cell's latest run in this window. Its outputs stand in for the file's until the file has them. */
export type CellRun = {
  state: CellRunState;
  count: number | null;
  outputs: RunOutput[];
  /** The code asked to clear with `wait`: the outputs go when the next one arrives. */
  clearOnNext: boolean;
};

export type NotebookRun = {
  /** The kernel running this notebook, once one has started; its state is `notebookKernelStates`. */
  kernel: { kernelId: string; displayName: string } | null;
  starting: boolean;
  /** Set when there is no way to start Jupyter: the confirm card shows until it is answered. */
  setup: NotebookSetup | null;
  /** The cells that were asked to run when the card came up, run once uv is in. */
  waiting: { id: string; code: string }[];
  /** Why the kernel would not start, as the server put it. */
  error: string | null;
  cells: Record<string, CellRun>;
};

export type NotebooksSlice = {
  /** By the notebook's absolute path. */
  notebookRuns: Record<string, NotebookRun>;
  /** By kernel: its state from `notebooks.status`, which can arrive before its start answers. */
  notebookKernelStates: Record<string, KernelState>;

  /** Runs `cells` in order, starting the notebook's kernel first if it has none. With no way to start
   *  Jupyter it runs nothing and puts up the confirm card instead. */
  runNotebookCells(spaceId: string, path: string, cells: { id: string; code: string }[]): Promise<void>;
  interruptNotebook(path: string): Promise<void>;
  restartNotebook(path: string): Promise<void>;
  /** The confirm card's Install uv, and nothing else: installs uv, then runs the cells that waited. */
  installUvForNotebook(spaceId: string, path: string): Promise<void>;
  dismissNotebookSetup(path: string): void;
  /** Picks up the kernels already running, after a reload. */
  loadNotebookKernels(): Promise<void>;
  applyNotebookStatus(e: EventPayload<"notebooks.status">): void;
  applyNotebookOutput(e: EventPayload<"notebooks.output">): void;
  applyNotebookClear(e: EventPayload<"notebooks.clear">): void;
  applyNotebookCell(e: EventPayload<"notebooks.cell">): void;
  applyNotebookSetup(setup: NotebookSetup): void;
  /** The file on disk has this run of the cell, so the page draws the file's again. A run that has
   *  since been replaced by a newer one stays. */
  forgetNotebookCellRun(path: string, cellId: string, run: CellRun): void;
};

const EMPTY_RUN: NotebookRun = { kernel: null, starting: false, setup: null, waiting: [], error: null, cells: {} };
const EMPTY_CELL: CellRun = { state: "queued", count: null, outputs: [], clearOnNext: false };

/** A run's next output. `replace` is an update to a display: every output with its id, in any cell of
 *  the notebook, takes the new one in its place, and a display nobody shows is not added. */
export function withOutput(cells: Record<string, CellRun>, cellId: string, next: RunOutput, replace: boolean): Record<string, CellRun> {
  if (replace) {
    if (next.displayId === null) return cells;
    const out: Record<string, CellRun> = {};
    for (const [id, cell] of Object.entries(cells)) {
      out[id] = cell.outputs.some((o) => o.displayId === next.displayId)
        ? { ...cell, outputs: cell.outputs.map((o) => (o.displayId === next.displayId ? next : o)) }
        : cell;
    }
    return out;
  }
  const cell = cells[cellId] ?? EMPTY_CELL;
  const kept = cell.clearOnNext ? [] : cell.outputs;
  return { ...cells, [cellId]: { ...cell, outputs: [...kept, next], clearOnNext: false } };
}

export function withClear(cells: Record<string, CellRun>, cellId: string, wait: boolean): Record<string, CellRun> {
  const cell = cells[cellId] ?? EMPTY_CELL;
  return { ...cells, [cellId]: wait ? { ...cell, clearOnNext: true } : { ...cell, outputs: [], clearOnNext: false } };
}

/** Queued is a fresh run, which clears what the last one printed, as Jupyter does. */
export function withCellState(cells: Record<string, CellRun>, cellId: string, state: CellRunState, count: number | null): Record<string, CellRun> {
  const cell = cells[cellId];
  if (state === "queued" || !cell) return { ...cells, [cellId]: { ...EMPTY_CELL, state, count } };
  return { ...cells, [cellId]: { ...cell, state, count: count ?? cell.count } };
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Host = NotebooksSlice;

export function notebooksSlice<S extends Host>(api: NotebooksApi, get: () => S, set: (partial: Partial<NotebooksSlice>) => void): NotebooksSlice {
  const runOf = (path: string): NotebookRun => get().notebookRuns[path] ?? EMPTY_RUN;
  const put = (path: string, patch: Partial<NotebookRun>) =>
    set({ notebookRuns: { ...get().notebookRuns, [path]: { ...runOf(path), ...patch } } });
  const pathOf = (kernelId: string): string | null =>
    Object.entries(get().notebookRuns).find(([, run]) => run.kernel?.kernelId === kernelId)?.[0] ?? null;
  const onKernel = (kernelId: string, fn: (path: string, run: NotebookRun) => void) => {
    const path = pathOf(kernelId);
    if (path !== null) fn(path, runOf(path));
  };
  const live = (path: string): string | null => {
    const kernel = runOf(path).kernel;
    return kernel && get().notebookKernelStates[kernel.kernelId] !== "dead" ? kernel.kernelId : null;
  };
  const setState = (kernelId: string, state: KernelState) => set({ notebookKernelStates: { ...get().notebookKernelStates, [kernelId]: state } });
  /** A restart in flight, by notebook. Jupyter answers it once the new kernel is up, and a cell sent
   *  before then would go to the kernel being replaced. */
  const restarts = new Map<string, Promise<void>>();
  const adopt = (k: NotebookKernel) => {
    put(k.path, { kernel: { kernelId: k.kernelId, displayName: k.displayName }, starting: false, error: null });
    if (!(k.kernelId in get().notebookKernelStates)) setState(k.kernelId, k.state);
  };

  return {
    notebookRuns: {}, notebookKernelStates: {},

    async runNotebookCells(spaceId, path, cells) {
      if (cells.length === 0) return;
      // The kernel is still starting: hold these behind the ones that started it.
      if (runOf(path).starting) return put(path, { waiting: [...runOf(path).waiting, ...cells] });
      let kernelId = live(path);
      put(path, { starting: kernelId === null, error: null, waiting: [] });
      try {
        await restarts.get(path);
        let queued: NotebookRun["waiting"] = [];
        if (!kernelId) {
          const setup = await api.notebookSetup(path);
          if (setup.server === null) return put(path, { starting: false, setup, waiting: [...cells, ...runOf(path).waiting] });
          const k = await api.notebookKernelStart(spaceId, path);
          adopt(k);
          kernelId = k.kernelId;
          queued = runOf(path).waiting;
          put(path, { waiting: [] });
        }
        for (const cell of [...cells, ...queued]) await api.notebookRun(kernelId, cell.id, cell.code);
      } catch (e) {
        put(path, { starting: false, error: message(e), waiting: [] });
      }
    },
    async interruptNotebook(path) {
      const kernelId = live(path);
      if (kernelId) await api.notebookInterrupt(kernelId).catch((e) => put(path, { error: message(e) }));
    },
    async restartNotebook(path) {
      const kernelId = live(path);
      if (!kernelId || restarts.has(path)) return;
      setState(kernelId, "restarting");
      const done = api.notebookRestart(kernelId)
        .catch((e) => put(path, { error: message(e) }))
        .finally(() => {
          restarts.delete(path);
          if (get().notebookKernelStates[kernelId] === "restarting") setState(kernelId, "idle");
        });
      restarts.set(path, done);
      await done;
    },
    async installUvForNotebook(spaceId, path) {
      const before = runOf(path).setup;
      if (!before) return;
      put(path, { setup: { ...before, installing: true, installError: null } });
      let setup: NotebookSetup;
      try {
        setup = await api.notebookInstallUv(path);
      } catch (e) {
        put(path, { setup: { ...before, installing: false, installError: message(e) } });
        return;
      }
      if (setup.server === null) return put(path, { setup });
      const waiting = runOf(path).waiting;
      put(path, { setup: null, waiting: [] });
      await get().runNotebookCells(spaceId, path, waiting);
    },
    dismissNotebookSetup(path) { put(path, { setup: null, waiting: [] }); },
    async loadNotebookKernels() {
      for (const k of await api.notebookKernels()) if (!runOf(k.path).kernel) adopt(k);
    },
    applyNotebookStatus({ kernelId, state }) { setState(kernelId, state); },
    applyNotebookOutput({ kernelId, cellId, output, displayId, replace }) {
      onKernel(kernelId, (path, run) => put(path, { cells: withOutput(run.cells, cellId, { output, displayId }, replace) }));
    },
    applyNotebookClear({ kernelId, cellId, wait }) {
      onKernel(kernelId, (path, run) => put(path, { cells: withClear(run.cells, cellId, wait) }));
    },
    applyNotebookCell({ kernelId, cellId, state, count }) {
      onKernel(kernelId, (path, run) => put(path, { cells: withCellState(run.cells, cellId, state, count) }));
    },
    forgetNotebookCellRun(path, cellId, cell) {
      const run = get().notebookRuns[path];
      if (run?.cells[cellId] !== cell) return;
      const { [cellId]: _saved, ...cells } = run.cells;
      put(path, { cells });
    },
    applyNotebookSetup(setup) {
      // Whichever notebook asked, an install in flight is the Mac's, so every open card follows it.
      const runs = Object.entries(get().notebookRuns).filter(([, run]) => run.setup);
      if (runs.length === 0) return;
      const next = { ...get().notebookRuns };
      for (const [path, run] of runs) next[path] = { ...run, setup: { ...run.setup!, installing: setup.installing, installError: setup.installError } };
      set({ notebookRuns: next });
    },
  };
}
