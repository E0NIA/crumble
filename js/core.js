// Shared engine: renderer, lighting, toon materials, noise, sprites, particles, sound and game state.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const CFG = {
  startRadius: 60, minRadius: 15, shrinkPerHit: 1.6, growPerPickup: 2.2,
  speed: 20, speedMax: 28, turnRate: 2.4,
  warnTime: 1.6, pickupRadius: 6.5, pickupMax: 2, pickupEvery: 5.5,
};
export const W = 1 / CFG.startRadius; // world units -> unit space at full size

export const params = new URLSearchParams(location.search);
export const $ = (id) => document.getElementById(id);
export const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const quality = params.get('q') || localStorage.getItem('crumble-gfx') || (isTouch ? 'low' : 'high');
export const HIGH = quality === 'high';
export const Q = {
  pixelRatio: Math.min(window.devicePixelRatio || 1, HIGH ? 2 : 1.5),
  detail: HIGH ? 56 : 40,
  grass: HIGH ? 26000 : 10000,
  flowers: HIGH ? 900 : 450,
  shadowMap: HIGH ? 2048 : 1024,
  bloom: HIGH,
};

// ---------------------------------------------------------------- renderer
export const canvas = $('game');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Q.pixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 3000);
scene.add(camera);
export let composer = null;
if (Q.bloom) {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 1.02));
  composer.addPass(new OutputPass());
}
export const ambient = new THREE.AmbientLight(0xc4b0ff, 0.8);
export const sun = new THREE.DirectionalLight(0xfff0d2, 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 260 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.06; sun.shadow.intensity = 0.55;
scene.add(ambient, sun, sun.target);

export function skyTexture(stops) {
  const c = document.createElement('canvas'); c.width = 16; c.height = 512;
  const g = c.getContext('2d'); const grd = g.createLinearGradient(0, 0, 0, 512);
  stops.forEach(([o, col]) => grd.addColorStop(o, col));
  g.fillStyle = grd; g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------------------------------------------------------------- math helpers
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const rand = (a, b) => a + Math.random() * (b - a);
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const Y_AXIS = V(0, 1, 0);
export const uTime = { value: 0 };
export const uSunDir = { value: V(0, 1, 0) };
export const SHARED = new Set();
export const randomDir = () => V().randomDirection();

export function hash(i, j, k) { let h = (i * 374761393 + j * 668265263 + k * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
export function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t, c = (dx, dy, dz) => hash(xi + dx, yi + dy, zi + dz);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
export function fbm(x, y, z, oct = 4) { let a = 0, f = 1, amp = 0.5; for (let i = 0; i < oct; i++) { a += amp * vnoise(x * f, y * f, z * f); f *= 2.03; amp *= 0.5; } return a; }

// ---------------------------------------------------------------- toon materials + outlines
const ramp = (() => {
  const d = new Uint8Array([95, 170, 235, 255]);
  const t = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
export function toon(color, opts = {}) {
  const { rim = 0.35, rimColor = 0xffd9f0, wobble = 0, ...rest } = opts;
  const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...rest });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: rim };
    sh.uniforms.uRimColor = { value: new THREE.Color(rimColor) };
    sh.uniforms.uTime = uTime;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uRim; uniform vec3 uRimColor;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        float rimF = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
        outgoingLight += uRimColor * smoothstep(0.62, 0.8, rimF) * uRim;
        #include <opaque_fragment>`);
    if (wobble) {
      // gentle ocean swell, in object space (unit sphere)
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'uniform float uTime;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float sw = sin(uTime*1.3 + position.x*37.0 + position.z*21.0) * 0.6 + sin(uTime*0.9 + position.y*29.0 - position.x*13.0) * 0.4;
          transformed += normalize(position) * sw * ${wobble.toFixed(5)};`);
    }
  };
  m.customProgramCacheKey = () => `toon${rim}:${rimColor}:${wobble}`;
  return m;
}
const outlineCache = new Map();
export function outlineMat(thick, color = 0x2a1838) {
  const key = thick + ':' + color;
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed += normalize(normal) * ${thick.toFixed(4)};`);
  };
  m.customProgramCacheKey = () => 'outline' + key;
  outlineCache.set(key, m); SHARED.add(m); return m;
}
export function withOutline(mesh, thick = 0.06, color) {
  let o;
  if (mesh.isInstancedMesh) {
    o = new THREE.InstancedMesh(mesh.geometry, outlineMat(thick, color), mesh.count);
    o.instanceMatrix = mesh.instanceMatrix; o.frustumCulled = false;
  } else o = new THREE.Mesh(mesh.geometry, outlineMat(thick, color));
  o.userData.isOutline = true;
  mesh.add(o); return mesh;
}
export function setCount(mesh, n) { mesh.count = n; mesh.children.forEach((c) => { if (c.isInstancedMesh) c.count = n; }); }

// ---------------------------------------------------------------- textures + sprites
export function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function glowTexture(inner, outer = inner) {
  return canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, inner); r.addColorStop(0.4, outer); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  });
}
function cloudTex(edge, mid) {
  return canvasTex(256, (g, s) => {
    const blobs = [[0.3, 0.58, 0.17], [0.5, 0.48, 0.23], [0.7, 0.58, 0.17], [0.42, 0.63, 0.17], [0.6, 0.64, 0.16]];
    g.fillStyle = edge; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s, y * s, r * s + 5, 0, 7); g.fill(); });
    g.fillStyle = mid; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s, y * s, r * s, 0, 7); g.fill(); });
    g.fillStyle = '#ffffff'; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s - r * s * 0.15, y * s - r * s * 0.22, r * s * 0.8, 0, 7); g.fill(); });
  });
}
export const TEX = {
  fire: glowTexture('rgba(255,255,255,1)', 'rgba(255,200,90,0.85)'),
  tail: glowTexture('rgba(255,180,90,0.95)', 'rgba(255,120,60,0.35)'),
  cyan: glowTexture('rgba(120,255,240,0.95)', 'rgba(94,242,230,0.3)'),
  pearl: glowTexture('rgba(220,250,255,0.95)', 'rgba(150,230,255,0.35)'),
  beam: glowTexture('rgba(255,243,196,0.5)', 'rgba(255,243,196,0.16)'),
  dust: canvasTex(64, (g, s) => {
    g.fillStyle = 'rgba(255,244,228,1)'; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 4, 0, 7); g.fill();
    g.fillStyle = 'rgba(226,204,214,1)'; g.beginPath(); g.arc(s / 2 + 5, s / 2 + 6, s / 2 - 13, 0, 7); g.fill();
  }),
  foam: canvasTex(64, (g, s) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 3, 0, 7); g.fill();
    g.fillStyle = '#d6efff'; g.beginPath(); g.arc(s / 2 + 5, s / 2 + 6, s / 2 - 14, 0, 7); g.fill();
  }),
  cloudDusk: cloudTex('#5a3a78', '#e3cdf0'),
  cloudDay: cloudTex('#3a5a8a', '#dfeaff'),
};
export function sprite(tex, size, opacity = 1, additive = true) {
  const m = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  const s = new THREE.Sprite(m); s.scale.setScalar(size); return s;
}
export function disposeObj(o) {
  o.traverse((n) => {
    if (n.userData.isOutline) return;
    if (n.geometry && !SHARED.has(n.geometry)) n.geometry.dispose();
    if (n.material && !SHARED.has(n.material)) n.material.dispose();
  });
  o.parent && o.parent.remove(o);
}

// ---------------------------------------------------------------- shared game state
export const moon = new THREE.Group(); // scaled to the current radius; worlds put their scenery in it
scene.add(moon);
export const G = {
  world: null,
  state: 'title',
  R: CFG.startRadius, Rshown: CFG.startRadius,
  up: V(0, 1, 0), fwd: V(0, 0, 1), mv: V(0, 0, 1),
  elapsed: 0, slowTimer: 0, shake: 0, spin: 0,
  hooks: { shrink() {}, hit() {} },
};
export const surfacePoint = (d, out = V()) => out.copy(d).multiplyScalar(G.Rshown * G.world.heightAt(d));

// surface-hugging band (ring or disc) around dir, in unit space
export function surfaceBand(dir, a0, a1, segs = 48, dashes = 0, lift = 0.004) {
  const pos = [], idx = [];
  const a = V().crossVectors(dir, Math.abs(dir.y) < 0.9 ? Y_AXIS : V(1, 0, 0)).normalize();
  const b = V().crossVectors(dir, a).normalize();
  const rings = a0 === 0 ? 4 : 1;
  for (let r = 0; r <= rings; r++) {
    const ang = a0 + (a1 - a0) * (r / rings);
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const v = dir.clone().multiplyScalar(Math.cos(ang)).addScaledVector(a, Math.cos(th) * Math.sin(ang)).addScaledVector(b, Math.sin(th) * Math.sin(ang)).normalize();
      v.multiplyScalar(G.world.heightAt(v) + lift);
      pos.push(v.x, v.y, v.z);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    if (dashes && Math.floor((s / segs) * dashes * 2) % 2) continue;
    const i0 = r * (segs + 1) + s, i2 = i0 + segs + 1;
    idx.push(i0, i2, i0 + 1, i0 + 1, i2, i2 + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
}

// ---------------------------------------------------------------- particles
export const parts = [], puffs = [];
const shockGeo = new THREE.RingGeometry(0.85, 1, 48); SHARED.add(shockGeo);
const chunkGeo = new THREE.DodecahedronGeometry(0.7, 0); SHARED.add(chunkGeo);
export function burst(pos, normal, n, mats, opts = {}) {
  const { tex = TEX.dust, puffTint = null, flash = true, chunkScale = 1, ring: withRing = true, puffs: nPuffs = 8 } = opts;
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(chunkGeo, mats[i % mats.length]);
    m.position.copy(pos); m.scale.setScalar(rand(0.5, 1.4) * chunkScale);
    const v = V().randomDirection().multiplyScalar(rand(8, 18)).addScaledVector(normal, rand(12, 26));
    parts.push({ obj: m, v, life: rand(0.8, 1.4), spin: V(rand(-8, 8), rand(-8, 8), rand(-8, 8)) });
    scene.add(m);
  }
  if (flash) { const f = sprite(TEX.fire, 14, 1); f.position.copy(pos); scene.add(f); parts.push({ obj: f, flash: true, life: 0.35, max: 0.35 }); }
  if (withRing) {
  const ring = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0c0).multiplyScalar(1.5), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  ring.position.copy(pos).addScaledVector(normal, 0.6); ring.quaternion.setFromUnitVectors(V(0, 0, 1), normal); ring.scale.setScalar(2);
  scene.add(ring); parts.push({ obj: ring, shock: true, life: 0.5, max: 0.5 });
  }
  for (let i = 0; i < nPuffs; i++) puff(pos, normal, 1.6, true, tex, puffTint);
}
export function puff(pos, normal, size = 1, wide = false, tex = TEX.dust, tint = null) {
  const s = sprite(tex, rand(2.5, 4.5) * size, 0.85, false);
  s.position.copy(pos); scene.add(s);
  const v = normal.clone().multiplyScalar(rand(2, 5)).addScaledVector(V().randomDirection(), wide ? 9 : 1.2);
  puffs.push({ obj: s, v, life: wide ? 1.0 : 2.0, max: wide ? 1.0 : 2.0, smoke: !wide });
  if (tint !== null) s.material.color.set(tint); else if (!wide) s.material.color.set(0x8a7aa0);
}
export function trail(pos, normal, tex = TEX.dust, size = [1.2, 2.2], life = 0.6, spread = 1.5) {
  const s = sprite(tex, rand(size[0], size[1]), 0.8, false);
  s.position.copy(pos); scene.add(s);
  puffs.push({ obj: s, v: normal.clone().multiplyScalar(rand(1, 2.5)).addScaledVector(V().randomDirection(), spread), life, max: life });
}
export function flashSprite(pos, tex, size, grow = 60, life = 0.5) {
  const fx = sprite(tex, size, 1); fx.position.copy(pos); scene.add(fx); parts.push({ obj: fx, flash: true, life, max: life, grow });
}
const tmpP = V();
export function updateParticles(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life -= dt;
    if (p.flash) { p.obj.material.opacity = Math.max(0, p.life / p.max); p.obj.scale.addScalar(dt * (p.grow || 60)); }
    else if (p.shock) { const t = 1 - p.life / p.max; p.obj.scale.setScalar(2 + t * 22); p.obj.material.opacity = 1 - t; }
    else {
      p.v.add(tmpP.copy(p.obj.position).normalize().multiplyScalar(-50 * dt));
      p.obj.position.addScaledVector(p.v, dt);
      p.obj.rotation.x += p.spin.x * dt; p.obj.rotation.y += p.spin.y * dt;
      if (p.obj.position.length() < G.Rshown * 0.99) p.life = 0;
    }
    if (p.life <= 0) { disposeObj(p.obj); parts.splice(i, 1); }
  }
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i]; p.life -= dt;
    p.obj.position.addScaledVector(p.v, dt); p.v.multiplyScalar(1 - dt * 1.5);
    p.obj.scale.addScalar(dt * (p.smoke ? 3 : 2));
    p.obj.material.opacity = 0.8 * (p.life / p.max);
    if (p.life <= 0) { disposeObj(p.obj); puffs.splice(i, 1); }
  }
}
export function clearParticles() {
  for (const arr of [parts, puffs]) { for (const p of arr) disposeObj(p.obj); arr.length = 0; }
}

// ---------------------------------------------------------------- sound (tiny WebAudio synth, no files)
export const sfx = (() => {
  let ctx = null, master = null, on = localStorage.getItem('crumble-sound') !== 'off';
  function init() {
    if (ctx) { ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = on ? 0.6 : 0; master.connect(ctx.destination);
    const music = ctx.createGain(); music.gain.value = 0.05; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 800;
    music.connect(lp); lp.connect(master);
    [130.8, 196, 246.9, 329.6].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = i % 2 ? 'triangle' : 'sine'; o.frequency.value = f; o.detune.value = rand(-6, 6);
      const g = ctx.createGain(); g.gain.value = 0.25;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + i * 0.03; const lg = ctx.createGain(); lg.gain.value = 0.2; lfo.connect(lg); lg.connect(g.gain); lfo.start();
      o.connect(g); g.connect(music); o.start();
    });
  }
  function tone(freq, dur, type = 'sine', vol = 0.3, slide = 0, delay = 0) {
    if (!ctx || !on) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol = 0.5, freq = 800, type = 'lowpass') {
    if (!ctx || !on) return;
    const len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const s = ctx.createBufferSource(); s.buffer = buf; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(master); s.start();
  }
  return {
    init, get on() { return on; },
    toggle() { on = !on; localStorage.setItem('crumble-sound', on ? 'on' : 'off'); if (master) master.gain.value = on ? 0.6 : 0; return on; },
    warn() { tone(880, 0.12, 'square', 0.05); tone(660, 0.12, 'square', 0.04, 0, 0.13); },
    impact() { noise(0.7, 0.7, 600); tone(90, 0.5, 'sine', 0.5, -50); },
    wave() { noise(1.6, 0.45, 900); tone(70, 1.2, 'sine', 0.3, -20); },
    crack() { noise(0.25, 0.5, 3000, 'highpass'); noise(0.8, 0.5, 500); tone(180, 0.35, 'square', 0.06, -120); },
    splash() { noise(0.4, 0.35, 2400, 'bandpass'); },
    pickup() { tone(660, 0.12, 'triangle', 0.25); tone(990, 0.16, 'triangle', 0.25, 0, 0.08); tone(1320, 0.25, 'triangle', 0.2, 0, 0.16); },
    over() { tone(440, 0.9, 'sawtooth', 0.15, -330); noise(1.2, 0.5, 400); },
    bump() { tone(140, 0.12, 'sine', 0.2, -40); },
    click() { tone(520, 0.06, 'triangle', 0.15); },
  };
})();
