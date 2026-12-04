import { describe, expect, it, vi } from "vitest";
import { DevToolsDock, isDevToolsShortcut, type DevToolsSurface } from "./devtools-dock";

function rig({ page = true } = {}) {
  const surfaces: (DevToolsSurface & { log: string[] })[] = [];
  const sent: [string, boolean][] = [];
  const inspected: [string, number, number][] = [];
  const dock = new DevToolsDock({
    open: () => {
      if (!page) return null;
      const log: string[] = [];
      const s = { log, setBounds: (r: { x: number; y: number; width: number; height: number }) => log.push(`bounds:${r.x},${r.y},${r.width}x${r.height}`),
        setVisible: (v: boolean) => log.push(`visible:${v}`), focus: () => log.push("focus"), destroy: () => log.push("destroy") };
      surfaces.push(s);
      return s;
    },
    inspect: (id, x, y) => inspected.push([id, x, y]),
    send: (id, open) => sent.push([id, open]),
    scaleFactor: () => 2,
  });
  return { dock, surfaces, sent, inspected };
}

describe("DevToolsDock", () => {
  it("opens one surface per browser, says so, and closes it the same way", () => {
    const { dock, surfaces, sent } = rig();
    dock.open("b1");
    dock.open("b1");
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.log).toEqual(["focus"]);
    expect(dock.isOpen("b1")).toBe(true);
    dock.toggle("b1");
    expect(dock.isOpen("b1")).toBe(false);
    expect(surfaces[0]!.log.at(-1)).toBe("destroy");
    expect(sent).toEqual([["b1", true], ["b1", false]]);
    dock.close("b1");
    expect(sent).toHaveLength(2);
  });

  it("Inspect Element opens DevTools if need be, then selects the element at the point", () => {
    const { dock, surfaces, inspected } = rig();
    dock.open("b1", { x: 12, y: 30 });
    dock.open("b1", { x: 50, y: 60 });
    expect(surfaces).toHaveLength(1);
    expect(inspected).toEqual([["b1", 12, 30], ["b1", 50, 60]]);
  });

  it("with no page there is nothing to open and nothing to tell", () => {
    const { dock, sent, inspected } = rig({ page: false });
    dock.open("b1", { x: 1, y: 1 });
    expect(dock.isOpen("b1")).toBe(false);
    expect(sent).toEqual([]);
    expect(inspected).toEqual([]);
  });

  it("places the surface inset to the pixel grid, and shows it only with room to show it", () => {
    const { dock, surfaces } = rig();
    dock.setBounds("b1", { x: 0, y: 0, width: 10, height: 10 }, 2, true); // not open: nothing to place
    dock.open("b1");
    dock.setBounds("b1", { x: 10.4, y: 300.2, width: 400.3, height: 200 }, 2, true);
    expect(surfaces[0]!.log.slice(-2)).toEqual(["bounds:11,301,399x199", "visible:true"]);
    dock.setBounds("b1", { x: 10, y: 300, width: 0, height: 200 }, 2, true);
    expect(surfaces[0]!.log.at(-1)).toBe("visible:false");
    dock.setBounds("b1", { x: 10, y: 300, width: 400, height: 200 }, 2, false);
    expect(surfaces[0]!.log.at(-1)).toBe("visible:false");
  });

  it("a pane that unmounts hides DevTools and keeps them open", () => {
    const { dock, surfaces } = rig();
    dock.open("b1");
    dock.hide("b1");
    expect(surfaces[0]!.log.at(-1)).toBe("visible:false");
    expect(dock.isOpen("b1")).toBe(true);
  });

  it("closeAll takes every surface down", () => {
    const { dock, surfaces } = rig();
    dock.open("b1"); dock.open("b2");
    dock.closeAll();
    expect(surfaces.map((s) => s.log.at(-1))).toEqual(["destroy", "destroy"]);
    expect(dock.isOpen("b2")).toBe(false);
  });
});

describe("isDevToolsShortcut", () => {
  const key = (over: Partial<Parameters<typeof isDevToolsShortcut>[0]> = {}) =>
    ({ type: "keyDown", key: "ˆ", code: "KeyI", meta: true, alt: true, control: false, shift: false, ...over });
  it("is ⌥⌘I on a Mac, by the physical key", () => {
    expect(isDevToolsShortcut(key(), "darwin")).toBe(true);
    expect(isDevToolsShortcut(key({ alt: false }), "darwin")).toBe(false);
    expect(isDevToolsShortcut(key({ shift: true }), "darwin")).toBe(false);
    expect(isDevToolsShortcut(key({ type: "keyUp" }), "darwin")).toBe(false);
    expect(isDevToolsShortcut(key({ code: "KeyJ", key: "∆" }), "darwin")).toBe(false);
  });
  it("is ⌃⇧I elsewhere", () => {
    expect(isDevToolsShortcut(key({ meta: false, alt: false, control: true, shift: true, key: "I" }), "linux")).toBe(true);
    expect(isDevToolsShortcut(key(), "linux")).toBe(false);
  });
});
