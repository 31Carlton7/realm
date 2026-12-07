// WebGL stage for the Worlds hero (realm-3-0-design/site/common/gl.js): renderer, clock, eased
// pointer, resize, mode changes, Reduce Motion (one good still frame), and the GLSL pieces the scene uses.
import * as THREE from "three"

export const glsl = {
  noise: /* glsl */ `
    float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float a = 0.5, s = 0.0;
      for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
      return s;
    }`,
  // The same 4x4 ordered matrix as redesigns/wallpaper/effect.js, computed instead of looked up.
  bayer: /* glsl */ `
    float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
    float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }`,
  // The Ultra rainbow: a full hue wheel, used only on thin edges.
  spectrum: /* glsl */ `
    vec3 spectrum(float h) { return 0.5 + 0.5 * cos(6.28318 * (h + vec3(0.0, 0.33, 0.67))); }`,
  // Squircle distance: a rounded box whose corner is a superellipse (n = 4), like the app's corners.
  squircle: /* glsl */ `
    float sdSquircle(vec2 p, vec2 b, float r) {
      vec2 q = abs(p) - b + r; vec2 m = max(q, 0.0);
      float l = pow(pow(m.x, 4.0) + pow(m.y, 4.0), 0.25);
      return l + min(max(q.x, q.y), 0.0) - r;
    }`,
}

export const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export type Mode = "light" | "dark"

export type Stage = {
  renderer: THREE.WebGLRenderer
  width: number
  height: number
  dpr: number
  mode: Mode
  pointer: { x: number; y: number }
  target: { x: number; y: number }
  open: number
  redraw: () => void
  destroy: () => void
}

type Hooks = {
  init: (stage: Stage) => void
  frame: (stage: Stage, t: number, dt: number) => void
  resize: (stage: Stage) => void
  mode: (stage: Stage) => void
}

const modeOf = (): Mode => (document.documentElement.dataset.mode === "light" ? "light" : "dark")

/**
 * Reduce Motion, or `?anim=off` for captures, draws one still frame at t = 1.5 s with the scene open
 * and never runs the loop.
 */
export function createStage(canvas: HTMLCanvasElement, hooks: Hooks, onFail: () => void): Stage {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  const still = reduced || new URLSearchParams(location.search).get("anim") === "off"
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, alpha: false, powerPreference: "high-performance" })
  renderer.autoClear = true
  let visible = true,
    lost = false,
    previous: number | null = null,
    raf = 0,
    elapsed = 0,
    last = 0

  const stage: Stage = {
    renderer,
    width: 1,
    height: 1,
    dpr: 1,
    mode: modeOf(),
    pointer: { x: 0, y: 0 },
    target: { x: 0, y: 0 },
    open: still ? 1 : 0,
    redraw: render,
    destroy,
  }

  function resize() {
    const r = canvas.getBoundingClientRect()
    stage.width = Math.max(1, r.width)
    stage.height = Math.max(1, r.height)
    stage.dpr = Math.min(window.devicePixelRatio || 1, still ? 2 : 1.5)
    renderer.setPixelRatio(stage.dpr)
    renderer.setSize(stage.width, stage.height, false)
    hooks.resize(stage)
  }

  function render() {
    const t = still ? 1.5 : elapsed
    const dt = Math.min(0.05, Math.max(0, t - last))
    last = t
    const k = still ? 1 : 1 - Math.pow(0.001, dt) // about 0.1 per frame at 60 Hz
    stage.pointer.x += (stage.target.x - stage.pointer.x) * k
    stage.pointer.y += (stage.target.y - stage.pointer.y) * k
    if (!still) {
      // The scene opens once on load: 2.2 s on the long expo-out curve.
      const u = Math.min(1, Math.max(0, (t - 0.25) / 2.2))
      stage.open = u === 1 ? 1 : 1 - Math.pow(2, -10 * u)
    }
    hooks.frame(stage, t, dt)
  }

  function sync() {
    const shouldRun = visible && !document.hidden && !still && !lost
    if (shouldRun && !raf) raf = requestAnimationFrame(loop)
    if (!shouldRun && raf) {
      cancelAnimationFrame(raf)
      raf = 0
      previous = null
    }
  }

  function loop(now: number) {
    raf = 0
    if (previous !== null) elapsed += Math.min(0.05, (now - previous) / 1000)
    previous = now
    render()
    sync()
  }

  const onResize = () => {
    resize()
    if (still) render()
  }
  const onPointer = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    if (e.pointerType === "touch" || !visible || reduced) return
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    const moved = x >= 0 && x <= 1 && y >= 0 && y <= 1
    stage.target.x = moved ? x * 2 - 1 : 0
    stage.target.y = moved ? 1 - y * 2 : 0
  }
  const onLost = () => {
    lost = true
    onFail()
    sync()
  }
  // The header's toggle sets `data-mode` on the root; the scene follows it.
  const modes = new MutationObserver(() => {
    if (modeOf() === stage.mode) return
    stage.mode = modeOf()
    hooks.mode(stage)
    if (still) render()
  })
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting
    sync()
  })

  hooks.init(stage)
  resize()
  addEventListener("resize", onResize)
  addEventListener("pointermove", onPointer, { passive: true })
  modes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] })
  seen.observe(canvas)
  document.addEventListener("visibilitychange", sync)
  canvas.addEventListener("webglcontextlost", onLost)
  render()
  sync()

  function destroy() {
    cancelAnimationFrame(raf)
    raf = 0
    removeEventListener("resize", onResize)
    removeEventListener("pointermove", onPointer)
    modes.disconnect()
    seen.disconnect()
    document.removeEventListener("visibilitychange", sync)
    canvas.removeEventListener("webglcontextlost", onLost)
    renderer.dispose()
  }

  return stage
}

// Loads a texture as display-referred sRGB (the shaders here work in display space throughout).
const textures = new WeakMap<Stage, Map<string, THREE.Texture>>()
export function loadTexture(stage: Stage, url: string) {
  if (!textures.has(stage)) textures.set(stage, new Map())
  const known = textures.get(stage)!.get(url)
  if (known) return known
  const tex = new THREE.TextureLoader().load(url, () => stage.redraw())
  tex.colorSpace = THREE.NoColorSpace
  tex.anisotropy = stage.renderer.capabilities.getMaxAnisotropy()
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  textures.get(stage)!.set(url, tex)
  return tex
}
