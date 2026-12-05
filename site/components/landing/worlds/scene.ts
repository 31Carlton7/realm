// The Worlds hero (realm-3-0-design/site/hero-2-worlds/scene.js). Each space is a squircle tile, as in
// the app's rail, and each tile is a doorway into its own world with that project's work inside. The
// row turns like a carousel: the camera settles on one realm, then moves to the next.
import * as THREE from "three"

import { createStage, glsl, hex, loadTexture, type Stage } from "./gl"
import * as P from "./portal"

const TILE = { w: 2.45, h: 2.45, r: 0.78, thick: 0.085, depth: 0.3 }
const ARC = { radius: 6.0, step: 0.5, y: -1.06, dwell: 3.6, slide: 1.5 }
const THEME = {
  dark: { bg: "#0d0e11", ink: "#f2f3f4", glow: [0.2, 0.55, 1.0], lift: 0.26 },
  light: { bg: "#f6f6f6", ink: "#1a1c1f", glow: [0.42, 0.66, 1.0], lift: 0.22 },
} as const
type Rgb = [number, number, number]
type World = { name: string; color: string; hue: number; pane: string; size: [number, number]; tint: Rgb }
// One world per space: a turn of the sky's palette, and the pane you see through the doorway.
const WORLDS: World[] = [
  { name: "Acme API", color: "#3d8bfd", hue: 0.0, pane: "thread", size: [2.2, 1.69], tint: [0.2, 0.55, 1.0] },
  { name: "Marketing site", color: "#f2913d", hue: 2.6, pane: "page", size: [1.42, 1.89], tint: [1.0, 0.62, 0.36] },
  { name: "Mobile app", color: "#2fbf7f", hue: -0.8, pane: "phone", size: [0.95, 1.83], tint: [0.25, 0.85, 0.8] },
  { name: "Design system", color: "#a877f5", hue: 1.0, pane: "picker-ultra", size: [1.22, 1.81], tint: [0.7, 0.45, 1.0] },
  { name: "Docs", color: "#6b7cf7", hue: 0.45, pane: "library", size: [2.2, 1.69], tint: [0.42, 0.45, 1.0] },
]
const N = WORLDS.length
const expoOut = (u: number) => (u >= 1 ? 1 : 1 - Math.pow(2, -10 * u))

type Tile = {
  world: World
  group: THREE.Group
  mask: THREE.Mesh
  sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  pane: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  frame: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  label: HTMLSpanElement | null
}

/**
 * Draws the row onto `canvas`, with each world's name in `labels` under its tile. `assets` holds the
 * panes, `<pane>-<mode>.jpg`. `onFail` runs if the GPU drops the context.
 */
export function worlds(canvas: HTMLCanvasElement, { assets, labels, onFail }: { assets: string; labels: HTMLElement | null; onFail: () => void }) {
  let scene: THREE.Scene, camera: THREE.PerspectiveCamera, ground: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const tiles: Tile[] = []

  function init(stage: Stage) {
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100)

    // The ground: a low band of dithered light under the row.
    ground = new THREE.Mesh(
      P.fullscreenTriangle(),
      new THREE.ShaderMaterial({
        uniforms: {
          uDpr: { value: 1 },
          uCentre: { value: new THREE.Vector2() },
          uHalf: { value: new THREE.Vector2(100, 100) },
          uTime: { value: 0 },
          uOpen: { value: 1 },
          uLight: { value: 0 },
          uLift: { value: 0.24 },
          uBg: { value: new THREE.Color() },
          uInk: { value: new THREE.Color() },
          uGlow: { value: new THREE.Color() },
        },
        vertexShader: P.fullscreenVert,
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform float uDpr, uTime, uOpen, uLight, uLift;
          uniform vec2 uCentre, uHalf; uniform vec3 uBg, uInk, uGlow;
          ${glsl.noise} ${glsl.bayer}
          void main() {
            vec2 p = gl_FragCoord.xy / uDpr;
            vec2 rel = (p - uCentre) / uHalf;
            // Brightest behind the middle tile, stretched wide along the row, with slow haze through it.
            float band = exp(-rel.y * rel.y * 1.6) * exp(-rel.x * rel.x * 0.5);
            float haze = fbm(p / 300.0 + vec2(uTime * 0.02, 0.0));
            float L = band * (0.35 + 0.75 * haze) * uOpen;
            float on = step(bayer4(floor(p / 2.0)) + 0.03, min(L, 0.8));
            vec3 ink = mix(uInk, uGlow, band * 0.6);
            vec3 c = mix(uBg, ink, on * uLift * (0.4 + 0.6 * band));
            float bloom = exp(-dot(rel, rel) * 1.4) * uOpen * 0.2;
            c = uLight < 0.5 ? c + uGlow * bloom : mix(c, uGlow, bloom);
            gl_FragColor = vec4(c, 1.0);
          }`,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    )
    ground.frustumCulled = false
    ground.renderOrder = 0
    scene.add(ground)

    WORLDS.forEach((world, i) => {
      const ref = i + 1
      const group = new THREE.Group()
      const mask = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(P.squirclePoints(TILE.w, TILE.h, TILE.r))), P.maskMaterial(ref))
      mask.position.z = -TILE.depth
      const sky = new THREE.Mesh(P.fullscreenTriangle(), P.skyMaterial(ref, world.hue))
      sky.frustumCulled = false
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(world.size[0], world.size[1]), P.paneMaterial(null, world.size, 0.16, ref))
      const frame = P.frameMesh(TILE.w, TILE.h, TILE.r, TILE.thick, TILE.depth)
      group.add(mask, pane, frame)
      scene.add(group, sky)
      const label = labels?.appendChild(document.createElement("span")) ?? null
      if (label) {
        const swatch = document.createElement("i")
        swatch.style.background = world.color
        label.append(swatch, world.name)
      }
      tiles.push({ world, group, mask, sky, pane, frame, label })
    })
    mode(stage)
  }

  function mode(stage: Stage) {
    const m = stage.mode,
      th = THEME[m],
      light = m === "light" ? 1 : 0
    const g = ground.material.uniforms
    g.uBg!.value.setRGB(...hex(th.bg))
    g.uInk!.value.setRGB(...hex(th.ink))
    g.uGlow!.value.setRGB(...th.glow)
    g.uLift!.value = th.lift
    g.uLight!.value = light
    stage.renderer.setClearColor(new THREE.Color(...hex(th.bg)), 1)
    tiles.forEach((t) => {
      t.sky.material.uniforms.uLight!.value = light
      t.frame.material.uniforms.uLight!.value = light
      t.frame.material.uniforms.uGlow!.value.setRGB(...(light ? t.world.tint.map((v) => 0.45 + 0.55 * v) : t.world.tint))
      const u = t.pane.material.uniforms
      u.uLight!.value = light
      u.uFogColor!.value.setRGB(...(light ? [0.8, 0.88, 1.0] : [0.02, 0.05, 0.16]))
      u.uMap!.value = loadTexture(stage, `${assets}${t.world.pane}-${m}.jpg`)
    })
  }

  function resize(stage: Stage) {
    camera.aspect = stage.width / stage.height
    camera.position.z = Math.max(11, 10 / camera.aspect)
    camera.updateProjectionMatrix()
  }

  const v = { c: new THREE.Vector3(), y: new THREE.Vector3() }
  function frame(stage: Stage, t: number) {
    const o = stage.open
    const px = stage.pointer.x,
      py = stage.pointer.y

    // Which realm is in front: dwell, then slide to the next on the long expo-out curve.
    const beat = ARC.dwell + ARC.slide,
      k = Math.floor(t / beat),
      into = t - k * beat
    const at = k + (into > ARC.dwell ? expoOut((into - ARC.dwell) / ARC.slide) : 0) - px * 0.18

    camera.position.x = px * 0.5
    camera.position.y = py * 0.3 + Math.cos(t * 0.17) * 0.06
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()

    let front = tiles[0]!,
      frontNear = 9
    tiles.forEach((tile, i) => {
      // Position on the arc, wrapped so the row never ends.
      const s = ((((i - at) % N) + N + N / 2) % N) - N / 2
      const a = s * ARC.step,
        near = Math.abs(s)
      const oi = Math.min(1, Math.max(0, o * 1.4 - near * 0.12))
      const g = tile.group
      g.position.set(
        Math.sin(a) * ARC.radius,
        (stage.width <= 980 ? 0 : ARC.y) - (1 - oi) * 1.2 + Math.sin(t * 0.5 + i * 1.3) * 0.03,
        (Math.cos(a) - 1) * ARC.radius,
      )
      g.rotation.set(-0.04 - py * 0.03, -a * 0.82 + px * 0.04, 0)
      const edge = 1 - Math.min(1, Math.max(0, (near - (N / 2 - 0.6)) / 0.5)) // fade where the row wraps
      g.visible = tile.sky.visible = edge > 0.01
      g.scale.setScalar((1 - Math.min(near, 1) * 0.06) * (0.6 + 0.4 * edge))
      const order = 10 + Math.round((N - near) * 10) * 4 // far tiles first
      tile.mask.renderOrder = order
      tile.sky.renderOrder = order + 1
      tile.pane.renderOrder = order + 2
      tile.frame.renderOrder = order + 3

      const fu = tile.frame.material.uniforms
      fu.uTime!.value = t
      fu.uOpen!.value = oi
      fu.uRainbow!.value = Math.max(0, 0.45 - near * 1.6)

      // The pane hangs inside the doorway and drifts against it as the tile turns.
      tile.pane.position.set(-a * 0.35, 0.0, -0.95)
      tile.pane.rotation.y = a * 0.35
      tile.pane.material.uniforms.uAlpha!.value = oi
      tile.pane.material.uniforms.uFog!.value = Math.min(0.5, near * 0.16)

      g.updateMatrixWorld()
      v.c.set(0, 0, -TILE.depth).applyMatrix4(g.matrixWorld).project(camera)
      v.y.set(0, TILE.h / 2, -TILE.depth).applyMatrix4(g.matrixWorld).project(camera)
      const hy = Math.abs(v.y.y - v.c.y)
      const su = tile.sky.material.uniforms
      su.uTime!.value = t + i * 20
      su.uOpen!.value = oi
      su.uCentre!.value.set(v.c.x, v.c.y)
      su.uScale!.value.set(hy / camera.aspect, hy)
      su.uCam!.value.set(camera.position.x * 0.2 + a * 0.5, camera.position.y * 0.2)

      if (tile.label) {
        v.y.set(0, -TILE.h / 2 - TILE.thick - 0.2, 0).applyMatrix4(g.matrixWorld).project(camera)
        const lx = (v.y.x * 0.5 + 0.5) * stage.width,
          ly = (1 - (v.y.y * 0.5 + 0.5)) * stage.height
        tile.label.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px) translateX(-50%)`
        tile.label.style.opacity = (oi * edge * Math.max(0, 1 - near * 0.55)).toFixed(3)
        tile.label.classList.toggle("on", near < 0.5)
      }
      if (near < frontNear) {
        frontNear = near
        front = tile
      }
    })

    front.group.updateMatrixWorld()
    v.c.set(0, 0, 0).applyMatrix4(front.group.matrixWorld).project(camera)
    const g = ground.material.uniforms
    g.uDpr!.value = stage.dpr
    g.uTime!.value = t
    g.uOpen!.value = o
    g.uCentre!.value.set(stage.width * 0.5, (v.c.y * 0.5 + 0.5) * stage.height)
    g.uHalf!.value.set(stage.width * 0.5, stage.height * 0.26)
    stage.renderer.render(scene, camera)
  }

  return createStage(canvas, { init, frame, resize, mode }, onFail)
}
