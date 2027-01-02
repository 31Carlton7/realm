import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WorkspaceStartup } from "./WorkspaceStartup";
import { BOOT_SPLASH_LIMIT_MS, resetBootSplashForTests } from "./boot-splash";
import { RpcError } from "./rpc/client";
import { createAppStore, StoreContext } from "./state/store";
import { fakeApi } from "./state/store.test-fakes";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetBootSplashForTests();
  document.getElementById("boot")?.remove();
});

async function mount(api: ReturnType<typeof fakeApi>) {
  const store = createAppStore(api);
  document.body.insertAdjacentHTML("afterbegin", '<div id="boot"></div>');
  await act(async () => {
    render(<StrictMode><StoreContext.Provider value={store}>
      <WorkspaceStartup>Workspace</WorkspaceStartup>
    </StoreContext.Provider></StrictMode>);
  });
  return store;
}

it("offers recovery for a silent server and accepts a late reply without restarting anything", async () => {
  vi.useFakeTimers();
  const restartServer = vi.fn();
  vi.stubGlobal("realm", { restartServer });
  const api = fakeApi();
  const profiles = await api.listProfiles();
  let finish!: () => void;
  const read = vi.spyOn(api, "listProfiles").mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(profiles);
  }));
  const store = await mount(api);
  expect(read).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Workspace")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(BOOT_SPLASH_LIMIT_MS));
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  fireEvent.click(screen.getByText("Restart Realm’s server"));
  expect(screen.getByText(/interrupt running agents/)).toBeVisible();
  fireEvent.click(screen.getByText("Cancel"));
  expect(restartServer).not.toHaveBeenCalled();
  vi.useRealTimers();
  await act(async () => finish());
  expect(store.getState().activeSpaceId).toBe("s1");
  expect(await screen.findByText("Workspace")).toBeVisible();
  expect(screen.queryByText("Retry")).toBeNull();
});

it("restarts an interrupted boot when connected and leaves an open workspace alone thereafter", async () => {
  const api = fakeApi();
  let disconnect!: () => void;
  const read = vi.spyOn(api, "listProfiles").mockImplementationOnce(() => new Promise((_, reject) => {
    disconnect = () => reject(new RpcError("DISCONNECTED", "socket closed"));
  }));
  const store = await mount(api);
  const connection = store.getState().applyConnectionState;
  await act(async () => { connection("reconnecting"); disconnect(); });
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => connection("connected"));
  await screen.findByText("Workspace");
  expect(read).toHaveBeenCalledTimes(2);
  expect(store.getState()).toMatchObject({ booted: true, activeSpaceId: "s1", activeProfileId: "p1" });
  await act(async () => { connection("reconnecting"); connection("connected"); });
  expect(read).toHaveBeenCalledTimes(2);
});
