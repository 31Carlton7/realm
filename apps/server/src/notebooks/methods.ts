import { Methods, type MethodName, type MethodParams, type MethodResult } from "@realm/contracts";
import type { RpcServer } from "../rpc/server";
import type { NotebookService } from "./service";

export function registerNotebookMethods(rpc: RpcServer, notebooks: NotebookService): void {
  const reg = <M extends MethodName>(name: M, fn: (p: MethodParams<M>) => MethodResult<M> | Promise<MethodResult<M>>) =>
    rpc.register(name, Methods[name].params, async (p) => fn(p as MethodParams<M>));
  reg("notebooks.setup", (p) => notebooks.setup(p.path));
  reg("notebooks.installUv", (p) => notebooks.installUv(p.path));
  reg("notebooks.kernel.start", (p) => notebooks.startKernel(p.spaceId, p.path));
  reg("notebooks.kernels", () => ({ kernels: notebooks.kernels() }));
  reg("notebooks.run", (p) => notebooks.run(p.kernelId, p.cellId, p.code));
  reg("notebooks.interrupt", (p) => notebooks.interrupt(p.kernelId));
  reg("notebooks.restart", (p) => notebooks.restart(p.kernelId));
  reg("notebooks.stop", (p) => notebooks.stop(p.kernelId));
}
