import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOUD_RESTART_LIMIT_MS, CLOUD_RESTART_POLL_MS, createAppStore } from "./store";
import { fakeApi } from "./store.test-fakes";

async function withSandbox() {
  const api = fakeApi();
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().addCloudHost("blaxel");
  const host = store.getState().cloud!.hosts[0]!;
  return { api, store, host };
}

describe("a sandbox restarting after its memory changes", () => {
  afterEach(() => vi.useRealTimers());

  it("stays Restarting until the sandbox itself answers, then clears", async () => {
    const { api, store, host } = await withSandbox();
    const said = [false, false, true];
    api.cloudHostAnswers = async () => ({ answers: said.shift()! });
    vi.useFakeTimers();
    await store.getState().updateCloudHost(host.id, { ...host.spec, size: "16384" });
    expect(store.getState().cloudRestarts).toEqual({ [host.id]: "restarting" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS * 2);
    expect(store.getState().cloudRestarts).toEqual({ [host.id]: "restarting" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({});
    expect(said).toEqual([]);
  });

  it("takes a failed check for not answering yet", async () => {
    const { api, store, host } = await withSandbox();
    let calls = 0;
    api.cloudHostAnswers = async () => { if (++calls === 1) throw new Error("offline"); return { answers: true }; };
    vi.useFakeTimers();
    await store.getState().updateCloudHost(host.id, { ...host.spec, size: "16384" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({ [host.id]: "restarting" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({});
  });

  it("says it did not answer once the limit passes", async () => {
    const { api, store, host } = await withSandbox();
    api.cloudHostAnswers = async () => ({ answers: false });
    vi.useFakeTimers();
    await store.getState().updateCloudHost(host.id, { ...host.spec, size: "16384" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_LIMIT_MS - CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({ [host.id]: "restarting" });
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({ [host.id]: "unreachable" });
  });

  it("stops asking once the machine is removed", async () => {
    const { api, store, host } = await withSandbox();
    api.cloudHostAnswers = async () => ({ answers: false });
    vi.useFakeTimers();
    await store.getState().updateCloudHost(host.id, { ...host.spec, size: "16384" });
    await store.getState().removeCloudHost(host.id);
    await vi.advanceTimersByTimeAsync(CLOUD_RESTART_POLL_MS);
    expect(store.getState().cloudRestarts).toEqual({});
  });
});
