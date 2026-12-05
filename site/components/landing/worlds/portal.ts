// Portal kit for the Worlds hero (realm-3-0-design/site/common/portal.js).
// A portal is a squircle frame with real thickness. Its opening is written to the stencil buffer,
// and the world behind it (a shader sky plus product panes at real depth) only draws there, so
// moving the camera gives true parallax between the frame, the panes and the sky.
import * as THREE from "three"

import { glsl } from "./gl"

// Outline of a rounded rectangle whose corners are superellipses (exponent n), as THREE.Vector2s.
export function squirclePoints(w: number, h: number, r: number, n = 4, seg = 20) {
  const pts: THREE.Vector2[] = []
  const corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]
  for (const [sx, sy, quad] of corners as [number, number, number][]) {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 0.5
      let cx = Math.pow(Math.cos(a), 2 / n) * r, cy = Math.pow(Math.sin(a), 2 / n) * r
      if (quad % 2 === 1) [cx, cy] = [cy, cx]
      pts.push(new THREE.Vector2(sx * (w / 2 - r + cx), sy * (h / 2 - r + cy)))
    }
  }
  return pts
}

/* The sky inside a portal. `q` is the position across the opening (about -1..1), already
   shifted by the camera for parallax. uHue turns the palette for the Worlds hero. */
const worldGLSL = /* glsl */ `
  ${glsl.noise}
  uniform float uTime, uLight, uHue, uOpen;
  vec3 turn(vec3 c, float a) {
    // Rotate a colour around the grey axis.
    const vec3 k = vec3(0.57735); float ca = cos(a), sa = sin(a);
    vec3 t = c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
    // A turned world keeps some of its grey, so five worlds read as one family.
    return mix(t, vec3(dot(t, vec3(0.3333))), min(abs(a) * 0.14, 0.3));
  }
  float stars(vec2 p, float density) {
    vec2 i = floor(p), f = fract(p);
    float h = hash21(i);
    vec2 o = 0.15 + 0.7 * vec2(hash21(i + 3.1), hash21(i + 7.7));
    float core = max(0.0, 1.0 - distance(f, o) / 0.09);
    float tw = 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
    return h > 1.0 - density ? core * core * tw : 0.0;
  }
  vec3 world(vec2 q) {
    vec2 w = q * 1.25;
    vec2 warp = vec2(fbm(w + vec2(0.0, uTime * 0.03)), fbm(w + vec2(5.2, -uTime * 0.022)));
    float n = fbm(w * 1.2 + 2.3 * warp);
    float n2 = fbm(w * 2.6 - 1.6 * warp + 3.0);
    vec2 core = vec2(0.28, -0.22);
    float r = length(q - core);
    vec3 c;
    if (uLight < 0.5) {
      // Dark: deep space. Navy to the accent blue, a violet fringe, a white-hot core.
      c = mix(vec3(0.008, 0.014, 0.05), vec3(0.04, 0.15, 0.56), smoothstep(0.2, 0.62, n));
      c = mix(c, vec3(0.2, 0.56, 1.0), smoothstep(0.44, 0.84, n) * 0.85);
      c += vec3(0.42, 0.18, 0.95) * smoothstep(0.45, 0.85, n2) * 0.32 * (1.0 - n);
      c += vec3(0.78, 0.9, 1.0) * exp(-r * r * 5.5) * 0.95 + vec3(0.16, 0.45, 1.0) * exp(-r * 2.4) * 0.4;
      float starlight = clamp(stars(q * 26.0, 0.16) + stars(q * 47.0 + 11.0, 0.12) * 0.7, 0.0, 1.0);
      c += vec3(0.85, 0.92, 1.0) * starlight * (1.0 - 0.7 * smoothstep(0.5, 0.9, n));
      c = turn(c, uHue);
      c *= 0.25 + 0.75 * uOpen;
    } else {
      // Light: a bright upper-air world. Azure overhead, luminous cloud banks, a white sun.
      c = mix(vec3(0.66, 0.82, 1.0), vec3(0.13, 0.4, 0.96), smoothstep(-0.9, 1.0, q.y + (n - 0.5) * 0.6));
      c = mix(c, vec3(1.0), smoothstep(0.42, 0.8, n) * 0.92);
      c = mix(c, vec3(0.74, 0.7, 1.0), smoothstep(0.5, 0.9, n2) * 0.3 * (1.0 - n));
      c = mix(c, vec3(1.0, 0.99, 0.96), exp(-r * r * 4.0) * 0.9);
      c = turn(c, uHue);
      c = mix(vec3(0.93, 0.95, 0.98), c, 0.3 + 0.7 * uOpen);
    }
    return c;
  }`;

export const fullscreenVert = /* glsl */ `
  varying vec2 vNdc;
  void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The sky, drawn as a fullscreen triangle where stencil == ref.
export function skyMaterial(ref: number, hue = 0) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uLight: { value: 0 }, uHue: { value: hue }, uOpen: { value: 1 },
      uCentre: { value: new THREE.Vector2() }, uScale: { value: new THREE.Vector2(1, 1) }, uCam: { value: new THREE.Vector2() },
    },
    vertexShader: fullscreenVert,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vNdc;
      uniform vec2 uCentre, uScale, uCam;
      ${worldGLSL}
      void main() {
        vec2 q = (vNdc - uCentre) / uScale + uCam;
        gl_FragColor = vec4(world(q), 1.0);
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.EqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
  })
}

// Writes the opening into the stencil buffer and draws nothing.
export function maskMaterial(ref: number) {
  return new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: false, depthTest: false, transparent: true,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  })
}

/* A product pane: a textured squircle card with a lit top edge, fogged toward the sky with depth.
   clipRef: draw only inside that portal's opening; null: unclipped (a pane that has come through). */
export function paneMaterial(tex: THREE.Texture | null, size: [number, number], radius: number, clipRef: number | null) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex }, uSize: { value: new THREE.Vector2(size[0], size[1]) }, uRadius: { value: radius },
      uFog: { value: 0 }, uFogColor: { value: new THREE.Color(0, 0, 0) }, uAlpha: { value: 1 }, uLight: { value: 0 },
    },
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uMap; uniform vec2 uSize; uniform float uRadius, uFog, uAlpha, uLight; uniform vec3 uFogColor;
      ${glsl.squircle}
      void main() {
        vec2 p = (vUv - 0.5) * uSize;
        float d = sdSquircle(p, uSize * 0.5, uRadius);
        float aa = fwidth(d) * 1.2;
        float a = 1.0 - smoothstep(-aa, aa, d);
        if (a < 0.003) discard;
        vec3 c = texture2D(uMap, vUv).rgb;
        // A hairline rim, brighter along the top: light from above, as the app's raised surfaces have.
        float rim = smoothstep(-aa * 2.5, 0.0, d);
        float top = smoothstep(0.0, 0.6, vUv.y);
        c = mix(c, mix(vec3(1.0), vec3(0.0), uLight * 0.85), rim * mix(0.10, 0.34, top) * (1.0 - uLight * 0.6));
        c = mix(c, uFogColor, uFog);
        gl_FragColor = vec4(c, a * uAlpha);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  })
  m.extensions.derivatives = true
  if (clipRef !== null && clipRef !== undefined) {
    m.stencilWrite = true; m.stencilRef = clipRef; m.stencilFunc = THREE.EqualStencilFunc
    m.stencilFail = m.stencilZFail = m.stencilZPass = THREE.KeepStencilOp
  }
  return m
}

/* The frame: an extruded squircle ring. Dark: black glass with a blue Fresnel edge. Light: white
   ceramic. Both: the inner lip is lit by the world inside, and one thin spectral line runs round
   the opening (the Ultra rainbow, the only full-colour moment outside the world). */
export function frameMesh(w: number, h: number, r: number, thick: number, depth: number) {
  const shape = new THREE.Shape(squirclePoints(w + thick * 2, h + thick * 2, r + thick))
  shape.holes.push(new THREE.Path(squirclePoints(w, h, r).reverse()))
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: thick * 0.22, bevelThickness: thick * 0.22, bevelSegments: 5, curveSegments: 4 })
  geo.translate(0, 0, -depth)
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uLight: { value: 0 }, uOpen: { value: 1 }, uGlow: { value: new THREE.Color(0.2, 0.55, 1.0) },
      uHalf: { value: new THREE.Vector2(w / 2, h / 2) }, uR: { value: r }, uThick: { value: thick }, uRainbow: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vObj, vObjN;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vObj = position; vObjN = normal;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vN, vV, vObj, vObjN;
      uniform float uTime, uLight, uOpen, uR, uThick, uRainbow; uniform vec3 uGlow; uniform vec2 uHalf;
      ${glsl.squircle}
      ${glsl.spectrum}
      void main() {
        vec3 N = normalize(vN), V = normalize(vV);
        float fres = pow(1.0 - abs(dot(N, V)), 2.6);
        float d = sdSquircle(vObj.xy, uHalf, uR);              // 0 at the opening, uThick at the outer edge
        float edge = clamp(d / uThick, 0.0, 1.0);
        float lip = clamp(dot(normalize(vObjN.xy + 1e-5), -normalize(vObj.xy)), 0.0, 1.0) * (1.0 - abs(vObjN.z));
        float front = smoothstep(0.6, 0.95, vObjN.z);
        float ang = atan(vObj.y, vObj.x) / 6.28318;
        vec3 rainbow = spectrum(ang * 2.0 - uTime * 0.06);
        float line = exp(-edge * 16.0) * front + lip * 0.07;
        float key = clamp(dot(N, normalize(vec3(-0.4, 0.7, 0.6))), 0.0, 1.0);
        vec3 c;
        if (uLight < 0.5) {
          c = vec3(0.03, 0.034, 0.045) + vec3(0.07, 0.08, 0.1) * key;
          c += mix(uGlow, vec3(0.8, 0.9, 1.0), 0.35) * lip * 0.9 * uOpen;
          c += vec3(0.45, 0.68, 1.0) * fres * 0.75;
          c += rainbow * line * 0.8 * uOpen * uRainbow;
          c += vec3(1.0) * pow(key, 24.0) * 0.25;
        } else {
          c = mix(vec3(0.86, 0.88, 0.92), vec3(1.0), 0.35 + 0.65 * key);
          c = mix(c, uGlow, lip * 0.75 * uOpen);
          c = mix(c, rainbow, line * 0.55 * uOpen * uRainbow);
          c -= vec3(0.10, 0.09, 0.06) * fres * 0.6;
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
    transparent: true,
  })
  return new THREE.Mesh(geo, mat)
}

export function fullscreenTriangle() {
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  return g
}
