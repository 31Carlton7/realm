import { describe, expect, it } from "vitest";
import {
  ASSISTANT_BAR, ASSISTANT_PANEL_SIZE, QUICK_CHAT_BAR, QUICK_CHAT_PANEL_INSET, QUICK_CHAT_PANEL_MAX_HEIGHT, QUICK_CHAT_PANEL_OPTIONS, QUICK_CHAT_PANEL_SIZE, QuickChatPanel, QuickChatShortcut,
  assistantPanelFit, assistantPanelPlace, assistantPanelTop, blurDismisses, captureOverlayUp, quickChatPanelFit, quickChatPanelPlace, quickChatPanelStep, quickChatPanelWaitsForDraw, type PanelWindow,
} from "./quick-chat-panel";

const DISPLAY = { x: 0, y: 25, width: 1440, height: 875 };

function fakeWindow() {
  const calls: string[] = [];
  let visible = false;
  let destroyed = false;
  const win: PanelWindow = {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    showInactive: () => { visible = true; calls.push("showInactive"); },
    focus: () => { calls.push("focus"); },
    hide: () => { visible = false; calls.push("hide"); },
    destroy: () => { destroyed = true; visible = false; calls.push("destroy"); },
    setContentProtection: (on) => { calls.push(`protect ${on}`); },
    webContents: { focus: () => { calls.push("page focus"); }, send: (channel) => { calls.push(`send ${channel}`); } },
  };
  return { win, calls, destroy: () => { destroyed = true; visible = false; } };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the panel window's options", () => {
  it("keeps the title empty, since a protected window is still listed by name", () => {
    expect(QUICK_CHAT_PANEL_OPTIONS.title).toBe("");
  });

  it("is a frameless window that starts hidden and can take the keyboard", () => {
    expect(QUICK_CHAT_PANEL_OPTIONS).toMatchObject({ frame: false, show: false, focusable: true, skipTaskbar: true });
  });

  it("is transparent and casts no shadow of its own, so the page's capsule is the only shape", () => {
    expect(QUICK_CHAT_PANEL_OPTIONS).toMatchObject({ transparent: true, hasShadow: false, roundedCorners: false });
  });

  it("opens as ChatGPT's companion bar, 330 by 40, inside a margin that holds its shadow", () => {
    expect(QUICK_CHAT_BAR).toEqual({ width: 330, height: 40 });
    expect(QUICK_CHAT_PANEL_OPTIONS).toMatchObject({ width: 330 + 2 * QUICK_CHAT_PANEL_INSET, height: 40 + 2 * QUICK_CHAT_PANEL_INSET });
  });
});

describe("quickChatPanelPlace", () => {
  const { width, height } = QUICK_CHAT_PANEL_SIZE;

  it("opens in the bottom-right corner of the display the pointer is on, the bar 16 points in", () => {
    const second = { x: 1440, y: 0, width: 1920, height: 1080 };
    const at = quickChatPanelPlace(null, [DISPLAY, second], second);
    expect(at).toEqual({ x: 1440 + 1920 - width - (16 - QUICK_CHAT_PANEL_INSET), y: 1080 - height - (16 - QUICK_CHAT_PANEL_INSET) });
    expect(1440 + 1920 - (at.x + QUICK_CHAT_PANEL_INSET + QUICK_CHAT_BAR.width)).toBe(16);
  });

  it("opens where it was dragged to", () => {
    const saved = { x: 900, y: 300, ...QUICK_CHAT_PANEL_SIZE, maximized: false, fullScreen: false };
    expect(quickChatPanelPlace(saved, [DISPLAY], DISPLAY)).toEqual({ x: 900, y: 300 });
  });

  it("keeps a place saved while it was grown by its bottom edge, where the bar was", () => {
    const saved = { x: 900, y: 300, width, height: 400, maximized: false, fullScreen: false };
    expect(quickChatPanelPlace(saved, [DISPLAY], DISPLAY)).toEqual({ x: 900, y: 300 + 400 - height });
  });

  it("forgets a place on a display that has gone", () => {
    const saved = { x: 4000, y: 300, ...QUICK_CHAT_PANEL_SIZE, maximized: false, fullScreen: false };
    expect(quickChatPanelPlace(saved, [DISPLAY], DISPLAY)).toEqual({ x: 1440 - width, y: 25 + 875 - height });
  });
});

describe("quickChatPanelFit", () => {
  const bar = { x: 1000, y: 800, ...QUICK_CHAT_PANEL_SIZE };
  const bottom = bar.y + bar.height;

  it("grows the window up out of the bar: the bottom edge and the left stay where they are", () => {
    const grown = quickChatPanelFit(bar, 300, DISPLAY);
    expect(grown).toEqual({ x: 1000, y: bottom - 300 - 2 * QUICK_CHAT_PANEL_INSET, width: bar.width, height: 300 + 2 * QUICK_CHAT_PANEL_INSET });
    expect(quickChatPanelFit(grown, QUICK_CHAT_BAR.height, DISPLAY)).toEqual(bar);
  });

  it("never shrinks below the bar, nor grows past the ceiling", () => {
    expect(quickChatPanelFit(bar, 0, DISPLAY)).toEqual(bar);
    expect(quickChatPanelFit(bar, Number.NaN, DISPLAY)).toEqual(bar);
    expect(quickChatPanelFit(bar, 5000, DISPLAY).height).toBe(QUICK_CHAT_PANEL_MAX_HEIGHT + 2 * QUICK_CHAT_PANEL_INSET);
  });

  it("stops at the top of the work area rather than leaving the display", () => {
    const high = { ...bar, y: 200 };
    const grown = quickChatPanelFit(high, QUICK_CHAT_PANEL_MAX_HEIGHT, DISPLAY);
    expect(grown.y).toBe(DISPLAY.y);
    expect(grown.y + grown.height).toBe(high.y + high.height);
  });
});

describe("QuickChatPanel", () => {
  it("opens without activating: shown inactive, then given the keyboard, then told", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.toggle();
    expect(panel.isOpen()).toBe(true);
    await settled();
    expect(w.calls).toEqual(["protect false", "showInactive", "focus", "page focus", "send quick-chat-panel:shown"]);
  });

  it("can be made ahead of the first open, hidden, and that open shows the window already made", async () => {
    const w = fakeWindow();
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: w.win, ready: Promise.resolve() }; });
    panel.prepare();
    await settled();
    expect(made).toBe(1);
    expect(panel.isOpen()).toBe(false);
    expect(w.calls).toEqual([]);
    panel.prepare();
    panel.open(); await settled();
    expect(made).toBe(1);
    expect(w.calls).toEqual(["protect false", "showInactive", "focus", "page focus", "send quick-chat-panel:shown"]);
  });

  it("is made ahead for the chord, and for a double-tap of Command with no chord", async () => {
    for (const keys of [{ chord: true, doubleTap: false }, { chord: false, doubleTap: true }, { chord: true, doubleTap: true }]) {
      let made = 0;
      const panel = new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; });
      panel.prepareFor(keys); await settled();
      expect(made, JSON.stringify(keys)).toBe(1);
      expect(panel.isOpen()).toBe(false);
    }
  });

  it("waits for a Realm window to draw before making the panel ahead, for the chord and the double-tap", async () => {
    for (const keys of [{ chord: true, doubleTap: false }, { chord: false, doubleTap: true }]) {
      let made = 0;
      const panel = new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; }, "darwin", { waitForDraw: true });
      panel.prepareFor(keys); await settled();
      expect(made, JSON.stringify(keys)).toBe(0);
      panel.windowDrawn(); await settled();
      expect(made, JSON.stringify(keys)).toBe(1);
      expect(panel.isOpen()).toBe(false);
      panel.windowDrawn();
      expect(made).toBe(1);
    }
  });

  it("makes nothing at the draw when the last key was switched off while it waited", async () => {
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; }, "darwin", { waitForDraw: true });
    panel.prepareFor({ chord: false, doubleTap: true });
    panel.prepareFor({ chord: false, doubleTap: false });
    panel.windowDrawn(); await settled();
    expect(made).toBe(0);
  });

  it("still opens on a press that comes before the draw", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }), "darwin", { waitForDraw: true });
    panel.prepareFor({ chord: false, doubleTap: true });
    panel.open(); await settled();
    expect(w.calls).toContain("showInactive");
  });

  it("waits for the draw unless the live script asks for the launch-time order", () => {
    expect(quickChatPanelWaitsForDraw({})).toBe(true);
    expect(quickChatPanelWaitsForDraw({ REALM_QUICK_CHAT_PREPARE_AT_LAUNCH: "1" })).toBe(false);
  });

  it("makes nothing ahead while no key opens it from another app", async () => {
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; });
    panel.prepareFor({ chord: false, doubleTap: false }); await settled();
    expect(made).toBe(0);
    expect(panel.window()).toBeNull();
  });

  it("destroys the window made ahead once neither key opens it, and makes a new one when one does again", async () => {
    const first = fakeWindow(), second = fakeWindow();
    const windows = [first, second];
    const panel = new QuickChatPanel(() => ({ win: windows.shift()!.win, ready: Promise.resolve() }));
    panel.prepareFor({ chord: false, doubleTap: true }); await settled();
    panel.prepareFor({ chord: false, doubleTap: false });
    expect(first.calls).toEqual(["destroy"]);
    expect(panel.window()).toBeNull();
    panel.prepareFor({ chord: true, doubleTap: false }); await settled();
    expect(panel.window()).toBe(second.win);
  });

  it("opens without the keyboard for the assistant's keys: shown inactive and told, never focused", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.openInactive();
    expect(panel.isOpen()).toBe(true);
    await settled();
    expect(w.calls).toEqual(["protect false", "showInactive", "send quick-chat-panel:shown"]);
  });

  it("is made ahead for the assistant's chords alone", async () => {
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; });
    panel.prepareFor({ chord: false, doubleTap: false, assistant: true }); await settled();
    expect(made).toBe(1);
  });

  it("is made ahead, and kept, for starting the assistant when a call starts alone", async () => {
    const w = fakeWindow();
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: w.win, ready: Promise.resolve() }; });
    panel.prepareFor({ chord: false, doubleTap: false, autoStart: true }); await settled();
    panel.prepareFor({ chord: false, doubleTap: false, autoStart: true });
    expect(made).toBe(1);
    expect(w.calls).not.toContain("destroy");
  });

  it("keeps a hidden panel whose page is listening when no key opens it any more", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.openInactive(); await settled();
    panel.close();
    panel.prepareFor({ chord: false, doubleTap: false }, true);
    expect(w.calls).not.toContain("destroy");
    expect(panel.window()).toBe(w.win);
  });

  it("leaves an open panel on screen when the last key is switched off", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.open(); await settled();
    panel.prepareFor({ chord: false, doubleTap: false });
    expect(w.calls).not.toContain("destroy");
    expect(panel.isOpen()).toBe(true);
  });

  it("makes nothing ahead of time off macOS", () => {
    let made = 0;
    new QuickChatPanel(() => { made++; return { win: fakeWindow().win, ready: Promise.resolve() }; }, "linux").prepare();
    expect(made).toBe(0);
  });

  it("lets go of a window made ahead whose page failed, so the first open makes a new one", async () => {
    const first = fakeWindow(), second = fakeWindow();
    const windows = [first, second];
    const panel = new QuickChatPanel(() => ({ win: windows.shift()!.win, ready: windows.length === 1 ? Promise.reject(new Error("load")) : Promise.resolve() }));
    panel.prepare(); await settled();
    expect(first.calls).toEqual(["destroy"]);
    panel.open(); await settled();
    expect(second.calls).toContain("showInactive");
  });

  it("is put away by the same call that opened it", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.toggle();
    await settled();
    panel.toggle();
    expect(panel.isOpen()).toBe(false);
    expect(w.calls.at(-1)).toBe("hide");
  });

  it("tells the page it is hidden, so the next open starts from folded shapes, and says nothing when it was not shown", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.open();
    await settled();
    panel.close();
    expect(w.calls.slice(-2)).toEqual(["send quick-chat-panel:hidden", "hide"]);
    panel.close();
    expect(w.calls.filter((c) => c === "send quick-chat-panel:hidden")).toHaveLength(1);
  });

  it("makes the window once and shows the same one again", async () => {
    const w = fakeWindow();
    let made = 0;
    const panel = new QuickChatPanel(() => { made++; return { win: w.win, ready: Promise.resolve() }; });
    panel.open(); await settled();
    panel.close();
    panel.open(); await settled();
    expect(made).toBe(1);
    expect(w.calls.filter((c) => c === "showInactive")).toHaveLength(2);
  });

  it("does not show a panel that was put away while its page was loading", async () => {
    const w = fakeWindow();
    let loaded = () => {};
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: new Promise<void>((resolve) => { loaded = resolve; }) }));
    panel.toggle();
    panel.toggle();
    loaded();
    await settled();
    expect(w.calls).toEqual([]);
  });

  it("makes a new window after the old one was destroyed", async () => {
    const first = fakeWindow();
    const second = fakeWindow();
    const windows = [first, second];
    const panel = new QuickChatPanel(() => ({ win: windows.shift()!.win, ready: Promise.resolve() }));
    panel.open(); await settled();
    first.destroy();
    expect(panel.isOpen()).toBe(false);
    panel.toggle(); await settled();
    expect(second.calls).toContain("showInactive");
  });

  it("stays closed while there is nothing to make it from", () => {
    const panel = new QuickChatPanel(() => null);
    panel.toggle();
    expect(panel.isOpen()).toBe(false);
  });

  it("lets go of a window whose page failed to load, so the next press makes a new one", async () => {
    const failed = fakeWindow();
    const loaded = fakeWindow();
    const windows = [{ win: failed.win, ready: Promise.reject(new Error("ERR_FILE_NOT_FOUND")) }, { win: loaded.win, ready: Promise.resolve() }];
    const panel = new QuickChatPanel(() => windows.shift()!);
    panel.toggle(); await settled();
    expect(panel.isOpen()).toBe(false);
    expect(failed.calls).toEqual(["destroy"]);
    panel.toggle(); await settled();
    expect(panel.isOpen()).toBe(true);
    expect(loaded.calls).toContain("showInactive");
  });

  it.each(["linux", "win32"])("makes no window on %s, where the panel was never measured", async (platform) => {
    let made = 0;
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => { made++; return { win: w.win, ready: Promise.resolve() }; }, platform);
    panel.toggle(); await settled();
    expect(made).toBe(0);
    expect(panel.isOpen()).toBe(false);
    expect(w.calls).toEqual([]);
  });

  it("shows in captures until hiding is switched on, and follows the switch while open", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.open(); await settled();
    expect(w.calls[0]).toBe("protect false");
    panel.setHiddenFromSharing(true);
    expect(w.calls.at(-1)).toBe("protect true");
    panel.setHiddenFromSharing(false);
    expect(w.calls.at(-1)).toBe("protect false");
  });

  it("keeps the meeting assistant out of captures whatever the switch says, and goes back to the switch on the chat", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.open(); await settled();
    panel.setAssistant(true);
    expect(w.calls.at(-1)).toBe("protect true");
    panel.setHiddenFromSharing(false);
    expect(w.calls.at(-1)).toBe("protect true");
    panel.setAssistant(false);
    expect(w.calls.at(-1)).toBe("protect false");
    panel.setHiddenFromSharing(true);
    panel.setAssistant(false);
    expect(w.calls.at(-1)).toBe("protect true");
  });

  it("is protected before it shows when it opens for the assistant", async () => {
    const w = fakeWindow();
    const panel = new QuickChatPanel(() => ({ win: w.win, ready: Promise.resolve() }));
    panel.openInactive();
    panel.setAssistant(true);
    await settled();
    expect(w.calls.slice(w.calls.indexOf("showInactive") - 1, w.calls.indexOf("showInactive"))).toEqual(["protect true"]);
  });

  it("starts a new page on the chat, which follows the switch", async () => {
    const first = fakeWindow();
    const second = fakeWindow();
    const windows = [first, second];
    const panel = new QuickChatPanel(() => ({ win: windows.shift()!.win, ready: Promise.resolve() }));
    panel.open(); await settled();
    panel.setAssistant(true);
    first.destroy();
    panel.open(); await settled();
    expect(second.calls[0]).toBe("protect false");
  });
});

describe("QuickChatShortcut", () => {
  function system(taken: string[] = [], platform?: string) {
    const held = new Map<string, () => void>();
    const shortcut = new QuickChatShortcut({
      register: (accelerator, press) => { if (taken.includes(accelerator)) return false; held.set(accelerator, press); return true; },
      unregister: (accelerator) => { held.delete(accelerator); },
      press: () => { presses++; },
      platform,
    });
    let presses = 0;
    return { shortcut, held, presses: () => presses };
  }

  it("registers the chord, and a press of it toggles", () => {
    const s = system();
    expect(s.shortcut.set("ctrl+alt+space")).toEqual({ chord: "ctrl+alt+space", registered: true });
    s.held.get("Control+Alt+Space")!();
    expect(s.presses()).toBe(1);
  });

  it("says so when the system refuses the chord", () => {
    const s = system(["Control+Alt+Space"]);
    expect(s.shortcut.set("ctrl+alt+space")).toEqual({ chord: "ctrl+alt+space", registered: false });
    expect(s.held.size).toBe(0);
  });

  it("lets go of the old chord when it is replaced, and of the last one when cleared", () => {
    const s = system();
    s.shortcut.set("ctrl+alt+space");
    s.shortcut.set("mod+shift+j");
    expect([...s.held.keys()]).toEqual(["Command+Shift+J"]);
    expect(s.shortcut.set(null)).toEqual({ chord: null, registered: false });
    expect(s.held.size).toBe(0);
  });

  it("registers nothing for a chord that cannot be a system-wide key", () => {
    const s = system();
    expect(s.shortcut.set("shift+a")).toEqual({ chord: null, registered: false });
    expect(s.held.size).toBe(0);
  });

  it.each(["linux", "win32"])("registers no system-wide key on %s, whatever chord is stored", (platform) => {
    const s = system([], platform);
    expect(s.shortcut.set("ctrl+alt+space")).toEqual({ chord: null, registered: false });
    expect(s.held.size).toBe(0);
  });

  it("does not unregister a chord it never held", () => {
    const unregistered: string[] = [];
    const shortcut = new QuickChatShortcut({ register: () => false, unregister: (a) => { unregistered.push(a); }, press: () => {} });
    shortcut.set("ctrl+alt+space");
    shortcut.set("mod+shift+j");
    shortcut.release();
    expect(unregistered).toEqual([]);
  });
});

describe("quickChatPanelStep", () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const middle = (1440 - QUICK_CHAT_PANEL_SIZE.width) / 2;
  const right = 1440 - QUICK_CHAT_PANEL_SIZE.width;

  it("moves from the right edge to the middle, then to the left edge, and stays there", () => {
    expect(quickChatPanelStep(right, area, -1)).toBe(middle);
    expect(quickChatPanelStep(middle, area, -1)).toBe(0);
    expect(quickChatPanelStep(0, area, -1)).toBe(0);
  });

  it("moves from the left edge to the middle, then to the right edge, and stays there", () => {
    expect(quickChatPanelStep(0, area, 1)).toBe(middle);
    expect(quickChatPanelStep(middle, area, 1)).toBe(right);
    expect(quickChatPanelStep(right, area, 1)).toBe(right);
  });

  it("goes to the next place in that direction from where it was dragged", () => {
    expect(quickChatPanelStep(middle + 40, area, -1)).toBe(middle);
    expect(quickChatPanelStep(middle + 40, area, 1)).toBe(right);
    expect(quickChatPanelStep(20, area, -1)).toBe(0);
  });

  it("keeps to the display it is on", () => {
    const second = { x: 1440, y: 0, width: 1920, height: 1080 };
    expect(quickChatPanelStep(1440, second, 1)).toBe(1440 + Math.round((1920 - QUICK_CHAT_PANEL_SIZE.width) / 2));
    expect(quickChatPanelStep(3000, second, 1)).toBe(1440 + 1920 - QUICK_CHAT_PANEL_SIZE.width);
  });
});

describe("the meeting assistant's place, which the quick chat's is not", () => {
  const { width } = ASSISTANT_PANEL_SIZE;
  const flat = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: DISPLAY };
  const notched = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 38, width: 1512, height: 944 } };

  it("is a pill 440 by 40 in a margin at its sides and bottom, and the quick chat's bar is still ChatGPT's 330", () => {
    expect(ASSISTANT_BAR).toEqual({ width: 440, height: 40 });
    expect(ASSISTANT_PANEL_SIZE).toEqual({ width: 440 + 2 * QUICK_CHAT_PANEL_INSET, height: 40 + QUICK_CHAT_PANEL_INSET });
    expect(QUICK_CHAT_BAR).toEqual({ width: 330, height: 40 });
  });

  it("opens centred at the top of the main display, over the menu bar when there is no notch", () => {
    expect(assistantPanelPlace(null, [flat.bounds], flat)).toEqual({ x: (1440 - width) / 2, y: 6 });
  });

  it("hangs from the menu bar's lower edge under a notch, which draws nothing", () => {
    expect(assistantPanelPlace(null, [notched.bounds], notched)).toEqual({ x: (1512 - width) / 2, y: 40 });
    expect(assistantPanelTop(notched)).toBe(40);
  });

  it("keeps a place it was dragged to by its top edge, and comes back to the top when that is off every display", () => {
    const saved = { x: 900, y: 300, ...ASSISTANT_PANEL_SIZE, height: 400, maximized: false, fullScreen: false };
    expect(assistantPanelPlace(saved, [flat.bounds], flat)).toEqual({ x: 900, y: 300 });
    expect(assistantPanelPlace({ ...saved, x: 9000 }, [flat.bounds], flat)).toEqual({ x: (1440 - width) / 2, y: 6 });
  });

  it("grows down out of the pill with its top held, and stops at the display's bottom", () => {
    const pill = { x: 500, y: 6, ...ASSISTANT_PANEL_SIZE };
    const area = { x: 0, y: 0, width: 1440, height: 900 };
    expect(assistantPanelFit(pill, 300, area)).toEqual({ x: 500, y: 6, width, height: 300 + QUICK_CHAT_PANEL_INSET });
    expect(assistantPanelFit(pill, 0, area)).toEqual(pill);
    expect(assistantPanelFit(pill, 5000, area).height).toBe(QUICK_CHAT_PANEL_MAX_HEIGHT + QUICK_CHAT_PANEL_INSET);
    const grown = assistantPanelFit({ ...pill, y: 700 }, QUICK_CHAT_PANEL_MAX_HEIGHT, area);
    expect(grown.y + grown.height).toBe(900);
  });

  it("steps along its own width, so the right-hand stop keeps the pill on the display", () => {
    const area = { x: 0, y: 0, width: 1440, height: 900 };
    expect(quickChatPanelStep(0, area, 1, width)).toBe(Math.round((1440 - width) / 2));
    expect(quickChatPanelStep(600, area, 1, width)).toBe(1440 - width);
  });
});

describe("a blur while a screenshot is framed", () => {
  /* The window list as `screencapture -i` left it on this Mac (measured 2026-12-04): its shield at
     level 1498, the panel at the screen-saver level, and the Window Server's own at 24. */
  const DESK = [{ owner: "Window Server", layer: 24 }, { owner: "Realm", layer: 1000 }];
  const SHIELD = { owner: "screencapture", layer: 1498 };

  it("sees macOS's capture overlay, CleanShot's, and any window above the panel's own level", () => {
    expect(captureOverlayUp([...DESK, SHIELD], "Realm")).toBe(true);
    expect(captureOverlayUp([...DESK, { owner: "screencaptureui", layer: 25 }], "Realm")).toBe(true);
    expect(captureOverlayUp([...DESK, { owner: "CleanShot X", layer: 103 }], "Realm")).toBe(true);
    expect(captureOverlayUp([...DESK, { owner: "Some Shield", layer: 2001 }], "Realm")).toBe(true);
  });

  it("does not take the desktop, the menu bar or the panel itself for one", () => {
    expect(captureOverlayUp(DESK, "Realm")).toBe(false);
    expect(captureOverlayUp([...DESK, { owner: "Realm", layer: 2001 }, { owner: "Safari", layer: 0 }], "Realm")).toBe(false);
  });

  it("is no dismissal while the overlay is up, and is one once nothing is framing the screen", async () => {
    expect(await blurDismisses(async () => [...DESK, SHIELD], "Realm", 0)).toBe(false);
    expect(await blurDismisses(async () => DESK, "Realm", 0)).toBe(true);
  });

  it("looks again a moment later, for an overlay ordered in after the keyboard left", async () => {
    const reads = [DESK, [...DESK, SHIELD]];
    expect(await blurDismisses(async () => reads.shift() ?? DESK, "Realm", 0)).toBe(false);
  });

  it("treats a window list it cannot read as no overlay, so Escape and a click away still work", async () => {
    expect(await blurDismisses(() => Promise.reject(new Error("osascript")), "Realm", 0)).toBe(true);
  });
});
