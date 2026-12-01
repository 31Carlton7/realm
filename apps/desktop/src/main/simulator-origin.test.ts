import { describe, expect, it } from "vitest";
import { sameOriginSimulatorInput, simulatorInputHeaders, type InputSocketRequest } from "./simulator-origin";

const PAGE = "file:///Applications/Realm.app/Contents/Resources/app.asar/out/renderer/index.html";
const ownPage = (url: string) => url === PAGE;
const INPUT = "ws://127.0.0.1:3100/helper/C4D934F7-DAD6-4A0F-AF47-F99E35692B0F/ws";
const ask = (over: Partial<InputSocketRequest> = {}): InputSocketRequest =>
  ({ url: INPUT, resourceType: "webSocket", frameUrl: PAGE, requestHeaders: { Origin: "file://", "User-Agent": "Realm" }, ...over });

describe("simulatorInputHeaders", () => {
  it("gives Realm's own page the Origin serve-sim calls its own, and keeps the other headers", () => {
    // THE MUTANT: no rewrite. serve-sim 0.1.49 answers the file:// Origin with 403 and the pane never goes Live.
    expect(simulatorInputHeaders(ask(), ownPage)).toEqual({ Origin: "http://127.0.0.1:3100", "User-Agent": "Realm" });
  });

  it("replaces an Origin header whatever its case, rather than sending two", () => {
    expect(simulatorInputHeaders(ask({ requestHeaders: { origin: "file://" } }), ownPage)).toEqual({ Origin: "http://127.0.0.1:3100" });
  });

  it("leaves every other request as it is", () => {
    // A guide or an MCP App framed in the window is a different page: serve-sim must still refuse it.
    expect(simulatorInputHeaders(ask({ frameUrl: "http://3f9a1c2b.mcp-view.localhost:51234/v/tok" }), ownPage)).toBeNull();
    expect(simulatorInputHeaders(ask({ frameUrl: null }), ownPage)).toBeNull();
    expect(simulatorInputHeaders(ask({ resourceType: "xhr" }), ownPage)).toBeNull();
    // Another socket on loopback: the server's own RPC, a machine's VNC relay.
    expect(simulatorInputHeaders(ask({ url: "ws://127.0.0.1:8788/rpc" }), ownPage)).toBeNull();
    expect(simulatorInputHeaders(ask({ url: "ws://example.com:3100/helper/x/ws" }), ownPage)).toBeNull();
    expect(simulatorInputHeaders(ask({ url: "ws://127.0.0.1:3100/helper/x/ws/devtools" }), ownPage)).toBeNull();
  });
});

describe("sameOriginSimulatorInput", () => {
  it("answers the session's request with the rewritten headers, and a frame that is gone with nothing", () => {
    let listener!: Parameters<Parameters<typeof sameOriginSimulatorInput>[0]["webRequest"]["onBeforeSendHeaders"]>[1];
    sameOriginSimulatorInput({ webRequest: { onBeforeSendHeaders: (_f, l) => { listener = l; } } }, ownPage);
    const answers: unknown[] = [];
    listener({ url: INPUT, resourceType: "webSocket", frame: { url: PAGE }, requestHeaders: { Origin: "file://" } }, (r) => answers.push(r));
    const gone = { get url(): string { throw new Error("Render frame was disposed before WebFrameMain could be accessed"); } };
    listener({ url: INPUT, resourceType: "webSocket", frame: gone, requestHeaders: { Origin: "file://" } }, (r) => answers.push(r));
    expect(answers).toEqual([{ requestHeaders: { Origin: "http://127.0.0.1:3100" } }, {}]);
  });
});
