import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HiddenAppInfo, Viewer } from "@realm/contracts";

const calls: { method: string; params: any }[] = [];
let apps: HiddenAppInfo[] = [];
let launchError: string | null = null;
let openError: string | null = null;
let n = 0;
const STREAM = "http://127.0.0.1:41000/s3cr3t/01JAAAAAAAAAAAAAAAAAAAAAAA/frames";
const INPUT = "ws://127.0.0.1:41000/s3cr3t/01JAAAAAAAAAAAAAAAAAAAAAAA/input";

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: any) => {
      calls.push({ method, params });
      if (method === "viewers.apps") return { apps };
      if (method === "viewers.launch") {
        if (launchError) throw new Error(launchError);
        const app = { id: "01JLAUNCHEDAPPAAAAAAAAAAAA", title: "widgets", pid: 77 };
        apps = [...apps, app];
        return { app };
      }
      if (method === "viewers.open") {
        if (openError) throw new Error(openError);
        const viewer: Viewer = { id: `01JVIEWER${String(++n).padStart(17, "0")}`, kind: "electron", title: "Widgets", streamUrl: STREAM, inputUrl: INPUT,
          layersUrl: "ws://127.0.0.1:41000/s3cr3t/x/layers", status: "live", pid: 42 };
        return { viewer };
      }
      if (method === "viewers.resize" || method === "viewers.close") return { ok: true };
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { ViewerPane, fitPicture } from "./ViewerPane";
import { item } from "../../state/store.test-fakes";

const sockets: FakeSocket[] = [];
class FakeSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  readyState = 0;
  sent: any[] = [];
  constructor(readonly url: string) {
    super();
    sockets.push(this);
    queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); });
  }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
}

/** The pane's box, as the ResizeObserver reports it: change `box` and call `resize()`. */
let box = { width: 600, height: 400 };
const observers: (() => void)[] = [];
const resize = () => act(() => { for (const o of observers) o(); });

const APP: HiddenAppInfo = { id: "01JAPPAAAAAAAAAAAAAAAAAAAA", title: "Widgets", pid: 42 };

beforeEach(() => {
  calls.length = 0; sockets.length = 0; observers.length = 0; n = 0;
  apps = [APP]; launchError = null; openError = null; box = { width: 600, height: 400 };
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("devicePixelRatio", 2);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() {
      const fire = () => this.cb([{ contentRect: { ...box } } as ResizeObserverEntry], this as never);
      observers.push(fire);
      fire();
    }
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** jsdom has no PointerEvent, and a plain Event carries no `clientX`: a MouseEvent under the pointer
 *  event's name is what React's listener is keyed on and what the pane reads. */
const pointer = (el: Element, type: "pointerdown" | "pointermove" | "pointerup", clientX: number, clientY: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));

const called = (method: string) => calls.filter((c) => c.method === method);

/** A pane already showing APP, live. */
async function showing(id = `i-${Math.random()}`) {
  const view = render(<ViewerPane item={item(id, "s1", { kind: "viewer", title: "App" })} visible />);
  fireEvent.click(await screen.findByRole("button", { name: /Widgets/ }));
  await waitFor(() => expect(document.querySelector(".viewer-picture")).not.toBeNull());
  return { view, id };
}

describe("ViewerPane: choosing an app", () => {
  it("lists the apps Realm runs hidden, and opens the one picked at the pane's size in device pixels", async () => {
    render(<ViewerPane item={item("i1", "s1", { kind: "viewer", title: "App" })} visible />);
    fireEvent.click(await screen.findByRole("button", { name: /Widgets/ }));
    await waitFor(() => expect(called("viewers.open")).toHaveLength(1));
    expect(called("viewers.open")[0]!.params).toEqual({ kind: "electron", appId: APP.id, maxWidth: 1200, maxHeight: 800 });
  });

  it("says when nothing runs hidden, and runs a folder's app through viewers.launch", async () => {
    apps = [];
    vi.stubGlobal("realm", { pickFolder: async () => "/work/widgets" });
    render(<ViewerPane item={item("i2", "s1", { kind: "viewer", title: "App" })} visible />);
    await screen.findByText("No app is running hidden.");
    fireEvent.click(screen.getByRole("button", { name: /Run an Electron app/ }));
    await waitFor(() => expect(called("viewers.open")).toHaveLength(1));
    expect(called("viewers.launch")[0]!.params).toEqual({ path: "/work/widgets" });
    expect(called("viewers.open")[0]!.params.appId).toBe("01JLAUNCHEDAPPAAAAAAAAAAAA");
  });

  it("shows the launcher's refusal in its words", async () => {
    apps = [];
    launchError = "/work/x has no Electron installed in its node_modules.";
    vi.stubGlobal("realm", { pickFolder: async () => "/work/x" });
    render(<ViewerPane item={item("i3", "s1", { kind: "viewer", title: "App" })} visible />);
    fireEvent.click(await screen.findByRole("button", { name: /Run an Electron app/ }));
    expect(await screen.findByRole("status")).toHaveTextContent(launchError);
    expect(called("viewers.open")).toHaveLength(0);
  });
});

describe("ViewerScreen", () => {
  it("draws the stream and dials the input socket at exactly the URLs the server gave", async () => {
    await showing();
    const img = document.querySelector<HTMLImageElement>(".viewer-picture")!;
    expect(img.getAttribute("src")).toBe(STREAM);
    await waitFor(() => expect(sockets).toHaveLength(1));
    expect(sockets[0]!.url).toBe(INPUT);
  });

  it("keeps the picture, its status and its input in the one screen box", async () => {
    await showing();
    const stage = document.querySelector(".viewer-screen")!;
    expect(stage.contains(document.querySelector(".viewer-picture"))).toBe(true);
    expect(stage.contains(screen.getByRole("status"))).toBe(true);
    expect(stage.getAttribute("role")).toBe("application");
  });

  it("fades the picture in on its first frame, and says it is connecting until then", async () => {
    await showing();
    const stage = document.querySelector(".viewer-screen")!;
    expect(stage.hasAttribute("data-live")).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to Widgets…");
    fireEvent.load(document.querySelector(".viewer-picture")!);
    expect(stage.hasAttribute("data-live")).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps a first frame that lands before the pane's effects have run", async () => {
    const setAttribute = HTMLImageElement.prototype.setAttribute;
    // A cached frame loads right after the commit that sets the picture's source, ahead of that commit's passive effects.
    HTMLImageElement.prototype.setAttribute = function (name: string, value: string) {
      setAttribute.call(this, name, value);
      if (name === "src") queueMicrotask(() => this.dispatchEvent(new Event("load")));
    };
    try {
      await showing();
    } finally {
      HTMLImageElement.prototype.setAttribute = setAttribute;
    }
    await waitFor(() => expect(document.querySelector(".viewer-screen")!.hasAttribute("data-live")).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("sizes the picture to the frame laid whole into its box, once a frame says how big that is", async () => {
    await showing();
    const img = document.querySelector<HTMLImageElement>(".viewer-picture")!;
    expect(img.style.width).toBe("");
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 600 });
    fireEvent.load(img);
    expect([img.style.width, img.style.height]).toEqual(["600px", "400px"]);
    expect(fitPicture({ width: 300, height: 500 }, { width: 900, height: 600 })).toEqual({ width: 300, height: 200 });
  });

  it("sends its size again on each resize, and only when it changed", async () => {
    await showing();
    await waitFor(() => expect(called("viewers.open")).toHaveLength(1));
    resize();
    expect(called("viewers.resize")).toHaveLength(0);
    box = { width: 300, height: 500 };
    resize();
    await waitFor(() => expect(called("viewers.resize")).toHaveLength(1));
    expect(called("viewers.resize")[0]!.params).toEqual({ viewerId: expect.any(String), maxWidth: 600, maxHeight: 1000 });
    box = { width: 310, height: 500 };
    resize();
    await waitFor(() => expect(called("viewers.resize")).toHaveLength(2));
    expect(called("viewers.resize")[1]!.params).toMatchObject({ maxWidth: 620, maxHeight: 1000 });
    expect(called("viewers.open")).toHaveLength(1);
  });

  it("closes its picture and its input socket while hidden, and opens them again when shown", async () => {
    const { view, id } = await showing();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const img = document.querySelector<HTMLImageElement>(".viewer-picture")!;
    view.rerender(<ViewerPane item={item(id, "s1", { kind: "viewer", title: "App" })} visible={false} />);
    expect(document.querySelector(".viewer-picture")).toBeNull();
    expect(img.hasAttribute("src")).toBe(false);
    expect(sockets[0]!.readyState).toBe(3);
    view.rerender(<ViewerPane item={item(id, "s1", { kind: "viewer", title: "App" })} visible />);
    expect(document.querySelector(".viewer-picture")!.getAttribute("src")).toBe(STREAM);
    await waitFor(() => expect(sockets).toHaveLength(2));
    expect(called("viewers.open")).toHaveLength(1);
  });

  it("sends a press in the picture's own box, the click count, and keys with what they type", async () => {
    await showing();
    await waitFor(() => expect(sockets[0]?.readyState).toBe(1));
    const img = document.querySelector<HTMLImageElement>(".viewer-picture")!;
    img.getBoundingClientRect = () => ({ left: 20, top: 10, width: 560, height: 380, right: 580, bottom: 390, x: 20, y: 10, toJSON() {} });
    const stage = document.querySelector<HTMLElement>(".viewer-screen")!;
    stage.setPointerCapture = () => {}; stage.hasPointerCapture = () => true; stage.releasePointerCapture = () => {};
    pointer(stage, "pointerdown", 120, 60);
    pointer(stage, "pointerup", 120, 60);
    pointer(stage, "pointerdown", 121, 60);
    fireEvent.keyDown(stage, { key: "a", code: "KeyA", keyCode: 65 });
    fireEvent.keyDown(stage, { key: "k", code: "KeyK", keyCode: 75, metaKey: true });
    const sent = sockets[0]!.sent;
    expect(sent[0]).toEqual({ type: "pointer", action: "down", button: "left", clickCount: 1, x: 100, y: 50, width: 560, height: 380, modifiers: 0 });
    expect(sent[1]).toMatchObject({ action: "up", button: "left", clickCount: 1 });
    expect(sent[2]).toMatchObject({ action: "down", clickCount: 2, x: 101 });
    expect(sent[3]).toEqual({ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, modifiers: 0, text: "a" });
    expect(sent).toHaveLength(4);
  });

  it("holds what is sent before the socket opens, and sends it as it opens", async () => {
    await showing();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0]!;
    socket.readyState = 0;
    fireEvent.keyDown(document.querySelector(".viewer-screen")!, { key: "x", code: "KeyX", keyCode: 88 });
    expect(socket.sent).toEqual([]);
    act(() => { socket.readyState = 1; socket.dispatchEvent(new Event("open")); });
    expect(socket.sent).toEqual([expect.objectContaining({ type: "key", action: "down", key: "x", text: "x" })]);
  });

  it("types on the key's down press only: its release carries no text", async () => {
    await showing();
    await waitFor(() => expect(sockets[0]?.readyState).toBe(1));
    fireEvent.keyUp(document.querySelector(".viewer-screen")!, { key: "a", code: "KeyA", keyCode: 65 });
    expect(sockets[0]!.sent).toEqual([{ type: "key", action: "up", key: "a", code: "KeyA", keyCode: 65, modifiers: 0 }]);
  });

  it("says the app has quit once its socket closes and the server no longer has it", async () => {
    await showing();
    await waitFor(() => expect(sockets).toHaveLength(1));
    apps = [];
    act(() => { sockets[0]!.readyState = 3; sockets[0]!.dispatchEvent(new Event("close")); });
    expect(await screen.findByText("Widgets has quit.")).toBeTruthy();
    expect(document.querySelector(".viewer-picture")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose an app" }));
    expect(await screen.findByRole("button", { name: /Run an Electron app/ })).toBeTruthy();
  });

  it("says the app has quit when it went while the pane was away, rather than the server's refusal", async () => {
    render(<ViewerPane item={item("i-gone", "s1", { kind: "viewer", title: "App" })} visible />);
    const row = await screen.findByRole("button", { name: /Widgets/ });
    apps = [];
    openError = "No app Realm launched has the id 01JAPPAAAAAAAAAAAAAAAAAAAA.";
    fireEvent.click(row);
    expect(await screen.findByText("Widgets has quit.")).toBeTruthy();
    expect(screen.queryByText(openError)).toBeNull();
  });

  it("shows a refusal in its words while the app is still running", async () => {
    openError = "Nothing is answering DevTools on port 9.";
    render(<ViewerPane item={item("i-refused", "s1", { kind: "viewer", title: "App" })} visible />);
    fireEvent.click(await screen.findByRole("button", { name: /Widgets/ }));
    expect(await screen.findByText(openError)).toBeTruthy();
  });

  it("closes its viewer when the pane goes", async () => {
    const { view } = await showing();
    await waitFor(() => expect(called("viewers.open")).toHaveLength(1));
    view.unmount();
    await waitFor(() => expect(called("viewers.close")).toHaveLength(1));
  });
});
