import { afterEach, describe, expect, it, vi } from "vitest";
import { FRAG, THREAD_LOOK, WallRenderer, wallTones } from "./wall-gl";

/* jsdom has no WebGL: a context that records the viewport and the uniforms the draw sets. */
function recordingGl() {
  const calls = { viewport: [] as number[][], uniforms: new Map<string, number[]>() };
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_t, name: string) {
      if (name === "viewport") return (...a: number[]) => calls.viewport.push(a);
      if (name === "getUniformLocation") return (_p: unknown, u: string) => u;
      if (name === "uniform2f") return (u: string, x: number, y: number) => calls.uniforms.set(u, [x, y]);
      if (name === "getShaderParameter" || name === "getProgramParameter") return () => true;
      if (/^[A-Z_0-9]+$/.test(name)) return 0;
      return () => ({});
    },
  });
  return { gl, calls };
}

/** Where a device pixel of the canvas lands on the dither's grid, as FRAG works it out (y up, from the canvas's bottom). */
function cellAt(px: number, py: number, u: Map<string, number[]>) {
  const [ox, oy] = u.get("u_origin") as [number, number], [rx, ry] = u.get("u_res") as [number, number], [gx, gy] = u.get("u_grid") as [number, number];
  return [Math.floor(((px - ox) * gx) / rx), Math.floor(((ry - (py - oy)) * gy) / ry)];
}

afterEach(() => vi.unstubAllGlobals());

describe("WallRenderer's draw into the pane's part of a window-sized canvas", () => {
  it("draws only the bottom-right w x h, with the pane's top-left pixel the grid's first cell", () => {
    vi.stubGlobal("WebGL2RenderingContext", class {});
    const { gl, calls } = recordingGl();
    const canvas = document.createElement("canvas");
    canvas.width = 3200;
    canvas.height = 2000;
    canvas.getContext = (() => gl) as unknown as HTMLCanvasElement["getContext"];
    const r = new WallRenderer(canvas);
    r.ready = true;
    const look = THREAD_LOOK.dark;
    r.draw(look, wallTones([0.1, 0.1, 0.1], [0.9, 0.9, 0.9], look.lift), [10, 240], 2, 0, { w: 1800, h: 1500 });

    // The pane is the canvas's bottom-right 1800 x 1500 device px; GL's y runs up from the bottom.
    expect(calls.viewport.at(-1)).toEqual([1400, 0, 1800, 1500]);
    expect(calls.uniforms.get("u_res")).toEqual([1800, 1500]);
    expect(calls.uniforms.get("u_grid")).toEqual([900, 750]);
    // The shader measures from the viewport's corner, so the grid starts at the pane's edge.
    expect(FRAG).toContain("vec2(gl_FragCoord.x - u_origin.x, u_res.y - (gl_FragCoord.y - u_origin.y))");
    expect(cellAt(1400.5, 1499.5, calls.uniforms)).toEqual([0, 0]);
    expect(cellAt(3199.5, 0.5, calls.uniforms)).toEqual([899, 749]);
    // Two device px a cell at dpr 2: the second column starts two px in.
    expect(cellAt(1402.5, 1499.5, calls.uniforms)).toEqual([1, 0]);
  });

  it("draws the whole canvas when given no size", () => {
    vi.stubGlobal("WebGL2RenderingContext", class {});
    const { gl, calls } = recordingGl();
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 600;
    canvas.getContext = (() => gl) as unknown as HTMLCanvasElement["getContext"];
    const r = new WallRenderer(canvas);
    r.ready = true;
    const look = THREAD_LOOK.light;
    r.draw(look, wallTones([0.95, 0.95, 0.95], [0.1, 0.1, 0.1], look.lift), [10, 240], 1, 0);
    expect(calls.viewport.at(-1)).toEqual([0, 0, 1000, 600]);
    expect(calls.uniforms.get("u_origin")).toEqual([0, 0]);
    expect(cellAt(0.5, 599.5, calls.uniforms)).toEqual([0, 0]);
  });
});
