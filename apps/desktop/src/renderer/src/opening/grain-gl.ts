import { STRIDE, type Frame } from "./timeline";

/**
 * The grains, one instanced draw a frame: a grain is one quad the size of a wall cell, placed and
 * coloured by the timeline (timeline.ts). The buffer is made once at the most grains there will be and
 * only refilled, so a frame allocates nothing.
 */
const VERT = `#version 300 es
in vec2 a_corner;
in vec2 i_pos;
in vec4 i_col;
uniform vec2 u_screen;
uniform float u_cell;
out vec4 v_col;
void main() {
  vec2 p = (i_pos + a_corner * u_cell) / u_screen;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
  v_col = i_col;
}`;

const FRAG = `#version 300 es
precision mediump float;
in vec4 v_col;
out vec4 o;
void main() { o = v_col; }`;

export class GrainRenderer {
  private gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private buf: WebGLBuffer;
  private uScreen: WebGLUniformLocation | null;
  private uCell: WebGLUniformLocation | null;

  constructor(private canvas: HTMLCanvasElement, capacity: number) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error("webgl2 unavailable");
    this.gl = gl;
    const shader = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, "a_corner");
    gl.bindAttribLocation(prog, 1, "i_pos");
    gl.bindAttribLocation(prog, 2, "i_col");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    gl.useProgram(prog);
    this.uScreen = gl.getUniformLocation(prog, "u_screen");
    this.uCell = gl.getUniformLocation(prog, "u_cell");
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, Math.max(1, capacity) * STRIDE * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE * 4, 8);
    gl.vertexAttribDivisor(2, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Draw a frame's grains over a clear canvas. `screen` is the canvas's size in CSS px; the grains snap
   *  to whole device pixels, so a held cell is a crisp square. */
  draw(frame: Frame, screen: { w: number; h: number }, cell: number): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!frame.count) return;
    const dpr = this.canvas.width / screen.w;
    // Snap in place: positions to the device pixel, in the buffer the timeline already wrote.
    const d = frame.data;
    for (let i = 0, n = frame.count * STRIDE; i < n; i += STRIDE) {
      d[i] = Math.round(d[i]! * dpr) / dpr;
      d[i + 1] = Math.round(d[i + 1]! * dpr) / dpr;
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, d, 0, frame.count * STRIDE);
    gl.uniform2f(this.uScreen, screen.w, screen.h);
    gl.uniform1f(this.uCell, cell);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, frame.count);
  }

  destroy(): void { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
