import { Icon } from "@realm/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SIMULATOR_IDLE_SHUTDOWN_ERROR, gestureFrame, keystrokeFrames, type Simulator, type SimulatorAxElement, type SimulatorAxTree, type SimulatorDevice, type SimulatorState, type SimulatorPlatform } from "@realm/contracts";
import type { PaneProps } from "../registry";
import { useApp, useAppStore, type PickedAttachment } from "../../state/store";
import { deliver, groundRgb, painted } from "../../app-pick/AppPicker";
import { rpc } from "../../rpc/client";
import { fitFramebuffer } from "../machine/fit";
import { squirclePath } from "../machine/squircle-path";
import { SimulatorInput, normalizedPoint } from "./sim-input";
import { fitFramed, frameMetrics } from "./device-frame";
import { artFor, fitDeviceArt } from "./device-art";
import { Spinner } from "../../components/Spinner";
import { useFileDrop } from "../../components/use-file-drop";
import { useFadedScroller } from "../../components/ScrollFades";
import { sortForDevice } from "./device-files";
import { SimulatorToolbar } from "./SimulatorBar";
import { LayaRecordRow } from "./LayaRecord";
import { useWindowUnseen } from "../../window-seen";
import { useSpin } from "./sim-spin";
import { describeDeviceElement, deviceKind, devicePictureName, sessionForDevice } from "./device-pick";
import { DuoPoses, useDuo } from "./DuoPoses";
import { DUO_RENDER, duoStreamUrl, duoTouchPoint } from "./sim-duo";

/**
 * An Apple Simulator, shown and driven in a pane.
 *
 * The screen is an `<img>` on serve-sim's MJPEG stream — DOM, not a `WebContentsView` pointed at
 * serve-sim's own web UI. That is the same decision `MachinePane` makes and for the same reasons: a
 * native view composites above all DOM unconditionally, so menus, sheets and the command palette
 * would all have to dodge this pane, and `Page.captureScreenshot` would show a hole where the device
 * is. An `<img>` has none of that tax, and the stream is already inside the renderer's `img-src`.
 *
 * Input does NOT go through the picture. Taps, keys, buttons and rotation are frames on serve-sim's
 * websocket (`sim-input.ts`), which is the channel the device itself listens on — the preview page's
 * own controls are a different client of the same socket, not a layer to drive.
 */

const OFF = (simulatorId: string): SimulatorState =>
  ({ simulatorId, status: "off", udid: null, serial: null, streamUrl: null, wsUrl: null, screen: null, error: null, detail: null, physical: false });

/** What the pane says about each failure. The service sends a WORD; this is the only place that
 *  turns one into a sentence — `MachinePane.REASONS`' arrangement, for its reason. */
const REASONS: Record<string, string> = {
  boot_failed: "That simulator would not boot.",
  serve_failed: "Realm could not start the stream for it.",
  no_frames: "The stream started, but the device has not drawn anything yet.",
  failed: "Something went wrong bringing the simulator up.",
  // A real device's, from Realm's test runner on it. Each says what to do, because each is the user's
  // to fix: nothing here unlocks a phone or changes its settings.
  locked: "The phone is locked. Unlock it and try again — the runner cannot start behind a passcode.",
  developer_mode: "Developer Mode is off on the phone. Turn it on in Settings ▸ Privacy & Security ▸ Developer Mode.",
  ui_automation: "The phone does not allow UI automation. Turn on Settings ▸ Developer ▸ Enable UI Automation.",
  untrusted: "The phone has not trusted your developer certificate. Trust it in Settings ▸ General ▸ VPN & Device Management.",
  no_team: "There is no Apple Development identity on this Mac to sign Realm's test runner with. Sign in under Xcode ▸ Settings ▸ Accounts.",
  sign_failed: "Realm could not sign its test runner for this phone. Running any app on it from Xcode once registers it with your team.",
  build_failed: "Realm could not build its test runner.",
  no_xcode: "Realm could not find Xcode, which a real iPhone is reached through.",
  xcode_too_old: "This Mac's Xcode is older than the phone's iOS. Install a newer Xcode.",
  not_connected: "The phone is not connected to this Mac now. Plug it in and try again.",
  no_source: "This Realm does not carry its device runner.",
  runner_failed: "Realm's test runner did not start on the phone.",
};

export function SimulatorPane({ item, visible }: PaneProps) {
  const refId = item.refId;
  const state = useApp((s) => s.simulatorState[refId]) ?? OFF(refId);
  const applySimulatorState = useApp((s) => s.applySimulatorState);
  const recordingHere = useApp((s) => s.laya?.recording?.simulatorId === refId);
  const [row, setRow] = useState<Simulator | null>(null);

  // Seed from the server once: the store only learns about a simulator when its state CHANGES, and
  // a pane that mounts onto a device chosen last week has missed every event that ever carried it.
  useEffect(() => {
    let live = true;
    void rpc().call("simulators.get", { simulatorId: refId }).then((r) => {
      if (!live) return;
      setRow(r.simulator);
      applySimulatorState(r.state);
    }).catch(() => {});
    return () => { live = false; };
  }, [refId, applySimulatorState]);

  const start = useCallback(async (udid: string | null, platform?: SimulatorPlatform, physical?: boolean) => {
    // `platform` and `physical` ride with `udid` because the three are one fact about one device.
    // Omitted on a plain retry, where the row already knows what it is pointed at.
    const r = await rpc().call("simulators.start", { simulatorId: refId, udid, platform, physical });
    applySimulatorState(r.state);
    if (udid) setRow((s) => (s ? { ...s, udid, platform: platform ?? s.platform, physical: physical ?? s.physical } : s));
  }, [refId, applySimulatorState]);

  const udid = state.udid ?? row?.udid ?? null;
  // The device list scrolls on a Mac with a long one, and dissolves at its ends as every list does.
  const { ref: body, fades } = useFadedScroller();
  if (state.status === "running" && state.streamUrl && state.screen) {
    /* The platform comes off the ROW. The contract is explicit that it is carried rather than
       inferred, and it decides which device the stream is framed as — an emulator wearing an iPhone
       for the second before the row lands would be a worse answer than no frame for that second. */
    return <Screen state={state} visible={visible} simulatorId={refId} itemId={item.id} platform={row?.platform ?? null} />;
  }
  return (
    <div className="sim-pane">
      {fades}
      <div className="sim-body" ref={body}>
        {state.status === "failed"
          ? <Failed state={state} onRetry={() => void start(null)} onPick={(d, p, real) => void start(d, p, real)} />
          : state.status === "booting" || state.status === "serving"
            ? <Starting state={state} name={row?.name ?? null} />
            : (
              <>
                {/* What happened to a device that was on screen last time: Realm shut it down because
                    nothing used it, which is otherwise indistinguishable from a crash. */}
                {state.error === SIMULATOR_IDLE_SHUTDOWN_ERROR && (
                  <p className="sim-reason">
                    Realm shut this simulator down after {state.detail === "0" ? "you asked it to free memory" : `${state.detail} minutes with nothing using it`}, to give back its memory. Choose it to boot it again.
                  </p>
                )}
                <DevicePicker chosen={udid} onPick={(d, p, real) => void start(d, p, real)} />
              </>
            )}
      </div>
      {/* A recording outlives the stream it reads — a phone that locked, a stream stopped — and the
          control that ends it stays where it was started until it is ended. */}
      {recordingHere && <LayaRecordRow simulatorId={refId} />}
    </div>
  );
}

/** iOS first, then Android — the Mac's own platform leads, and a stable order beats one that
 *  changes with whatever happens to be booted. A real iPhone or iPad is its own group, last: it is
 *  somebody's phone on the cable, not one more simulator to boot. */
type Group = { key: string; label: string; icon: "apple" | "android"; rows: SimulatorDevice[] };
function groupsOf(devices: SimulatorDevice[]): Group[] {
  const groups: Group[] = [
    { key: "ios", label: "iOS", icon: "apple", rows: devices.filter((d) => d.platform === "ios" && !d.physical) },
    { key: "android", label: "Android", icon: "android", rows: devices.filter((d) => d.platform === "android") },
    { key: "connected", label: "Connected devices", icon: "apple", rows: devices.filter((d) => d.platform === "ios" && d.physical) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

/** "Already booted", in each toolchain's own word for it: simctl says `Booted`, adb says `device`. */
const running = (d: SimulatorDevice): boolean => (d.platform === "android" ? d.state === "device" : d.state === "Booted");

/** The line under a device's name: its OS, and whatever about its state changes what a click does. */
function factsOf(d: SimulatorDevice): string {
  if (d.platform === "ios" && d.physical) return `${d.runtime} · ${d.state === "Connected" ? "real device" : d.state}`;
  return `${d.runtime}${running(d) ? " · already booted" : ""}`;
}

/** The empty state, and the only place a device is chosen. A list rather than a select: the rows
 *  carry a runtime and a state each, which is what tells two iPhone 17 Pros apart. */
function DevicePicker({ chosen, onPick }: { chosen: string | null; onPick: (udid: string, platform: SimulatorPlatform, physical: boolean) => void }) {
  const [devices, setDevices] = useState<SimulatorDevice[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void rpc().call("simulators.devices", {}).then((r) => {
      if (!live) return;
      setDevices(r.devices);
      setAvailable(r.available);
    }).catch(() => { if (live) setDevices([]); });
    return () => { live = false; };
  }, []);

  if (devices === null) return <p className="sim-hint">Looking for simulators…</p>;
  // design.md: where the precondition is unmet, say what is missing rather than showing a control
  // that cannot work. These are two different absences and they get two different sentences.
  if (!available) return (
    <div className="sim-rest">
      <h2 className="sim-title">No simulators here</h2>
      <p className="sim-hint">
        Realm could not run <code>xcrun simctl</code> or find an Android SDK. Install Xcode, or Android Studio, and this list fills itself in.
      </p>
    </div>
  );
  if (devices.length === 0) return (
    <div className="sim-rest">
      <h2 className="sim-title">No devices installed</h2>
      <p className="sim-hint">
        The tools are here but there is nothing to boot. Add an iOS runtime from Xcode ▸ Settings ▸ Components, or an Android virtual device from Android Studio ▸ Device Manager.
      </p>
    </div>
  );

  return (
    <div className="sim-rest">
      <h2 className="sim-title">Which simulator?</h2>
      <p className="sim-hint">Realm boots it if it is not running, streams its screen, and leaves it booted when the pane closes.</p>
      {/* Buttons in a named group, not a list of rows: each one DOES something, and a `listitem`
          role over a button takes its name-from-content away — a screen reader then reads the group
          and announces nothing about the device it is on. */}
      {/* Grouped by platform, and only when there is more than one: a Mac with no Android SDK must
          not grow a heading announcing the absence of a section. */}
      {groupsOf(devices).map((group) => (
        <div key={group.key} className="sim-device-group">
          {groupsOf(devices).length > 1 && (
            /* The mark before the word, at the inline rung (12) because it leads text at 11px. `Icon`
               marks every glyph `aria-hidden` itself — the heading already says the word. */
            <div className="sim-group-label">
              <Icon name={group.icon} size={12} colored />
              {group.label}
            </div>
          )}
          <div className="sim-devices" role="group" aria-label={group.key === "connected" ? "Devices connected to this Mac" : `${group.label} devices on this Mac`}>
            {group.rows.map((d) => (
              <button key={`${d.platform}:${d.udid}`} type="button" className="sim-device"
                data-on={d.udid === chosen || undefined} disabled={busy !== null}
                title={d.physical ? "Runs Realm's test runner on the phone while its pane is open" : undefined}
                onClick={() => { setBusy(d.udid); onPick(d.udid, d.platform, d.physical); }}>
                <span className="sim-device-name">{d.name}</span>
                <span className="sim-device-facts">{factsOf(d)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Starting({ state, name }: { state: SimulatorState; name: string | null }) {
  /* A phone does not boot: what takes the time is Realm's test runner, built the first time and
     installed, then started. The sentence says so, and says the one thing the person can do wrong. */
  if (state.physical) return (
    <div className="sim-rest">
      <h2 className="sim-title">Starting Realm's test runner…</h2>
      <p className="sim-hint">
        The first time, Realm builds it and installs it on {name ?? "the phone"}, which takes a minute or two. Keep the phone unlocked until its screen appears here.
      </p>
    </div>
  );
  return (
    <div className="sim-rest">
      <h2 className="sim-title">{state.status === "booting" ? "Booting the simulator…" : "Starting the stream…"}</h2>
      <p className="sim-hint">
        {state.status === "booting"
          ? "A cold device takes a few seconds to come up. Realm leaves it running afterwards, so this only happens once."
          : `serve-sim is capturing ${name ?? "the device"}'s screen.`}
      </p>
    </div>
  );
}

function Failed({ state, onRetry, onPick }: { state: SimulatorState; onRetry: () => void; onPick: (udid: string, platform: SimulatorPlatform, physical: boolean) => void }) {
  return (
    <div className="sim-rest">
      <h2 className="sim-title">{state.physical ? "Realm could not reach the phone" : "The simulator did not start"}</h2>
      <p className="sim-reason">{REASONS[state.error ?? ""] ?? REASONS.failed}</p>
      {/* What the failing command actually said. Mono, and kept: a `serve-sim` that cannot reach npm
          says so here, and a sentence of ours would only paraphrase it worse. */}
      {state.detail && <p className="sim-detail">{state.detail}</p>}
      <button type="button" className="sim-primary" onClick={onRetry}>Try again</button>
      <DevicePicker chosen={state.udid} onPick={onPick} />
    </div>
  );
}

/** How often an on-screen pane tells the server it is showing its device — inside the server's 90 s. */
const SEEN_EVERY_MS = 60_000;

/**
 * The live device: the picture, and everything that can be done to it.
 *
 * `visible` takes the stream down when the pane is off screen. An MJPEG connection decodes frames
 * whether or not anyone is looking, and a background pane burning a core on JPEGs nobody sees is the
 * kind of cost that only shows up as a warm laptop.
 */
function Screen({ state, visible, simulatorId, itemId, platform }: {
  state: SimulatorState; visible: boolean; simulatorId: string;
  /** The pane's item, which is what says whose side pane the device is in — the session a pick goes to. */
  itemId: string;
  platform: SimulatorPlatform | null;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const chassis = useRef<HTMLDivElement>(null);
  const elements = useApp((s) => s.simulatorElements[simulatorId] ?? false);
  /* A simulator Realm booted is shut down once no pane has shown it for a while: this pane says it is
     showing it, as long as it is on screen. */
  useEffect(() => {
    if (!visible) return;
    const say = () => { void rpc().call("simulators.seen", { simulatorId }).catch(() => {}); };
    say();
    const t = setInterval(say, SEEN_EVERY_MS);
    return () => clearInterval(t);
  }, [visible, simulatorId]);
  const toggleElements = useApp((s) => s.toggleSimulatorElements);
  const store = useAppStore();
  /* Whose prompter a pick lands in, named on the overlay before anyone clicks: with two sessions open
     "the prompter" does not say which. */
  const target = useApp((s) => sessionForDevice(s.items, s.layout, s.focusedLeafId, itemId)?.title ?? null);
  const picking = useRef(false);
  const picture = useRef<HTMLImageElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0, gap: 0 });
  const [rows, setRows] = useState({ above: 0, below: 0 });
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  const [live, setLive] = useState(false);
  const frame = useFrameChoice(simulatorId);
  const input = useRef<SimulatorInput | null>(null);
  const dragging = useRef(false);
  const screen = state.screen!;
  const run = useApp((s) => s.run);
  const pathForFile = useApp((s) => s.pathForFile);
  /* A file dropped on the device goes ONTO the device: an app is installed, a picture or a video
     lands in its Photos library. Sorted by what the file is rather than asked about, because a drop
     is one gesture and a dialog after it would be a second one for a question the extension has
     already answered. */
  const drop = useFileDrop((files) => run(async () => {
    const sorted = sortForDevice(files.map((f) => ({ name: f.name, path: pathForFile(f) })));
    if (sorted.unusable.length > 0 && sorted.apps.length === 0 && sorted.media.length === 0) {
      throw new Error(`Realm cannot put ${sorted.unusable.join(", ")} on a simulator — apps (.app, .ipa), pictures and videos only.`);
    }
    for (const path of sorted.apps) {
      const r = await rpc().call("simulators.act", { simulatorId, act: { kind: "install", path } });
      if (!r.ok) throw new Error(r.detail || `could not install ${path}`);
    }
    if (sorted.media.length > 0) {
      const r = await rpc().call("simulators.act", { simulatorId, act: { kind: "add-media", paths: sorted.media } });
      if (!r.ok) throw new Error(r.detail || "could not add that to the device's photos");
    }
  }));

  const send = useCallback((f: Uint8Array) => input.current?.send(f) ?? false, []);
  const duo = useDuo(send, screen, live);
  /* An iPhone Duo is shown as serve-sim renders it, in 3D, on its own route, once serve-sim knows its
     hinge. A 3D stream that will not start (no Xcode model, a renderer that failed) falls back to the
     flat one rather than to nothing; the poses work on either. */
  const [flatDuo, setFlatDuo] = useState(false);
  const shows3d = duo.hinge !== null && !flatDuo;
  const onDuoMessage = useRef(duo.onMessage);
  onDuoMessage.current = duo.onMessage;

  useEffect(() => {
    const url = state.wsUrl;
    if (!url) return;
    const conn = new SimulatorInput(url, setLive, (data) => onDuoMessage.current(data));
    input.current = conn;
    return () => { conn.close(); input.current = null; };
  }, [state.wsUrl]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry?.contentRect;
      if (r) setBox({ width: r.width, height: r.height, gap: parseFloat(getComputedStyle(el).rowGap) || 0 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The toolbar's height and the Record row's, which change with what they hold — a recording's note,
  // a phone's offer to go live — without the pane changing size at all.
  useEffect(() => {
    const a = above.current, b = below.current;
    if (!a || !b) return;
    const ro = new ResizeObserver(() => setRows({ above: a.offsetHeight, below: b.offsetHeight }));
    ro.observe(a);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  // There is no DPR event — only a media query that stops matching when the window moves to a
  // display with a different scale factor. `MachinePane` reads it the same way.
  useEffect(() => {
    const mq = window.matchMedia?.(`(resolution: ${dpr}dppx)`);
    if (!mq) return;
    const fn = () => setDpr(window.devicePixelRatio || 1);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [dpr]);

  /* Three ways the picture can be laid out, and they are one decision: the device Realm has a
     picture OF is drawn inside that picture; anything else gets the frame Realm draws itself; and
     `No frame` is the bare stream. Framed either way the picture gives up room, and it takes the
     device's OWN screen corner rather than the pane's — that is the radius that makes it read as a
     screen set into a device instead of a photograph pasted onto one. */
  /* The device gets the stage less its toolbar and the row under it, and the gaps between the three.
     They are one column, centred in the stage, so the toolbar stands on the device's top edge and the
     Record row on its foot wherever the device ends up — not at the pane's two ends, with a phone
     fitted to a narrow pane's width floating between them. */
  const room = useMemo(() => ({ width: box.width, height: Math.max(0, box.height - rows.above - rows.below - 2 * box.gap) }), [box, rows]);
  /* The Duo's picture is the device already, body and all, so it wears no frame and no corner: it is
     laid out at the shape serve-sim renders it. */
  const renderWidth = duo.projection?.width ?? DUO_RENDER.width;
  const renderHeight = duo.projection?.height ?? DUO_RENDER.height;
  const shape = useMemo(
    () => (shows3d ? { width: renderWidth, height: renderHeight, orientation: "portrait" } : screen),
    [shows3d, renderWidth, renderHeight, screen],
  );
  /* A Duo waiting for its 3D render shows its bare screen, so no other device's frame flashes first. */
  const awaiting3d = duo.panel !== null && duo.hinge === null && !flatDuo;
  const framed = frame.kind === "framed" && !shows3d && !awaiting3d;
  const art = framed ? artFor(screen, platform) : null;
  const onArt = useMemo(() => (art ? fitDeviceArt(screen, art, room) : null), [art, screen, room]);
  const drawn = framed && !onArt;
  const laid = useMemo(
    () => (drawn ? fitFramed(shape, room, dpr) : { fit: fitFramebuffer(shape, room, dpr), frame: frameMetrics(shape, 0, 0) }),
    [drawn, shape, room, dpr],
  );
  const fit = laid.fit;
  const width = onArt ? onArt.pictureWidth : fit.cssWidth;
  const height = onArt ? onArt.pictureHeight : fit.cssHeight;
  // A bare screen stands in no well, so nothing round it sets its corner: the field rung, `--r-md`.
  const radius = onArt ? onArt.radius : drawn ? laid.frame.screenRadius : 14;
  const clip = useMemo(() => (shows3d ? null : squirclePath(width, height, radius)), [shows3d, width, height, radius]);
  // The Duo alone is picked up and spun (sim-spin.ts). iPhones and iPads are flat pictures.
  const spin = useSpin(chassis, shows3d);
  const spinning = useRef(false);

  /** Where the touch is on the DEVICE, 0..1 — read off the picture's own box, never the pane's. On a
   *  Duo the picture is a render of the device, and the point goes through where its screen landed. */
  const pointOf = (e: { clientX: number; clientY: number }, clamped: boolean): { x: number; y: number } | null => {
    const el = picture.current;
    const p = el ? normalizedPoint(el.getBoundingClientRect(), e, clamped) : null;
    if (!p || !shows3d) return p;
    return duo.projection ? duoTouchPoint(duo.projection, p, clamped) : null;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    /* While the elements are showing, a press is the OVERLAY's — a pick, never a touch. It bubbles up
       from the box it landed on, and taking it here sent the device a tap and captured the pointer,
       which moved the click off the box: the pick never happened, and the phone was pressed instead. */
    if (elements) return;
    const p = spin.turned() ? null : pointOf(e, false);
    if (!p) {
      // On a Duo, a press off its screen, or any press while it is turned, picks the device up.
      if (!shows3d) return; // the frame and the letterbox are not the device
      spinning.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      spin.grab(e);
      return;
    }
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Focus follows the press, so typing goes to the device rather than to whatever had the caret.
    e.currentTarget.focus();
    input.current?.send(gestureFrame("begin", p.x, p.y));
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (spinning.current) { spin.move(e); return; }
    if (!dragging.current) return;
    // Clamped, not dropped: a swipe that leaves the picture must keep reporting, or the touch is
    // left DOWN on the device with nothing to lift it.
    const p = pointOf(e, true);
    if (p) input.current?.send(gestureFrame("move", p.x, p.y));
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (spinning.current) {
      spinning.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      spin.release();
      return;
    }
    if (!dragging.current) return;
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const p = pointOf(e, true);
    if (p) input.current?.send(gestureFrame("end", p.x, p.y));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Realm's own chords stay Realm's: ⌘K opens the palette even while a device has focus, which is
    // the same line `MachinePane` draws for everything short of an explicit keyboard grab.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const frames = keystrokeFrames(e.key);
    if (frames.length === 0) return;
    e.preventDefault();
    for (const f of frames) input.current?.send(f);
  };

  /* Covered by another window, on a sleeping display or behind a locked screen, the stream goes the
     way it goes for a pane off screen. Chromium never says so here: main keeps covered windows
     compositing for the browser agent (main/index.ts), and this picture would decode at up to 60 fps
     under whatever is over Realm. The heartbeat above keeps going, so the device is not shut down as
     unused while someone has a window over it. */
  const unseen = useWindowUnseen(visible && !!state.streamUrl);
  const pictureEl = visible && !unseen && state.streamUrl
    ? <img ref={picture} className="sim-picture" src={shows3d ? duoStreamUrl(state.streamUrl) : state.streamUrl} alt="" draggable={false}
        onError={shows3d ? () => setFlatDuo(true) : undefined} />
    : <div className="sim-picture" aria-hidden />;
  /* Elements off again. A pick is one pick, as the web picker's is — the button goes out with it — and
     Escape is the way out without one. */
  const leave = () => { if (store.getState().simulatorElements[simulatorId] === true) toggleElements(simulatorId); };

  /** The device's screen round the element, as the pane draws it: the window's own capture of that
   *  rect and a margin (main/app-pick.ts). What Realm draws over the device steps off it for the
   *  frames the capture takes — the boxes, and the tooltip the press has just silenced, which would
   *  otherwise still be fading out across the picture (`data-pick-capture`, styles.css). */
  const pictureOf = async (el: SimulatorAxElement, tree: SimulatorAxTree, kind: string): Promise<PickedAttachment | null> => {
    const bridge = window.realm?.appPick;
    const box = picture.current?.getBoundingClientRect();
    if (!bridge || !box || tree.screen.width <= 0) return null;
    const k = box.width / tree.screen.width;
    const rect = { x: box.left + el.frame.x * k, y: box.top + el.frame.y * k, w: el.frame.width * k, h: el.frame.height * k };
    const root = document.documentElement;
    root.setAttribute("data-pick-capture", "");
    await painted();
    // Main takes a picture of a window only while its person is picking, and hears it is over last.
    bridge.arm(true);
    try {
      return (await bridge.capture(rect, groundRgb(), devicePictureName(kind, el))).file;
    } catch {
      return null;
    } finally {
      bridge.arm(false);
      root.removeAttribute("data-pick-capture");
    }
  };

  /** A click on an element: it goes into the prompter of the session this device belongs to, as a chip
   *  in the family a web pick wears, with its picture attached beside it. It does NOT tap the device —
   *  a picker that pressed what it picked would change the screen being pointed at. */
  const pick = async (el: SimulatorAxElement, tree: SimulatorAxTree) => {
    if (picking.current) return;
    picking.current = true;
    try {
      const s = store.getState();
      const session = sessionForDevice(s.items, s.layout, s.focusedLeafId, itemId);
      if (!session) {
        leave();
        s.toast({ tone: "warning", text: "Nothing to add it to — open a session with this device beside it first." });
        return;
      }
      const kind = deviceKind(platform, screen);
      const file = await pictureOf(el, tree, kind);
      leave();
      /* The row's platform arrives as the pane mounts, long before a tree is read and a box clicked;
         `ios` is what every row predating the column is. */
      const element = describeDeviceElement(el, tree, { simulatorId, kind, platform: platform ?? "ios", physical: state.physical === true }, file?.path ?? null);
      deliver(store, session.refId, element, file);
    } finally {
      picking.current = false;
    }
  };

  const overlay = elements
    ? <AxOverlay simulatorId={simulatorId} width={width} height={height} radius={radius}
        target={target} onPick={(el, tree) => void pick(el, tree)} onCancel={leave} />
    : null;

  return (
    <div className="sim-pane" data-dropping={drop.dropping || undefined} {...drop.handlers}>
      <div className="sim-stage" ref={holder}>
        {/* What the device does and what its stream is doing, over the device. The pane bar above is
            the pane's — in a side pane it is the tab strip, which keeps the width. */}
        <div className="sim-above" ref={above}>
          <SimulatorToolbar simulatorId={simulatorId} connected={live} width={box.width} frame={frame} shownAs={art?.name ?? null} duo={shows3d}
            liveSize={duo.panel !== null ? duo.screen : null} />
          {(duo.panel !== null || duo.hinge !== null) && <DuoPoses duo={duo} connected={live} />}
        </div>
        <div className="sim-screen"
          tabIndex={0} role="application" aria-label="Simulator screen"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
          style={{
            ["--sim-w" as string]: `${width}px`,
            ["--sim-h" as string]: `${height}px`,
            /* `path(...)`, not the bare path data. The stylesheet spends this straight into `clip-path`,
               and a custom property holding `M49 0L303 0…` makes that declaration INVALID — which is
               not a broken-looking screen but an unclipped one, so the device renders with square
               corners inside a frame whose own corners are round. `MachinePane` wraps its clip the
               same way. */
            ["--sim-clip" as string]: clip ? `path("${clip}")` : "none",
          }}>
          {/* ONE wrapper for all three answers, and that is a mechanism rather than a tidy-up: the
              picture is an `<img>` on an MJPEG stream, and re-parenting one drops the connection and
              brings it back black. Swapping the frame used to swap the element around it, so changing
              your mind about the frame cost you the screen for a second. The frame is now a data
              attribute on a node that never moves. */}
          <div className="sim-chassis" ref={chassis} data-frame={shows3d ? "duo" : onArt ? "art" : drawn ? "drawn" : "none"}
            style={onArt
              ? { width: `${onArt.frameWidth}px`, height: `${onArt.frameHeight}px` }
              : drawn
                ? { ["--sim-bezel" as string]: `${laid.frame.bezel}px`, ["--sim-outer-r" as string]: `${laid.frame.outerRadius}px` }
                : undefined}>
            <div className="sim-glass"
              style={onArt ? { position: "absolute", left: `${onArt.pictureLeft}px`, top: `${onArt.pictureTop}px` } : undefined}>
              {pictureEl}{overlay}
              {/* The picture is up and the touch and keyboard are not yet: the screen says so, without a modal. */}
              {!live && <span className="sim-veil" aria-hidden="true" />}
            </div>
            {/* The device, over its own screen. `aria-hidden` and no pointer events: it is a picture OF
                the phone lying on the phone, and a press meant for the device has to reach it through
                the parts of the art that overlap the screen's corners. Turned with the device — a
                landscape stream in an upright frame is a picture of nothing. */}
            {onArt && art && (
              <img className="sim-art" src={art.src} alt="" aria-hidden="true" draggable={false}
                style={{
                  width: `${onArt.artWidth}px`, height: `${onArt.artHeight}px`,
                  transform: `translate(${onArt.offsetX}px, ${onArt.offsetY}px) rotate(${onArt.rotation}deg)`,
                }} />
            )}
          </div>
          {!live && (
            <div className="sim-hint-live" role="status">
              <Spinner size={12} />Connecting the keyboard and touch…
            </div>
          )}
        </div>
        {/* …and under it, what is done WITH the device: recording its use for Laya, and a phone's offer
            to go live. The same pill as the toolbar, centred on the same line. */}
        <div className="sim-under" ref={below}>
          <LayaRecordRow simulatorId={simulatorId} />
          {state.physical && (state.stills === "camera" || state.stills === "camera-denied") && <LiveOffer stills={state.stills} />}
        </div>
      </div>
      {drop.dropping && <div className="session-drop" aria-hidden="true" />}
    </div>
  );
}

/**
 * Under a real iPhone whose picture is screenshots — about one a second, and every tap waiting behind
 * one — for a reason the person can change: Realm not yet allowed the camera, or refused it. macOS
 * reaches an iPhone's screen over the cable as a camera, and with the grant the picture is live video.
 *
 * Nothing at all while the picture is live, and nothing for the reasons nobody here can fix — a phone
 * on Wi-Fi, a build without the helper: a note that cannot lead anywhere is a note nobody reads twice.
 * Asking is a click, never a prompt that arrives on its own: the camera is not what anyone opened a
 * phone pane to give away, so the sentence and the tooltip say why before macOS asks.
 */
function LiveOffer({ stills }: { stills: "camera" | "camera-denied" }) {
  const [asking, setAsking] = useState(false);
  const show = () => {
    setAsking(true);
    void (window.realm?.phoneScreen?.showLive() ?? Promise.resolve("")).finally(() => setAsking(false));
  };
  return (
    <p className="sim-live">
      <span>Screenshots, not live video.</span>
      {stills === "camera"
        ? <button type="button" className="btn sm" disabled={asking} onClick={show}
            title="macOS asks whether Realm may use the camera: it reaches a connected iPhone's screen as one. Realm never turns on this Mac's camera.">Show live</button>
        : <button type="button" className="btn sm" onClick={() => void window.realm?.permissions.openSettings("camera")}
            title="Realm isn't allowed the camera, which is how macOS reaches a connected iPhone's screen. Turn Realm on under Camera and the picture goes live.">Open Camera settings</button>}
    </p>
  );
}

/** Where a pane's frame choice is kept: one settings row per simulator, so two panes on two phones
 *  can wear different frames and both survive a relaunch. */
const frameKey = (simulatorId: string): string => `simulator.frame:${simulatorId}`;

export type FrameChoice = {
  /** Realm's own frame around the picture, or the bare picture. No colours and no mockup image: a
   *  frame Realm draws in four finishes is still a frame Realm drew, and a device shown in this app
   *  should look like it is in this app. */
  kind: "none" | "framed";
  set: (kind: "none" | "framed") => void;
};

/** The stored choice, read once and written through. */
function useFrameChoice(simulatorId: string): FrameChoice {
  const [kind, setKind] = useState<"none" | "framed">("framed");

  useEffect(() => {
    let live = true;
    void rpc().call("settings.get", { key: frameKey(simulatorId) }).then((r) => {
      if (!live) return;
      const v = r.value as { kind?: unknown } | null;
      /* Only `none` is read back. Everything else stored here is either the frame or a mode this
         pane no longer has — a metal finish, a mockup image someone pointed it at — and all of them
         land on the frame, which is the one thing every device can wear. */
      if (v && typeof v === "object" && v.kind === "none") setKind("none");
    }).catch(() => {});
    return () => { live = false; };
  }, [simulatorId]);

  const set = useCallback((next: "none" | "framed") => {
    setKind(next);
    void rpc().call("settings.set", { key: frameKey(simulatorId), value: { kind: next } }).catch(() => {});
  }, [simulatorId]);

  return { kind, set };
}

/**
 * The device's accessibility tree, drawn over its picture: Select on a device.
 *
 * This is the one thing the pane could never do. Its picture is a single DOM node — every icon and
 * row inside it is pixels as far as the page is concerned — so Realm's element picker over a device
 * resolves to "the simulator" and nothing finer, and an agent asked about "General" had to guess at a
 * coordinate. The tree is the device saying what is on it, with a frame for each element, so a box can
 * be drawn around the real thing — and a click on one is a PICK, as a click in a page is while the web
 * picker is up: the element goes into the prompter the overlay names, and the overlay goes. It used to
 * tap the device instead, which is the one thing a person pointing at an element does not want done to
 * it; a tap is the picture's own, with the overlay off.
 *
 * Frames arrive in POINTS (the root Application node reports 440×956 on a 1320×2868 iPhone) and the
 * picture is in CSS pixels, so everything is scaled by the picture's width over the tree's. Mixing
 * the two is how an overlay ends up a third of the size of what it is outlining.
 *
 * Read on demand, not polled: the tree is a snapshot of a screen that changes when the device is
 * touched, and a poll would be a CLI round trip every second for a pane nobody is inspecting.
 */
function AxOverlay({ simulatorId, width, height, radius, target, onPick, onCancel }: {
  simulatorId: string; width: number; height: number; radius: number;
  /** The session a pick goes to, by its title — null when no session is open to take one. */
  target: string | null;
  onPick: (el: SimulatorAxElement, tree: SimulatorAxTree) => void;
  onCancel: () => void;
}) {
  const [tree, setTree] = useState<SimulatorAxTree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const read = useCallback(() => {
    setBusy(true);
    void rpc().call("simulators.ax", { simulatorId })
      .then((r) => { setTree(r.tree); setError(null); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }, [simulatorId]);
  useEffect(read, [read]);

  /* Escape is the way out, as it is out of every picker — taken before the device's own keys, which
     would send it to the phone, and only from this pane or from nothing focused at all: a field, a
     menu or a sheet elsewhere keeps its own Escape. */
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const at = document.activeElement;
      if (at && at !== document.body && !root.current?.closest(".sim-pane")?.contains(at)) return;
      e.preventDefault();
      e.stopPropagation();
      cancel.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const scale = tree && tree.screen.width > 0 ? width / tree.screen.width : 0;
  const count = tree ? [`${tree.elements.length} elements`, tree.app].filter(Boolean).join(" · ") : undefined;
  return (
    <div ref={root} className="sim-ax" role="group" aria-label={target ? `Pick an element for ${target}` : "The device's elements"}
      style={{ width: `${width}px`, height: `${height}px`, clipPath: `inset(0 round ${radius}px)` }}>
      {tree && scale > 0 && tree.elements.map((el) => (
        <AxBox key={el.path} el={el} scale={scale} onPick={() => onPick(el, tree)} />
      ))}
      {/* The controls sit ON the overlay rather than in the bar: they belong to the thing that is
          open, and they leave with it. What a click does is said here, before anyone makes one — and
          the session's name is the part that varies, so it is the one the bar's width goes to: the
          way out is a key and Re-read a glyph, each with its sentence on its tooltip. */}
      <div className="sim-ax-bar">
        {/* The home screen's root node reports an empty name — SpringBoard does not call itself
            anything — so the count's separator goes with it rather than trailing into nothing. */}
        <span className="sim-ax-count" title={count}>
          {error ? error
            : tree ? (target ? `Click to add to ${target}` : "No session is open to add to")
              : busy ? "Reading the screen…" : "—"}
        </span>
        {tree && <kbd className="sim-ax-esc" title="Esc to cancel">Esc</kbd>}
        <button type="button" className="icon-btn" aria-label="Re-read the screen" title="Re-read the screen" onClick={read} disabled={busy}>
          <Icon name="reload" size={14} />
        </button>
      </div>
    </div>
  );
}

/** One element's box. A button, because it does something — and named by what the DEVICE calls it,
 *  which is the whole point: a screen reader here reads the device's own labels. A disabled element is
 *  picked like any other: why it is disabled is often the question. */
function AxBox({ el, scale, onPick }: { el: SimulatorAxElement; scale: number; onPick: () => void }) {
  const name = el.label || el.value || el.id || el.role;
  return (
    <button type="button" className="sim-ax-box" data-role={el.role} data-disabled={!el.enabled || undefined}
      aria-label={`${name}${el.enabled ? "" : " (disabled)"}`} title={`${name} — ${el.role}${el.value ? ` · ${el.value}` : ""}`}
      style={{ left: `${el.frame.x * scale}px`, top: `${el.frame.y * scale}px`,
               width: `${el.frame.width * scale}px`, height: `${el.frame.height * scale}px` }}
      onClick={onPick}>
      <span className="sim-ax-label">{name}</span>
    </button>
  );
}
