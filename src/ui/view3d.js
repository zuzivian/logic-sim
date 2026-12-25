// Voxel view: the same board drawn as a small block world in WebGL2.
//
// Every part becomes one or more boxes, all drawn with ONE instanced draw call:
// traces are low glowing slabs whose lit part travels outward from the driver,
// gates are blocks with their name on the top face and a nub on the front that
// lights with the output, toggles are levers, lamps are blocks that glow.
// The camera is orthographic: it orbits around a target on the ground, snaps
// to isometric angles, and picks cells by casting a ray onto the ground plane.
// Labels, hover and selection outlines go on the 2D canvas laid over the top.
// The simulation engine is untouched; this only reads it, like the 2D view.
import { DIRS, TYPES, isInput, nodeCell } from '../core/engine.js';
import { parseKey } from '../core/grid.js';
import { BRANCHES, CELL, GATE_STYLE, PALETTE, drawPanel, lampHalo, isCaption, offDie } from './view.js';
import { MOTES, drawGoalTag, drawGuide, drawStroke } from './fx.js';

const ISO_PITCH = Math.atan(1 / Math.SQRT2); // 35.26°, true isometric
// The standard angles. A tall screen looks steeply down the length of the die,
// inputs at the top and outputs at the bottom: the whole die still fits, and
// its cells are big enough for a finger.
const ISO = { yaw: Math.PI / 4, pitch: ISO_PITCH }; // A on the left, Q on the right, as the level is drawn
const TALL = { yaw: Math.PI / 2, pitch: 1.05 };
const QUALITY_LEVELS = [1, 0.75, 0.5, 0.375];
const MAX_STEP_MS = 45;
const SPARK_SPEED = 2.2;
const SPARK_GAP = 0.9;
const BUSY_WIRES = 250;
const FLOATS = 16; // per instance: pos3 size3 color3 emit icon tint3 pad2

const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Our own block palette (night workshop): slate bodies, amber current, mint power.
const C = {
  ground: hex('#141722'),
  line: hex('#262b3e'),
  traceOff: hex('#566080'),
  traceOn: hex('#ffb547'),
  spark: hex('#fff3d6'),
  busOff: hex('#2f4a52'),
  busOn: hex('#5fe0cf'),
  body: hex('#4a5374'),
  plate: hex('#353c58'),
  spring: hex('#6ff0c0'),
  knobOff: hex('#7a84a6'),
  lampOff: hex('#5a6078'),
  lampOn: hex('#ffd56b'),
  nubOff: hex('#5c6586'),
  segOn: hex('#ff9d5c'),
  white: [1, 1, 1],
};
const ACCENT = Object.fromEntries(Object.entries(GATE_STYLE).map(([k, s]) => [k, hex(s.accent)]));

// Icon atlas: 8×8 tiles of 64px. Gate names, then hex digits 0–F.
const ICONS = ['NOT', 'AND', 'OR', 'XOR', 'DLY', 'SR', 'J', 'S', 'DFF', 'CLK', 'NAND', 'REG', 'RAM', 'ROM', 'ALU', 'MUX'];
const ICON_OF = { not: 0, and: 1, or: 2, xor: 3, delay: 4, latch: 5, join: 6, split: 7, dff: 8, clock: 9, nand: 10, reg: 11, ram: 12, rom: 13, alu: 14, mux: 15 };
ICON_OF.nib = 32; // past the hex digits
ICON_OF.chip = 33;
ICON_OF.pin = 34;
ICON_OF.screen = 35;
// [half width, height] of each block, for picking; other parts are gate-sized.
// A little inside the real edges, so the middle of the cell behind a block can
// still be reached.
const SOLID = { lamp: [0.27, 0.68], source: [0.24, 0.61], switch: [0.42, 0.26], display: [0.38, 0.44], const: [0.3, 0.4] };
const TALLEST = 0.7;
const DIGIT0 = 16;
const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 iPos;
layout(location=4) in vec3 iSize;
layout(location=5) in vec3 iColor;
layout(location=6) in vec2 iEmitIcon;
layout(location=7) in vec3 iTint;
uniform mat4 uVP;
out vec3 vNormal; out vec2 vUv; out vec3 vColor; out float vEmit; out float vIcon; out vec3 vTint; out vec2 vFace;
void main() {
  vec3 p = iPos + aPos * iSize;
  gl_Position = uVP * vec4(p, 1.0);
  vNormal = aNormal; vUv = aUv; vColor = iColor; vEmit = iEmitIcon.x; vIcon = iEmitIcon.y; vTint = iTint;
  // face size in cells, so the bevel stays even on long thin boxes
  vFace = abs(aNormal.y) > 0.5 ? iSize.xz : abs(aNormal.x) > 0.5 ? iSize.zy : iSize.xy;
}`;
const FS = `#version 300 es
precision mediump float;
in vec3 vNormal; in vec2 vUv; in vec3 vColor; in float vEmit; in float vIcon; in vec3 vTint; in vec2 vFace;
uniform sampler2D uAtlas; uniform vec3 uLight; uniform float uAlpha; uniform float uTurn;
out vec4 o;
void main() {
  float diff = 0.62 + 0.48 * max(dot(normalize(vNormal), uLight), 0.0);
  vec3 c = vColor;
  if (vIcon >= 0.0 && vNormal.y > 0.5) {
    vec2 tile = vec2(mod(vIcon, 8.0), floor(vIcon / 8.0));
    // turn the icon with the camera (in quarter turns) so it always reads
    vec2 q = vUv - 0.5;
    float k = uTurn * 1.5707963;
    vec2 r = vec2(cos(k) * q.x - sin(k) * q.y, sin(k) * q.x + cos(k) * q.y) + 0.5;
    float a = texture(uAtlas, (tile + clamp(r, 0.02, 0.98)) / 8.0).a;
    c = mix(c, vTint, a);
  }
  vec2 e = min(vUv, 1.0 - vUv) * vFace;
  float bevel = mix(0.72, 1.0, smoothstep(0.0, 0.045, min(e.x, e.y)));
  vec3 lit = c * diff * bevel;
  o = vec4(mix(lit, c * 1.25, vEmit), uAlpha);
}`;
const GROUND_VS = `#version 300 es
layout(location=0) in vec2 aXZ;
uniform mat4 uVP;
out vec2 vXZ;
void main() { vXZ = aXZ; gl_Position = uVP * vec4(aXZ.x, 0.0, aXZ.y, 1.0); }`;
const GROUND_FS = `#version 300 es
precision mediump float;
in vec2 vXZ; uniform vec3 uGround; uniform vec3 uLine; uniform float uPx;
out vec4 o;
void main() {
  vec2 g = abs(fract(vXZ) - 0.5);
  float d = 0.5 - max(g.x, g.y);
  float line = 1.0 - smoothstep(0.0, uPx * 1.2, d);
  o = vec4(mix(uGround, uLine, line), 1.0);
}`;

function cube() {
  // 6 faces × 2 triangles; each vertex: pos3 normal3 uv2
  const f = [
    [[0, 1, 0], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],
    [[0, -1, 0], [-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]],
    [[1, 0, 0], [1, -1, 1], [1, 1, 1], [1, 1, -1], [1, -1, -1]],
    [[-1, 0, 0], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1]],
    [[0, 0, 1], [-1, -1, 1], [-1, 1, 1], [1, 1, 1], [1, -1, 1]],
    [[0, 0, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, -1]],
  ];
  const out = [];
  for (const [n, ...q] of f) {
    for (const i of [0, 2, 1, 0, 3, 2]) {
      const [x, y, z] = q[i];
      // uv follows the face's own axes: top (x, z), sides (z, y) or (x, y)
      const uv = n[1] ? [x, z] : n[0] ? [z, y] : [x, y];
      out.push(x / 2, y / 2, z / 2, ...n, (uv[0] + 1) / 2, (uv[1] + 1) / 2);
    }
  }
  return new Float32Array(out);
}

export function webgl2Available() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export class View3D {
  constructor(glCanvas, overlay, engine) {
    this.canvas = overlay; // the 2D canvas on top: input and labels
    this.glCanvas = glCanvas;
    this.ctx = overlay.getContext('2d');
    const gl = glCanvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'default' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.engine = engine;
    this.hover = null;
    this.tool = 'hand';
    this.ghost = {};
    this.selected = null;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.zoom = 1;
    this.tx = 0; // camera target on the ground, in cells
    this.tz = 0;
    this.home = ISO; // the standard angle for this screen shape
    this.yaw = this.home.yaw;
    this.pitch = this.home.pitch;
    this.anim = null; // camera easing toward a snapped angle
    this._ox = 0;
    this._oy = 0;
    this.data = new Float32Array(FLOATS * 1024);
    this.n = 0;
    this.setup();
    this.resize();
  }

  get cs() {
    return CELL * this.zoom;
  }

  // The 2D view pans by writing ox/oy; here the same writes slide the camera.
  get ox() {
    return this._ox;
  }
  set ox(v) {
    this.panBy(v - this._ox, 0);
    this._ox = v;
  }
  get oy() {
    return this._oy;
  }
  set oy(v) {
    this.panBy(0, v - this._oy);
    this._oy = v;
  }

  setup() {
    const gl = this.gl;
    const prog = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    };
    this.prog = prog(VS, FS);
    this.groundProg = prog(GROUND_VS, GROUND_FS);
    this.u = {};
    for (const name of ['uVP', 'uAtlas', 'uLight', 'uAlpha', 'uTurn']) this.u[name] = gl.getUniformLocation(this.prog, name);
    this.gu = {};
    for (const name of ['uVP', 'uGround', 'uLine', 'uPx']) this.gu[name] = gl.getUniformLocation(this.groundProg, name);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const geo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, geo);
    gl.bufferData(gl.ARRAY_BUFFER, cube(), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    this.inst = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    const attr = (loc, size, offset) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, offset * 4);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr(3, 3, 0);
    attr(4, 3, 3);
    attr(5, 3, 6);
    attr(6, 2, 9);
    attr(7, 3, 11);
    gl.bindVertexArray(null);

    this.groundVao = gl.createVertexArray();
    gl.bindVertexArray(this.groundVao);
    this.groundBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.groundBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);

    this.atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.drawAtlas());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  drawAtlas() {
    const T = 64;
    const cv = document.createElement('canvas');
    cv.width = cv.height = T * 8;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.strokeStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    ICONS.forEach((text, i) => {
      const x = (i % 8) * T, y = Math.floor(i / 8) * T;
      g.font = `800 ${text.length > 3 ? 18 : text.length > 2 ? 24 : 32}px ui-sans-serif, system-ui, sans-serif`;
      g.fillText(text, x + T / 2, y + T / 2 + 1);
    });
    // 7-segment hex digits
    const seg = (x, y, i) => {
      const w = 26, h = 40, t = 6, ox = x + (T - w) / 2, oy = y + (T - h) / 2;
      const r = [
        [ox + t, oy, w - 2 * t, t], [ox + w - t, oy + t, t, h / 2 - t], [ox + w - t, oy + h / 2, t, h / 2 - t],
        [ox + t, oy + h - t, w - 2 * t, t], [ox, oy + h / 2, t, h / 2 - t], [ox, oy + t, t, h / 2 - t], [ox + t, oy + h / 2 - t / 2, w - 2 * t, t],
      ];
      for (let s = 0; s < 7; s++) if (SEGMENTS[i] & (1 << s)) g.fillRect(...r[s]);
    };
    for (let i = 0; i < 16; i++) seg(((DIGIT0 + i) % 8) * T, Math.floor((DIGIT0 + i) / 8) * T, i);
    g.font = '800 24px ui-sans-serif, system-ui, sans-serif';
    g.fillText('NIB', 0 * T + T / 2, 4 * T + T / 2 + 1);
    g.fillText('IC', 1 * T + T / 2, 4 * T + T / 2 + 1);
    g.fillText('PIN', 2 * T + T / 2, 4 * T + T / 2 + 1);
    g.fillText('SCR', 3 * T + T / 2, 4 * T + T / 2 + 1);
    return cv;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2) * (this.quality ?? 1);
    this.w = r.width;
    this.h = r.height;
    const home = this.h > this.w * 1.2 ? TALL : ISO;
    if (this.w > 1 && home !== this.home) {
      this.home = home; // turned the phone: start again from its standard angle
      this.fly = null;
      this.resetAngle();
      if (this.lastFit) this.fit(this.lastFit.bounds, this.lastFit.pad, this.lastFit.top, this.lastFit.bottom, this.lastFit.left);
    }
    for (const cv of [this.canvas, this.glCanvas]) {
      cv.width = Math.max(1, Math.round(r.width * this.dpr));
      cv.height = Math.max(1, Math.round(r.height * this.dpr));
    }
  }

  // Same adaptive resolution as the 2D view.
  pace(now) {
    const dt = this.lastFrame ? Math.min(200, now - this.lastFrame) : 16;
    this.lastFrame = now;
    this.frameEma = (this.frameEma ?? 16) * 0.9 + dt * 0.1;
    this.paceFrames = (this.paceFrames || 0) + 1;
    if (this.paceFrames < 20) return;
    let i = QUALITY_LEVELS.indexOf(this.quality ?? 1);
    if (this.frameEma > 30 && i < QUALITY_LEVELS.length - 1) i++;
    else if (this.frameEma < 18 && i > 0 && now - (this.qualityAt || 0) > 4000) i--;
    else return;
    this.quality = QUALITY_LEVELS[i];
    this.qualityAt = now;
    this.paceFrames = 0;
    this.resize();
  }

  // Camera basis: `back` points from the target to the eye.
  basis() {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch), cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const back = [cp * sy, sp, cp * cy];
    const right = [cy, 0, -sy];
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
    const D = 60;
    const eye = [this.tx + back[0] * D, back[1] * D, this.tz + back[2] * D];
    return { back, right, up, eye };
  }

  viewProj() {
    const { back, right, up, eye } = this.basis();
    const s = this.cs;
    const kx = (2 * s) / this.w, ky = (2 * s) / this.h;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const hz = 100, c = 60; // depth range around the eye distance
    // column-major
    return new Float32Array([
      kx * right[0], ky * up[0], -back[0] / hz, 0,
      kx * right[1], ky * up[1], -back[1] / hz, 0,
      kx * right[2], ky * up[2], -back[2] / hz, 0,
      -kx * dot(right, eye), -ky * dot(up, eye), (dot(back, eye) - c) / hz, 1,
    ]);
  }

  // Screen point -> ground point [x, z] in cell units (x = grid x, z = grid y).
  ground(sx, sy) {
    const { back, right, up, eye } = this.basis();
    const nx = ((sx / this.w) * 2 - 1) * (this.w / (2 * this.cs));
    const ny = (1 - (sy / this.h) * 2) * (this.h / (2 * this.cs));
    const o = [0, 1, 2].map((i) => eye[i] + right[i] * nx + up[i] * ny);
    const t = o[1] / back[1];
    return [o[0] - back[0] * t, o[2] - back[2] * t];
  }

  project(x, y, z) {
    const { right, up, eye } = this.basis();
    const r = [x - eye[0], y - eye[1], z - eye[2]];
    const s = this.cs;
    return [this.w / 2 + (r[0] * right[0] + r[1] * right[1] + r[2] * right[2]) * s, this.h / 2 - (r[0] * up[0] + r[1] * up[1] + r[2] * up[2]) * s];
  }

  cellAt(sx, sy) {
    const [x, z] = this.ground(sx, sy);
    return [Math.floor(x), Math.floor(z)];
  }

  refused() {
    return offDie(this);
  }

  // The part whose block is under a screen point, or null. Blocks stand up, so
  // the ground "under" the top of a lamp is really the cell behind it.
  pick(sx, sy) {
    const [gx, gz] = this.ground(sx, sy);
    const { back } = this.basis();
    const kx = back[0] / back[1], kz = back[2] / back[1]; // how the sight line moves per unit of height
    const span = (a, k) => [Math.floor(Math.min(a, a + k * TALLEST)), Math.floor(Math.max(a, a + k * TALLEST))];
    const [x0, x1] = span(gx, kx), [z0, z1] = span(gz, kz);
    let best = null, top = -1;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const c = this.engine.grid.get(x, z);
      if (!c || TYPES[c.type].wire || TYPES[c.type].inert) continue;
      const [hw, h] = SOLID[c.type] || [0.36, 0.58];
      let lo = 0, hi = h; // heights at which the sight line is inside the block
      for (const [a, k, mid] of [[gx, kx, x + 0.5], [gz, kz, z + 0.5]]) {
        if (Math.abs(k) < 1e-6) {
          if (Math.abs(a - mid) > hw) hi = -1;
          continue;
        }
        const p = (mid - hw - a) / k, q = (mid + hw - a) / k;
        lo = Math.max(lo, Math.min(p, q));
        hi = Math.min(hi, Math.max(p, q));
      }
      if (hi >= lo && hi > top) {
        top = hi;
        best = [x, z];
      }
    }
    return best;
  }

  cellCenter(x, y) {
    return this.project(x + 0.5, 0, y + 0.5);
  }

  panBy(dx, dy) {
    const cx = this.w / 2, cy = this.h / 2;
    const a = this.ground(cx, cy), b = this.ground(cx + dx, cy + dy);
    this.tx += a[0] - b[0];
    this.tz += a[1] - b[1];
  }

  zoomAt(sx, sy, factor) {
    const a = this.ground(sx, sy);
    this.zoom = Math.min(4, Math.max(0.15, this.zoom * factor));
    const b = this.ground(sx, sy);
    this.tx += a[0] - b[0];
    this.tz += a[1] - b[1];
  }

  // Free orbit (radians); `snapIso` eases to the nearest quarter turn of the
  // standard angle.
  orbit(dyaw, dpitch) {
    this.anim = null;
    this.yaw += dyaw;
    this.pitch = Math.min(1.45, Math.max(0.35, this.pitch + dpitch));
  }

  // `contain`: afterwards, bring the board back on screen (see contain()).
  // Pinch-twists skip it: the fingers are already placing the view.
  snapIso(turn = 0, contain = true) {
    const q = Math.PI / 2;
    const yaw = Math.round((this.yaw - this.home.yaw) / q + turn) * q + this.home.yaw;
    this.anim = { from: [this.yaw, this.pitch], to: [yaw, this.home.pitch], t0: performance.now(), ms: 320, contain };
  }

  // Back to the standard angle at once (new contract, F to fit).
  resetAngle() {
    this.anim = null;
    this.yaw = this.home.yaw;
    this.pitch = this.home.pitch;
  }

  topDown() {
    const top = this.pitch > 1.3;
    this.anim = { from: [this.yaw, this.pitch], to: [top ? this.yaw : Math.round(this.yaw / (Math.PI / 2)) * (Math.PI / 2), top ? this.home.pitch : 1.45], t0: performance.now(), ms: 320 };
  }

  // The zoom at which `bounds` (plus `pad` cells) fits a w×h area at the
  // current camera angle.
  fitZoom(bounds, pad, h, w = this.w) {
    const { right, up } = this.basis();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const x of [bounds.minX - pad, bounds.maxX + 1 + pad]) {
      for (const z of [bounds.minY - pad, bounds.maxY + 1 + pad]) {
        for (const y of [0, 1]) {
          const u = x * right[0] + y * right[1] + z * right[2], v = x * up[0] + y * up[1] + z * up[2];
          x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
        }
      }
    }
    return Math.min(2.2, Math.max(0.15, Math.min(w / (x1 - x0), h / (y1 - y0)) / CELL));
  }

  fit(bounds, pad = 2, top = 0, bottom = 0, left = 0) {
    this.lastFit = { bounds, pad, top, bottom, left };
    const h = Math.max(120, this.h - top - bottom);
    const w = Math.max(120, this.w - left);
    const cx = bounds ? (bounds.minX + bounds.maxX + 1) / 2 : 0;
    const cz = bounds ? (bounds.minY + bounds.maxY + 1) / 2 : 0;
    this.tx = cx;
    this.tz = cz;
    this.zoom = bounds ? this.fitZoom(bounds, pad, h, w) : 1;
    this.lastFit.zoom = this.zoom;
    // Centre the board in the space the overlay cards leave free.
    const [sx, sy] = this.project(cx, 0, cz);
    this.panBy(left + w / 2 - sx, top + h / 2 - sy);
  }

  // After the camera turns: if the last fitted board no longer fits, zoom out
  // just enough and bring it back to the middle. A closer zoom you chose is
  // kept when the board still fits.
  contain() {
    const f = this.lastFit;
    if (!f || !f.bounds || this.w < 2) return;
    const h = Math.max(120, this.h - f.top - (f.bottom || 0));
    const w = Math.max(120, this.w - (f.left || 0));
    const b = f.bounds;
    const corners = [];
    for (const x of [b.minX, b.maxX + 1]) for (const z of [b.minY, b.maxY + 1]) corners.push(this.project(x, 0, z));
    const inside = corners.every(([sx, sy]) => sx >= (f.left || 0) && sx <= this.w && sy >= f.top && sy <= this.h - (f.bottom || 0));
    if (inside) return;
    const cx = (b.minX + b.maxX + 1) / 2, cz = (b.minY + b.maxY + 1) / 2;
    if (this.zoom > f.zoom * 1.05) {
      // you zoomed in on purpose: keep it, unless the board has left the screen entirely
      const [sx, sy] = this.project(cx, 0, cz);
      if (sx >= 0 && sx <= this.w && sy >= 0 && sy <= this.h) return;
    } else {
      this.zoom = Math.min(this.zoom, this.fitZoom(b, f.pad, h, w));
    }
    const [sx, sy] = this.project(cx, 0, cz);
    this.panBy((f.left || 0) + w / 2 - sx, f.top + h / 2 - sy);
  }

  camState() {
    return { tx: this.tx, tz: this.tz, zoom: this.zoom, yaw: this.yaw, pitch: this.pitch };
  }

  setCam(c) {
    Object.assign(this, c);
  }

  // Level intro: start close on the goal lamps at a low swung angle, hold a
  // beat, then glide out to the fitted view (which must already be set).
  flyover(goals, now = performance.now()) {
    this.fly = null;
    if (this.reducedMotion || !goals.length) return;
    const end = this.camState();
    const gx = goals.reduce((t, g) => t + g[0] + 0.5, 0) / goals.length;
    const gz = goals.reduce((t, g) => t + g[1] + 0.5, 0) / goals.length;
    const start = { tx: gx, tz: gz, zoom: Math.min(3, Math.max(end.zoom * 2.2, 1.6)), yaw: end.yaw - Math.PI / 3, pitch: Math.min(1.1, end.pitch + 0.3) };
    this.setCam(start);
    this.fly = { from: start, to: end, t0: now + 700, ms: 1800 };
  }

  skipFly() {
    if (!this.fly) return false;
    this.setCam(this.fly.to);
    this.fly = null;
    return true;
  }

  waveT(changeAt, dist, netIdx, now, windowMs) {
    if (changeAt === -Infinity) return Infinity;
    const net = this.engine.nets[netIdx];
    const step = Math.min(MAX_STEP_MS, windowMs / ((net ? net.maxDist : 0) + 1));
    return (now - changeAt) / step - dist;
  }

  lampGlow(st, now, windowMs) {
    let glow = st && st.lit ? 1 : 0;
    if (st && st.changeAt !== -Infinity) {
      const arrive = st.via >= 0 ? st.arrive[st.via] : 0;
      const f = clamp01(this.waveT(st.changeAt, arrive, st.viaNet, now, windowMs));
      glow = st.lit ? f : 1 - f;
    }
    return glow;
  }

  box(x, y, z, sx, sy, sz, color, emit = 0, icon = -1, tint = C.white) {
    if ((this.n + 1) * FLOATS > this.data.length) {
      const d = new Float32Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
    }
    const d = this.data, o = this.n++ * FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z;
    d[o + 3] = sx; d[o + 4] = sy; d[o + 5] = sz;
    d[o + 6] = color[0]; d[o + 7] = color[1]; d[o + 8] = color[2];
    d[o + 9] = emit; d[o + 10] = icon;
    d[o + 11] = tint[0]; d[o + 12] = tint[1]; d[o + 13] = tint[2];
  }

  // A slab from the cell centre toward direction d, covering fraction [a, b] of the half-cell.
  arm(cx, cz, d, a, b, y, hgt, wid, color, emit) {
    if (b <= a) return;
    const [dx, dz] = DIRS[d];
    const len = (b - a) * 0.5;
    const mid = (a + b) * 0.25;
    this.box(cx + dx * mid, y, cz + dz * mid, dx ? len : wid, hgt, dz ? len : wid, color, emit);
  }

  addWires(now, windowMs, visible) {
    const engine = this.engine;
    let busy = 0;
    for (const id of engine.wires.keys()) {
      const [x, y] = parseKey(nodeCell(id));
      if (visible(x, y) && ++busy > BUSY_WIRES) break;
    }
    const sparks = !(busy > BUSY_WIRES || this.reducedMotion);
    const drift = (now / 1000) * SPARK_SPEED;
    for (const [id, w] of engine.wires) {
      const k = nodeCell(id);
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const cell = engine.grid.cells.get(k);
      const bus = engine.nodeKind(id) === 'bus';
      const bridgeV = id !== k && id.endsWith('#v');
      const bridgeH = id !== k && !bridgeV;
      const cx = x + 0.5, cz = y + 0.5;
      const yy = bridgeV ? 0.36 : 0.07;
      const hgt = bus ? 0.16 : 0.12, wid = bus ? 0.4 : 0.24;
      const off = bus ? C.busOff : C.traceOff, on = bus ? C.busOn : C.traceOn;
      const conn = bridgeV ? 0b1010 : bridgeH ? 0b0101 : w.conn;
      const t = this.waveT(w.changeAt, w.dist, w.net, now, windowMs);
      const settled = t >= 1;
      // centre post
      this.box(cx, yy, cz, wid, hgt, wid, w.lit && (settled || t > 0.5) ? on : off, w.lit && (settled || t > 0.5) ? 0.85 : 0);
      if (bridgeV) {
        for (const s of [-1, 1]) this.box(cx, 0.2, cz + s * 0.4, 0.2, 0.34, 0.2, C.body);
      }
      if (id === k && w.conn && BRANCHES.has(w.conn)) {
        // a solder dot where wires branch
        const hot = w.lit && (settled || t > 0.5);
        this.box(cx, yy + 0.03, cz, wid + 0.14, hgt + 0.04, wid + 0.14, hot ? on : off, hot ? 0.85 : 0);
      }
      for (let d = 0; d < 4; d++) {
        if (!(conn & (1 << d))) continue;
        if (!(w.conn & (1 << d))) {
          // a crossing's free end stops short, so it doesn't look joined
          this.arm(cx, cz, d, 0, 0.55, yy, hgt, wid, w.lit ? on : off, w.lit ? 0.85 : 0);
          continue;
        }
        // incoming arm fills from the edge in; outgoing arms fill from the centre out
        const f = settled ? 1 : d === w.enter ? clamp01(t * 2) : clamp01(t * 2 - 1);
        const litF = w.lit ? f : 1 - f; // fraction lit
        if (d === w.enter) {
          this.arm(cx, cz, d, 1 - litF, 1, yy, hgt, wid, on, 0.85);
          this.arm(cx, cz, d, 0, 1 - litF, yy, hgt, wid, off, 0);
        } else {
          this.arm(cx, cz, d, 0, litF, yy, hgt, wid, on, 0.85);
          this.arm(cx, cz, d, litF, 1, yy, hgt, wid, off, 0);
        }
        if (sparks && w.lit && litF > 0.99) {
          // little bright motes drifting away from the driver
          const L = w.dist + (d === w.enter ? -0.5 : 0);
          for (let s = (((drift - L) % SPARK_GAP) + SPARK_GAP) % SPARK_GAP; s <= 0.5; s += SPARK_GAP) {
            const u = d === w.enter ? 0.5 - s : s;
            this.box(cx + DIRS[d][0] * u, yy + hgt / 2 + 0.04, cz + DIRS[d][1] * u, 0.08, 0.08, 0.08, C.spark, 1);
          }
        }
      }
    }
  }

  addPart(c, st, x, y, now, windowMs, ghost = false) {
    const cx = x + 0.5, cz = y + 0.5;
    const dir = c.dir || 0;
    // Outputs stick out of the block, at trace height; inputs are dark sockets.
    const nub = (lit, d = dir, color = C.nubOff) => this.box(cx + DIRS[d][0] * 0.44, 0.17, cz + DIRS[d][1] * 0.44, DIRS[d][0] ? 0.14 : 0.34, 0.26, DIRS[d][1] ? 0.14 : 0.34, lit ? C.traceOn : color, lit ? 0.9 : 0);
    const socket = (d) => this.box(cx + DIRS[d][0] * 0.42, 0.17, cz + DIRS[d][1] * 0.42, DIRS[d][0] ? 0.05 : 0.3, 0.18, DIRS[d][1] ? 0.05 : 0.3, C.plate);
    switch (c.type) {
      case 'source': {
        const pulse = this.reducedMotion ? 0.6 : 0.6 + 0.3 * Math.sin(now / 420);
        this.box(cx, 0.06, cz, 0.86, 0.12, 0.86, C.plate);
        this.box(cx, 0.36, cz, 0.56, 0.5, 0.56, C.spring, pulse);
        return;
      }
      case 'switch': {
        const k = st ? clamp01((now - st.toggledAt) / 140) : 1;
        const pos = c.on ? k : 1 - k; // 0 = off (west), 1 = on (east)
        // a mint-rimmed switch box, with a chunky slider in a dark slot
        this.box(cx, 0.11, cz, 0.94, 0.22, 0.94, mix(C.body, C.spring, c.on ? 0.85 : 0.45), c.on ? 0.3 : 0);
        this.box(cx, 0.14, cz, 0.8, 0.2, 0.8, C.body);
        this.box(cx, 0.17, cz, 0.7, 0.18, 0.36, C.ground);
        this.box(cx - 0.18 + 0.36 * pos, 0.32, cz, 0.3, 0.24, 0.46, c.on ? C.spring : C.white.map(() => 0.72), c.on ? 0.8 : 0);
        return;
      }
      case 'lamp': {
        let g = ghost ? 0 : this.lampGlow(st, now, windowMs);
        // solve moment: every goal lamp lights up, then eases back to the sim's state
        const bt = this.moments && this.moments.burstT(now);
        if (bt !== null && bt !== undefined) g = Math.max(g, 1 - Math.max(0, bt - 1) / 0.6);
        this.box(cx, 0.06, cz, 0.8, 0.12, 0.8, C.plate);
        this.box(cx, 0.4, cz, 0.62, 0.56, 0.62, mix(C.lampOff, C.lampOn, g), g);
        if (g > 0.05) this.glows.push([cx, cz, g]);
        return;
      }
      case 'display': {
        const v = st ? st.value & 15 : 0;
        this.box(cx, 0.22, cz, 0.86, 0.44, 0.86, C.plate, 0, DIGIT0 + v, st ? C.segOn : C.knobOff);
        return;
      }
      case 'label':
        return; // drawn as text on the overlay
      default: {
        const accent = ACCENT[c.type] || C.body;
        if (c.type === 'const') {
          // a constant shows its value (low hex digit) on top
          this.box(cx, 0.2, cz, 0.7, 0.4, 0.7, mix(C.body, C.busOn, 0.35), 0.15, DIGIT0 + ((c.value | 0) & 15), mix(C.busOn, C.white, 0.4));
          return;
        }
        const icon = ICON_OF[c.type] ?? -1;
        let out = st ? st.out : 0;
        if (c.type === 'latch' || c.type === 'dff') out = st ? st.q : 0;
        const bodyC = mix(C.body, accent, 0.42);
        const pulse = c.type === 'clock' && out ? 0.25 : 0;
        this.box(cx, 0.29, cz, 0.82, 0.58, 0.82, bodyC, pulse, icon, mix(accent, C.white, 0.6));
        nub(!!out, dir, mix(accent, C.white, 0.3));
        if (c.type === 'latch' || c.type === 'dff') nub(!!st && !st.q, c.type === 'latch' ? (dir + 2) & 3 : (dir + 1) & 3);
        if (TYPES[c.type].directional) {
          const ports = TYPES[c.type].ports(c);
          for (let d = 0; d < 4; d++) if (isInput(ports[d])) socket(d);
          this.arrows.push([cx, cz, dir, ghost]);
        }
      }
    }
  }

  render(now, windowMs) {
    this.pace(now);
    if (this.fly) {
      const f = this.fly, t = clamp01((now - f.t0) / f.ms);
      const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const c = {};
      for (const key of Object.keys(f.to)) c[key] = f.from[key] + (f.to[key] - f.from[key]) * k;
      this.setCam(c);
      if (t >= 1) this.fly = null;
    }
    if (this.anim) {
      const a = this.anim, t = clamp01((now - a.t0) / a.ms), k = 1 - (1 - t) ** 3;
      const g = this.ground(this.w / 2, this.h / 2);
      this.yaw = a.from[0] + (a.to[0] - a.from[0]) * k;
      this.pitch = a.from[1] + (a.to[1] - a.from[1]) * k;
      // keep the same ground point in the middle of the screen while turning
      const g2 = this.ground(this.w / 2, this.h / 2);
      this.tx += g[0] - g2[0];
      this.tz += g[1] - g2[1];
      if (t >= 1) {
        this.anim = null;
        if (a.contain) this.contain();
      }
    }
    const gl = this.gl;
    const { engine } = this;
    engine.ensureBuilt?.(now);

    // Visible ground rectangle, from the screen corners.
    const pts = [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]].map(([a, b]) => this.ground(a, b));
    const gx0 = Math.floor(Math.min(...pts.map((p) => p[0]))) - 2, gx1 = Math.ceil(Math.max(...pts.map((p) => p[0]))) + 2;
    const gz0 = Math.floor(Math.min(...pts.map((p) => p[1]))) - 2, gz1 = Math.ceil(Math.max(...pts.map((p) => p[1]))) + 2;
    const visible = (x, y) => x >= gx0 && x <= gx1 && y >= gz0 && y <= gz1;

    this.n = 0;
    this.glows = [];
    this.arrows = []; // [x, z, dir, ghost] of parts that face somewhere
    this.addWires(now, windowMs, visible);
    for (const [k, c] of engine.grid.cells) {
      if (TYPES[c.type].wire) continue;
      const [x, y] = parseKey(k);
      if (visible(x, y)) this.addPart(c, engine.comps.get(k), x, y, now, windowMs);
    }
    const bt = this.moments && this.moments.burstT(now);
    if (bt !== null && bt !== undefined && !this.reducedMotion) {
      // solve burst: motes thrown up from each goal, falling back under gravity
      for (const [gx, gz] of this.moments.burstGoals) {
        for (const [dx, dy, dz, vx, vy, vz, mint] of MOTES) {
          const y = dy + vy * bt - 4.9 * bt * bt;
          if (y < 0.05) continue;
          const sz = 0.13 * (1 - bt / 1.6) + 0.03;
          this.box(gx + 0.5 + dx + vx * bt * 0.6, y, gz + 0.5 + dz + vz * bt * 0.6, sz, sz, sz, mint ? C.spring : C.traceOn, 1);
        }
      }
    }
    const solid = this.n;
    if (this.hover && this.tool === 'ip' && this.stamp) {
      for (const [dx, dy, c] of this.stamp) {
        const x = this.hover[0] + dx, y = this.hover[1] + dy;
        if (TYPES[c.type].wire) this.box(x + 0.5, 0.07, y + 0.5, 0.5, 0.12, 0.5, c.type === 'bus' ? C.busOn : C.traceOn, 0.6);
        else this.addPart(c, null, x, y, now, windowMs, true);
      }
    } else if (this.hover && !this.refused() && !engine.grid.get(...this.hover) && this.tool !== 'hand' && this.tool !== 'erase' && this.tool !== 'trace' && this.tool !== 'bus' && this.tool !== 'label') {
      this.addPart({ type: this.tool, on: false, ...this.ghost }, null, this.hover[0], this.hover[1], now, windowMs, true);
    }

    gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);
    gl.clearColor(...C.ground, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = this.viewProj();

    gl.useProgram(this.groundProg);
    gl.uniformMatrix4fv(this.gu.uVP, false, vp);
    gl.uniform3fv(this.gu.uGround, C.ground);
    gl.uniform3fv(this.gu.uLine, C.line);
    gl.uniform1f(this.gu.uPx, 1 / Math.max(1, this.cs));
    gl.bindVertexArray(this.groundVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.groundBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([gx0, gz0, gx0, gz1, gx1, gz1, gx0, gz0, gx1, gz1, gx1, gz0]), gl.STREAM_DRAW);
    gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.CULL_FACE);

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.uVP, false, vp);
    const ly = [0.35, 0.85, 0.45], ll = Math.hypot(...ly);
    gl.uniform3f(this.u.uLight, ly[0] / ll, ly[1] / ll, ly[2] / ll);
    gl.uniform1i(this.u.uAtlas, 0);
    gl.uniform1f(this.u.uTurn, ((Math.round((this.yaw - Math.PI / 4) / (Math.PI / 2)) % 4) + 4) % 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * FLOATS), gl.STREAM_DRAW);
    gl.uniform1f(this.u.uAlpha, 1);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, solid);
    if (this.n > solid) {
      // the placement ghost: see-through
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(this.u.uAlpha, 0.45);
      gl.vertexAttribDivisor(3, 1);
      for (const loc of [3, 4, 5, 6, 7]) gl.vertexAttribPointer(loc, [3, 3, 3, 2, 3][loc - 3], gl.FLOAT, false, FLOATS * 4, ([0, 3, 6, 9, 11][loc - 3] + solid * FLOATS) * 4);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, this.n - solid);
      for (const loc of [3, 4, 5, 6, 7]) gl.vertexAttribPointer(loc, [3, 3, 3, 2, 3][loc - 3], gl.FLOAT, false, FLOATS * 4, [0, 3, 6, 9, 11][loc - 3] * 4);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    this.drawOverlay(visible);
  }

  // Labels, lamp halos, hover and selection: flat 2D on the canvas above.
  drawOverlay(visible) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const cs = this.cs;
    if (this.glows.length && this.glows.length < 120) {
      ctx.globalCompositeOperation = 'lighter';
      for (const [x, z, g] of this.glows) {
        const [sx, sy] = this.project(x, 0.5, z);
        lampHalo(ctx, sx, sy, cs * 1.25, g);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // An arrow on the edge of each block's top: this way out.
    if (cs >= 20 && this.arrows.length < 120) {
      const paths = [new Path2D(), new Path2D()];
      for (const [x, z, d, ghost] of this.arrows) {
        const [dx, dz] = DIRS[d];
        [[0.52, 0], [0.38, 0.14], [0.38, -0.14]].forEach(([f, s], i) => paths[+ghost][i ? 'lineTo' : 'moveTo'](...this.project(x + dx * f - dz * s, 0.58, z + dz * f + dx * s)));
        paths[+ghost].closePath();
      }
      ctx.fillStyle = '#fff4dc';
      ctx.fill(paths[0]);
      ctx.fillStyle = PALETTE.traceOn;
      ctx.fill(paths[1]);
    }
    for (const [k, c] of this.engine.grid.cells) {
      if (c.type !== 'screen') continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const st = this.engine.comps.get(k);
      const [sx, sy] = this.project(x + 0.5, 0.9, y + 0.5);
      drawPanel(ctx, sx, sy, cs * 4, st && st.fb);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [k, c] of this.engine.grid.cells) {
      if (c.type !== 'label' || (this.die && isCaption(c))) continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const [sx, sy] = this.project(x + 0.5, 0.02, y + 0.5);
      ctx.font = `600 ${Math.max(10, cs * 0.42)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = PALETTE.bg;
      // keep a long note on screen while its cell is
      const half = ctx.measureText(c.text || '').width / 2 + 6;
      const tx = sx > 0 && sx < this.w && half * 2 < this.w ? Math.min(this.w - half, Math.max(half, sx)) : sx;
      ctx.strokeText(c.text || '', tx, sy);
      ctx.fillStyle = PALETTE.labelText;
      ctx.fillText(c.text || '', tx, sy);
    }
    const quad = (x, y, color, width, fill) => {
      const p = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b]) => this.project(a, 0.01, b));
      ctx.beginPath();
      ctx.moveTo(...p[0]);
      for (let i = 1; i < 4; i++) ctx.lineTo(...p[i]);
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    if (this.die) {
      const d = this.die;
      const p = [[d.x0, d.y0], [d.x1 + 1, d.y0], [d.x1 + 1, d.y1 + 1], [d.x0, d.y1 + 1]].map(([a, b]) => this.project(a, 0.01, b));
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(...p[0]);
      for (let i = 1; i < 4; i++) ctx.lineTo(...p[i]);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(111, 240, 192, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
    const m = this.moments;
    if (m) {
      const now = performance.now();
      const bt = m.burstT(now);
      if (bt !== null) {
        // a ring of light spreading over the ground from each goal
        for (const [gx, gz] of m.burstGoals) {
          const r = 0.4 + bt * 1.8;
          ctx.beginPath();
          for (let i = 0; i <= 24; i++) {
            const a = (i / 24) * Math.PI * 2;
            const [sx, sy] = this.project(gx + 0.5 + Math.cos(a) * r, 0.02, gz + 0.5 + Math.sin(a) * r);
            if (i) ctx.lineTo(sx, sy);
            else ctx.moveTo(sx, sy);
          }
          ctx.strokeStyle = `rgba(255, 213, 107, ${0.7 * (1 - bt / 1.6)})`;
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
      const a = m.tagAlpha(now);
      if (a > 0) {
        const bob = this.reducedMotion ? 0 : Math.sin(now / 260) * 0.08;
        for (const [gx, gz] of m.goals) drawGoalTag(ctx, ...this.project(gx + 0.5, 1.05 + bob, gz + 0.5), a, Math.min(1.3, Math.max(0.8, cs / 40)));
      }
      const e = 0.06;
      drawGuide(ctx, m.guide, now, (x, z) => [
        this.project(x + e, 0.03, z + e), this.project(x + 1 - e, 0.03, z + e), this.project(x + 1 - e, 0.03, z + 1 - e), this.project(x + e, 0.03, z + 1 - e),
      ], (x, z) => this.project(x + 0.5, 0.3, z + 0.5), Math.min(1.3, Math.max(0.8, cs / 40)), this.reducedMotion);
    }
    drawStroke(ctx, this.stroke, (x, z) => this.project(x, 0.12, z), cs);
    if (this.doomed) for (const p of this.doomed.values()) quad(...p, PALETTE.erase, 3, PALETTE.doomed);
    if (this.selected) quad(...this.selected, PALETTE.select, 2);
    if (this.hover) quad(...this.hover, this.tool === 'erase' || this.refused() ? PALETTE.erase : PALETTE.hover, 1.5);
  }
}
