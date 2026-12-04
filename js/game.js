// Crumble — keep your tiny moon alive.
// Stylized (cel-shaded) build: plain ES modules + Three.js, no build step. Works on GitHub Pages.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ---------------------------------------------------------------- config
const CFG = {
  startRadius: 60, minRadius: 15, shrinkPerHit: 1.6, growPerShard: 2.2,
  roverSpeed: 20, roverSpeedMax: 28, turnRate: 2.4,
  warnTime: 1.6, ringWorldRadius: 8.5, craterWorldRadius: 6, craterSlow: 0.5,
  shardPickRadius: 6.5, shardMax: 2, shardEvery: 5.5,
};
const W = 1 / CFG.startRadius; // world units -> moon unit space at full size

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const quality = params.get('q') || localStorage.getItem('crumble-gfx') || (isTouch ? 'low' : 'high');
const HIGH = quality === 'high';
const Q = {
  pixelRatio: Math.min(window.devicePixelRatio || 1, HIGH ? 2 : 1.5),
  moonDetail: HIGH ? 56 : 40,
  grass: HIGH ? 26000 : 10000,
  flowers: HIGH ? 900 : 450,
  shadowMap: HIGH ? 2048 : 1024,
  bloom: HIGH,
};

// ---------------------------------------------------------------- renderer / scene
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Q.pixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 3000);
scene.add(camera);

let composer = null;
if (Q.bloom) {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 1.02));
  composer.addPass(new OutputPass());
}

// sky: screen-space painted gradient
{
  const c = document.createElement('canvas'); c.width = 16; c.height = 512;
  const g = c.getContext('2d'); const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, '#1b1442'); grd.addColorStop(0.45, '#4a2a72'); grd.addColorStop(0.8, '#a2558a'); grd.addColorStop(1, '#f3a77c');
  g.fillStyle = grd; g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
}

scene.add(new THREE.AmbientLight(0xc4b0ff, 0.8));
const sun = new THREE.DirectionalLight(0xfff0d2, 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 260 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.06; sun.shadow.intensity = 0.55;
scene.add(sun, sun.target);

// ---------------------------------------------------------------- helpers
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tmp1 = V(), tmp2 = V(), tmp3 = V();
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const Y_AXIS = V(0, 1, 0);
const uTime = { value: 0 };
const uSunDir = { value: V(0, 1, 0) };
const SHARED = new Set(); // materials/geometries that must never be disposed

// toon ramp (3 bands) shared by everything
const ramp = (() => {
  const d = new Uint8Array([95, 170, 235, 255]);
  const t = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const RIM = new THREE.Color(0xffd9f0);
function toon(color, opts = {}) {
  const { rim = 0.35, ...rest } = opts;
  const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...rest });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: rim };
    sh.uniforms.uRimColor = { value: RIM };
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uRim; uniform vec3 uRimColor;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        float rimF = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
        outgoingLight += uRimColor * smoothstep(0.62, 0.8, rimF) * uRim;
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'toonrim' + rim;
  return m;
}
// inverted-hull outline
const outlineCache = new Map();
function outlineMat(thick, color = 0x2a1838) {
  const key = thick + ':' + color;
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed += normalize(normal) * ${thick.toFixed(4)};`);
  };
  m.customProgramCacheKey = () => 'outline' + key;
  outlineCache.set(key, m); SHARED.add(m); return m;
}
function withOutline(mesh, thick = 0.06, color) {
  let o;
  if (mesh.isInstancedMesh) {
    o = new THREE.InstancedMesh(mesh.geometry, outlineMat(thick, color), mesh.count);
    o.instanceMatrix = mesh.instanceMatrix; o.frustumCulled = false;
  } else o = new THREE.Mesh(mesh.geometry, outlineMat(thick, color));
  o.userData.isOutline = true;
  mesh.add(o); return mesh;
}
function setCount(mesh, n) { mesh.count = n; mesh.children.forEach((c) => { if (c.isInstancedMesh) c.count = n; }); }

function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function glowTexture(inner, outer = inner) {
  return canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, inner); r.addColorStop(0.4, outer); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  });
}
const TEX = {
  fire: glowTexture('rgba(255,255,255,1)', 'rgba(255,200,90,0.85)'),
  tail: glowTexture('rgba(255,180,90,0.95)', 'rgba(255,120,60,0.35)'),
  cyan: glowTexture('rgba(120,255,240,0.95)', 'rgba(94,242,230,0.3)'),
  beam: glowTexture('rgba(255,243,196,0.5)', 'rgba(255,243,196,0.16)'),
  dust: canvasTex(64, (g, s) => {
    g.fillStyle = 'rgba(255,244,228,1)'; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 4, 0, 7); g.fill();
    g.fillStyle = 'rgba(226,204,214,1)'; g.beginPath(); g.arc(s / 2 + 5, s / 2 + 6, s / 2 - 13, 0, 7); g.fill();
  }),
  cloud: canvasTex(256, (g, s) => {
    const blobs = [[0.3, 0.58, 0.17], [0.5, 0.48, 0.23], [0.7, 0.58, 0.17], [0.42, 0.63, 0.17], [0.6, 0.64, 0.16]];
    g.fillStyle = '#5a3a78'; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s, y * s, r * s + 5, 0, 7); g.fill(); });
    g.fillStyle = '#e3cdf0'; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s, y * s, r * s, 0, 7); g.fill(); });
    g.fillStyle = '#ffffff'; blobs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x * s - r * s * 0.15, y * s - r * s * 0.22, r * s * 0.8, 0, 7); g.fill(); });
  }),
};
function sprite(tex, size, opacity = 1, additive = true) {
  const m = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  const s = new THREE.Sprite(m); s.scale.setScalar(size); return s;
}

// ---------------------------------------------------------------- noise
function hash(i, j, k) { let h = (i * 374761393 + j * 668265263 + k * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash(xi + dx, yi + dy, zi + dz);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
function fbm(x, y, z, oct = 4) { let a = 0, f = 1, amp = 0.5; for (let i = 0; i < oct; i++) { a += amp * vnoise(x * f, y * f, z * f); f *= 2.03; amp *= 0.5; } return a; }

// terrain in unit space: rolling grassy hills + flat-topped rock mesas
function terrain(d) {
  const hills = fbm(d.x * 1.8 + 3.1, d.y * 1.8, d.z * 1.8 - 2.2, 4);
  const mesaN = fbm(d.x * 2.6 - 7.3, d.y * 2.6 + 1.7, d.z * 2.6 + 4.4, 3);
  const mesa = smooth(0.16, 0.24, mesaN);
  const meadow = fbm(d.x * 4 + 11, d.y * 4 - 5, d.z * 4 + 2, 2);
  return { h: 1 + hills * 0.032 + mesa * 0.022, mesa, meadow, hills };
}
const craterList = []; // {dir, ang, depth}
function craterOffset(d) {
  let off = 0;
  for (const c of craterList) {
    const x = d.angleTo(c.dir) / c.ang;
    if (x < 1) off -= c.depth * (1 - x * x);
    else if (x < 1.45) off += c.depth * 0.35 * Math.sin(((x - 1) / 0.45) * Math.PI);
  }
  return off;
}
const heightAt = (d) => terrain(d).h + craterOffset(d);

// ---------------------------------------------------------------- stars
{
  const n = 1200, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = V().randomDirection().multiplyScalar(rand(1200, 1500)); pos.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff4e0, size: 2, sizeAttenuation: false, transparent: true, opacity: 0.8 })));
}

// ---------------------------------------------------------------- moon
const moon = new THREE.Group(); // scaled to the current radius; children live in unit space
scene.add(moon);
const PAL = {
  grassA: new THREE.Color(0x7cc95b), grassB: new THREE.Color(0xb8e07a), grassDeep: new THREE.Color(0x3f8f55),
  rockTop: new THREE.Color(0xf6dfb4), rockBand: new THREE.Color(0xeaa36d), cliff: new THREE.Color(0xc86f4f),
  scorch: new THREE.Color(0x4a2c3c), ember: new THREE.Color(0x8a3b3b), dirt: new THREE.Color(0xd9a57a),
};
let moonGeo, basePos, baseCol, vDir;
{
  let g = new THREE.IcosahedronGeometry(1, Q.moonDetail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position, n = p.count;
  vDir = new Float32Array(n * 3);
  const d = V(), c = new THREE.Color(), nrm = V(), info = [];
  for (let i = 0; i < n; i++) {
    d.fromBufferAttribute(p, i).normalize();
    vDir.set([d.x, d.y, d.z], i * 3);
    const t = terrain(d); info.push(t);
    p.setXYZ(i, d.x * t.h, d.y * t.h, d.z * t.h);
  }
  g.computeVertexNormals();
  baseCol = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
    const t = info[i];
    const slope = 1 - nrm.fromBufferAttribute(g.attributes.normal, i).dot(d);
    c.copy(PAL.grassA).lerp(PAL.grassB, smooth(-0.1, 0.35, t.meadow)).lerp(PAL.grassDeep, smooth(0.05, -0.35, t.hills) * 0.6);
    if (t.mesa > 0.01) {
      // cliff walls in warm strata, cream tops speckled with darker stone
      const strata = Math.sin(t.h * 1400 + t.meadow * 3) > 0 ? PAL.rockBand : PAL.cliff;
      const top = tmp2.set(PAL.rockTop.r, PAL.rockTop.g, PAL.rockTop.b);
      const spec = fbm(d.x * 30, d.y * 30, d.z * 30, 2);
      const topCol = new THREE.Color(top.x, top.y, top.z).lerp(PAL.rockBand, smooth(0.1, 0.5, spec) * 0.5);
      const wall = smooth(0.0, 0.25, t.mesa) * (1 - smooth(0.75, 0.95, t.mesa));
      c.lerp(topCol, smooth(0.5, 0.9, t.mesa));
      c.lerp(strata, wall * 0.95);
    }
    if (slope > 0.06) c.lerp(PAL.cliff, smooth(0.06, 0.16, slope) * 0.8);
    baseCol.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(baseCol.slice(), 3));
  basePos = p.array.slice();
  moonGeo = g;
  const mesh = new THREE.Mesh(g, toon(0xffffff, { vertexColors: true, rim: 0.28 }));
  mesh.receiveShadow = true;
  withOutline(mesh, 0.0035);
  moon.add(mesh);
  // soft atmosphere halo
  moon.add(new THREE.Mesh(new THREE.SphereGeometry(1.14, 64, 48), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { c1: { value: new THREE.Color(0xffb88a) }, c2: { value: new THREE.Color(0xc58cff) } },
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 c1; uniform vec3 c2; varying vec3 vN; varying vec3 vV;
      void main(){ float f = abs(dot(vN, vV)); float i = pow(smoothstep(0.0, 0.5, f), 1.8);
        gl_FragColor = vec4(mix(c2, c1, smoothstep(0.2, 0.5, f)) * i * 0.5, 1.0); }`,
  })));
}

// ---------------------------------------------------------------- scatter: grass, trees, rocks, flowers
const randomDir = () => V().randomDirection();
function surfaceMatrix(d, scale, sink = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.random() * 6.283));
  return new THREE.Matrix4().compose(d.clone().multiplyScalar(heightAt(d) - sink), q, V(scale, scale, scale));
}
const scatter = [];
function registerScatter(meshes, dirs) { scatter.push({ meshes, dirs, base: meshes.map((m) => m.instanceMatrix.array.slice()) }); }
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

// grass blades with a wind shader
{
  const blade = new THREE.PlaneGeometry(0.34, 1.6, 1, 4);
  blade.translate(0, 0.8, 0);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) { const y = bp.getY(i) / 1.6; bp.setX(i, bp.getX(i) * (1 - y * 0.92)); bp.setZ(i, y * y * 0.25); }
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime, uSun: uSunDir },
    vertexShader: `
      uniform float uTime; uniform vec3 uSun; varying float vH; varying float vL; varying vec3 vCol;
      void main(){
        vH = uv.y;
        vec4 wp = instanceMatrix * vec4(position, 1.0);
        vec3 base = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 n = normalize(base);
        float w = sin(uTime*1.9 + base.x*37.0 + base.z*23.0)*0.6 + sin(uTime*3.1 + base.y*51.0)*0.3;
        vec3 t = normalize(cross(n, vec3(0.37, 0.81, 0.45)));
        wp.xyz += t * w * vH * vH * 0.0042;
        vL = dot(n, uSun);
        vCol = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * wp;
      }`,
    fragmentShader: `
      varying float vH; varying float vL; varying vec3 vCol;
      void main(){
        float band = vL > 0.12 ? 1.0 : (vL > -0.25 ? 0.8 : 0.62);
        vec3 c = mix(vCol*0.55, vCol*1.06, smoothstep(0.0, 1.0, vH));
        c = mix(c, vec3(1.0, 0.97, 0.78), smoothstep(0.75, 1.0, vH) * 0.35 * step(0.12, vL));
        gl_FragColor = vec4(c * band, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(blade, mat, Q.grass);
  mesh.frustumCulled = false;
  const dirs = new Float32Array(Q.grass * 3), col = new THREE.Color();
  let placed = 0, guard = 0;
  while (placed < Q.grass && guard++ < Q.grass * 8) {
    const d = randomDir(); const t = terrain(d);
    if (t.mesa > 0.1) continue;
    mesh.setMatrixAt(placed, surfaceMatrix(d, W * rand(0.75, 1.35), 0.0015));
    col.copy(PAL.grassA).lerp(PAL.grassB, smooth(-0.1, 0.35, t.meadow) * 0.8 + Math.random() * 0.2).multiplyScalar(rand(0.85, 1.1));
    mesh.setColorAt(placed, col);
    dirs.set([d.x, d.y, d.z], placed * 3); placed++;
  }
  setCount(mesh, placed);
  moon.add(mesh);
  registerScatter([mesh], dirs);
}

// trees
function roundTree() {
  const trunk = new THREE.CylinderGeometry(0.28, 0.42, 2.4, 7); trunk.translate(0, 1.2, 0);
  const parts = [[0, 3.2, 0, 1.6], [0.9, 2.7, 0.3, 1.1], [-0.8, 2.8, -0.2, 1.15], [0.1, 4.2, -0.1, 1.1]].map(([x, y, z, r]) => { const s = new THREE.IcosahedronGeometry(r, 2); s.translate(x, y, z); s.deleteAttribute('uv'); return s; });
  const leaves = mergeGeometries(parts);
  return { trunk, leaves };
}
function pineTree() {
  const trunk = new THREE.CylinderGeometry(0.22, 0.32, 1.6, 6); trunk.translate(0, 0.8, 0);
  const cones = [[2.0, 1.5, 2.2], [3.1, 1.15, 1.9], [4.1, 0.8, 1.6]].map(([y, r, h]) => { const c = new THREE.ConeGeometry(r, h, 8); c.translate(0, y, 0); c.deleteAttribute('uv'); return c; });
  return { trunk, leaves: mergeGeometries(cones) };
}
for (const k of [{ g: roundTree(), leaf: 0x5fb85a, n: 34 }, { g: pineTree(), leaf: 0x3e8f66, n: 26 }, { g: roundTree(), leaf: 0xf29bb8, n: 10 }]) {
  const trunk = withOutline(new THREE.InstancedMesh(k.g.trunk, toon(0x8a5a44, { rim: 0.15 }), k.n), 0.07);
  const leaves = withOutline(new THREE.InstancedMesh(k.g.leaves, toon(k.leaf, { rim: 0.45 }), k.n), 0.08);
  for (const m of [trunk, leaves]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
  const dirs = new Float32Array(k.n * 3); let i = 0, guard = 0;
  while (i < k.n && guard++ < 5000) {
    const d = randomDir(); const t = terrain(d);
    if (t.mesa > 0.05 || t.meadow < -0.05 || d.angleTo(Y_AXIS) < 0.25) continue;
    const m = surfaceMatrix(d, W * rand(0.8, 1.35), 0.002);
    trunk.setMatrixAt(i, m); leaves.setMatrixAt(i, m); dirs.set([d.x, d.y, d.z], i * 3); i++;
  }
  setCount(trunk, i); setCount(leaves, i);
  moon.add(trunk, leaves);
  registerScatter([trunk, leaves], dirs);
}
// rocks
{
  const n = 46, geo = new THREE.DodecahedronGeometry(1, 0); geo.scale(1.3, 0.8, 1.1);
  const rocks = withOutline(new THREE.InstancedMesh(geo, toon(0xe9cfae, { rim: 0.3 }), n), 0.06);
  rocks.castShadow = rocks.receiveShadow = true; rocks.frustumCulled = false;
  const dirs = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const d = randomDir(); rocks.setMatrixAt(i, surfaceMatrix(d, W * rand(0.6, 1.6), 0.004)); dirs.set([d.x, d.y, d.z], i * 3); }
  moon.add(rocks); registerScatter([rocks], dirs);
}
// flowers
{
  const n = Q.flowers, geo = new THREE.IcosahedronGeometry(0.28, 0); geo.translate(0, 0.45, 0);
  const fl = new THREE.InstancedMesh(geo, toon(0xffffff, { rim: 0.2 }), n);
  fl.frustumCulled = false;
  const cols = [0xffffff, 0xffe27a, 0xff9fc2, 0xbfa6ff].map((c) => new THREE.Color(c));
  const dirs = new Float32Array(n * 3); let i = 0, guard = 0;
  while (i < n && guard++ < 30000) {
    const d = randomDir(); const t = terrain(d); if (t.mesa > 0.05 || t.meadow < 0.1) continue;
    fl.setMatrixAt(i, surfaceMatrix(d, W * rand(0.8, 1.3))); fl.setColorAt(i, cols[(Math.random() * 4) | 0]); dirs.set([d.x, d.y, d.z], i * 3); i++;
  }
  setCount(fl, i); moon.add(fl); registerScatter([fl], dirs);
}
// clouds drifting around the moon
const clouds = [];
for (let i = 0; i < 9; i++) {
  const s = sprite(TEX.cloud, rand(0.22, 0.34), 0.9, false); s.material.color.set(0xe6dcf5);
  const axis = randomDir(), start = randomDir().cross(axis).normalize();
  clouds.push({ s, axis, start, speed: rand(0.02, 0.05) * (Math.random() < 0.5 ? -1 : 1), a: rand(0, 6.28), alt: rand(1.16, 1.24) });
  moon.add(s);
}

function burnScatter(dir, ang) {
  const cosA = Math.cos(ang);
  for (const s of scatter) {
    const d = s.dirs; let changed = false;
    for (let i = 0, n = s.meshes[0].count; i < n; i++) {
      if (d[i * 3] * dir.x + d[i * 3 + 1] * dir.y + d[i * 3 + 2] * dir.z > cosA) { s.meshes.forEach((m) => m.setMatrixAt(i, ZERO_M)); changed = true; }
    }
    if (changed) s.meshes.forEach((m) => (m.instanceMatrix.needsUpdate = true));
  }
}
function restoreScatter() {
  for (const s of scatter) s.meshes.forEach((m, k) => { m.instanceMatrix.array.set(s.base[k]); m.instanceMatrix.needsUpdate = true; });
}
// dent the moon mesh at a crater and scorch the ground
function deformCrater(c) {
  const p = moonGeo.attributes.position, col = moonGeo.attributes.color;
  const cosR = Math.cos(c.ang * 1.6), d = V();
  for (let i = 0; i < p.count; i++) {
    d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
    if (d.dot(c.dir) < cosR) continue;
    const h = heightAt(d);
    p.setXYZ(i, d.x * h, d.y * h, d.z * h);
    const x = d.angleTo(c.dir) / c.ang;
    const k = x < 1 ? 1 - x * 0.3 : smooth(1.6, 1.0, x) * 0.7;
    const tgt = x < 0.55 ? PAL.scorch : x < 1.05 ? PAL.ember : PAL.dirt;
    const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
    col.setXYZ(i, r + (tgt.r - r) * k, g + (tgt.g - g) * k, b + (tgt.b - b) * k);
  }
  p.needsUpdate = true; col.needsUpdate = true;
  moonGeo.computeVertexNormals();
}
function resetMoon() {
  if (!craterList.length) return;
  craterList.length = 0;
  moonGeo.attributes.position.array.set(basePos); moonGeo.attributes.position.needsUpdate = true;
  moonGeo.attributes.color.array.set(baseCol); moonGeo.attributes.color.needsUpdate = true;
  moonGeo.computeVertexNormals();
  restoreScatter();
}
// geometry that hugs the surface: a band between two angular radii around dir
function surfaceBand(dir, a0, a1, segs = 48, dashes = 0) {
  const pos = [], idx = [];
  const a = V().crossVectors(dir, Math.abs(dir.y) < 0.9 ? Y_AXIS : V(1, 0, 0)).normalize();
  const b = V().crossVectors(dir, a).normalize();
  const rings = a0 === 0 ? 4 : 1;
  for (let r = 0; r <= rings; r++) {
    const ang = a0 + (a1 - a0) * (r / rings);
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const v = dir.clone().multiplyScalar(Math.cos(ang)).addScaledVector(a, Math.cos(th) * Math.sin(ang)).addScaledVector(b, Math.sin(th) * Math.sin(ang)).normalize();
      v.multiplyScalar(heightAt(v) + 0.004);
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

// ---------------------------------------------------------------- rover
function makeRover() {
  const g = new THREE.Group();
  const add = (mesh, outline = 0.05) => { mesh.castShadow = true; if (outline) withOutline(mesh, outline); g.add(mesh); return mesh; };
  const body = add(new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.85, 2.6, 4, 0.38), toon(0xf6e6c4, { rim: 0.5 })));
  body.position.y = 0.95;
  const stripe = add(new THREE.Mesh(new RoundedBoxGeometry(1.74, 0.22, 2.64, 3, 0.1), toon(0xf08a4b)), 0);
  stripe.position.y = 0.9;
  const bumper = add(new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.3, 0.3, 2, 0.12), toon(0x4b3a6a)), 0.04);
  bumper.position.set(0, 0.62, 1.38);
  const dome = add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x37c3cf, { rim: 0.8 })));
  dome.position.set(0, 1.36, -0.15); dome.scale.set(1, 0.95, 1.15);
  const shine = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  shine.position.set(-0.25, 1.78, 0.05); shine.scale.set(1.3, 0.6, 1); g.add(shine);
  const wheels = [];
  const tyreGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.42, 16).rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.46, 8).rotateZ(Math.PI / 2);
  const tyreMat = toon(0x2d2a4a, { rim: 0.2 }), hubMat = toon(0xffd166), spokeMat = toon(0x6d68a0);
  for (const [x, z] of [[-0.95, 0.85], [0.95, 0.85], [-0.95, -0.85], [0.95, -0.85]]) {
    const w = new THREE.Group(); w.position.set(x, 0.5, z);
    const tyre = new THREE.Mesh(tyreGeo, tyreMat); tyre.castShadow = true; withOutline(tyre, 0.04);
    w.add(tyre, new THREE.Mesh(hubGeo, hubMat), new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.08, 0.6), spokeMat));
    g.add(w); wheels.push(w);
  }
  for (const x of [-0.45, 0.45]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe6a0).multiplyScalar(2.2) }));
    l.position.set(x, 1.05, 1.3); g.add(l);
  }
  const ant = add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.3, 5), toon(0x4b3a6a)), 0);
  ant.position.set(-0.55, 1.9, -0.95);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.36, 6, 1), toon(0xff5a5f, { side: THREE.DoubleSide }));
  flag.geometry.translate(0.3, 0, 0); flag.position.set(-0.55, 2.4, -0.95); flag.rotation.y = Math.PI / 2; g.add(flag);
  const bea = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5ef2e6).multiplyScalar(2) }));
  bea.position.set(-0.55, 2.58, -0.95); g.add(bea);
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 7), new THREE.MeshBasicMaterial({ map: TEX.beam, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7 }));
  beam.rotation.x = -Math.PI / 2; beam.position.set(0, 0.15, 4.8); g.add(beam);
  g.userData = { wheels, flag };
  return g;
}
const rover = makeRover();
const ROVER_SCALE = 3.0;
rover.scale.setScalar(ROVER_SCALE);
const roverRoot = new THREE.Group(); roverRoot.add(rover); scene.add(roverRoot);
const roverQ = new THREE.Quaternion();

// ---------------------------------------------------------------- game objects
const comets = [], craters = [], shards = [], parts = [], puffs = [];
const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4d5a).multiplyScalar(1.4), transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
const chunkGeo = new THREE.DodecahedronGeometry(0.7, 0);
const chunkMats = [0xf08a4b, 0xf6dfb4, 0x7cc95b, 0x7a4258].map((c) => toon(c, {}));
const shockGeo = new THREE.RingGeometry(0.85, 1, 48);
const cometGeo = new THREE.DodecahedronGeometry(1.9, 0);
const cometMat = toon(0x7a4258, { emissive: 0xff5a1e, emissiveIntensity: 0.9, rim: 1 });
const shardMat = toon(0x5ef2e6, { emissive: 0x2bd6cc, emissiveIntensity: 0.9, rim: 1 });
const shardGeo = new THREE.OctahedronGeometry(1, 0);
[ringMat, chunkGeo, shockGeo, cometGeo, cometMat, shardMat, shardGeo, ...chunkMats].forEach((x) => SHARED.add(x));

function disposeObj(o) {
  o.traverse((n) => {
    if (n.userData.isOutline) return;
    if (n.geometry && !SHARED.has(n.geometry)) n.geometry.dispose();
    if (n.material && !SHARED.has(n.material)) n.material.dispose();
  });
  o.parent && o.parent.remove(o);
}

function spawnComet(dir) {
  const ang = CFG.ringWorldRadius / R;
  const ring = new THREE.Group();
  const fillMat = new THREE.MeshBasicMaterial({ color: 0xff5a5f, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
  ring.add(new THREE.Mesh(surfaceBand(dir, 0, ang, 40), fillMat));
  ring.add(new THREE.Mesh(surfaceBand(dir, ang * 0.86, ang, 64, 14), ringMat));
  ring.add(new THREE.Mesh(surfaceBand(dir, ang * 0.42, ang * 0.5, 40), ringMat));
  ring.children.forEach((m) => (m.renderOrder = 2));
  moon.add(ring);

  const c = new THREE.Group();
  const core = withOutline(new THREE.Mesh(cometGeo, cometMat), 0.12);
  c.add(core, sprite(TEX.fire, 13, 1));
  const tail = [];
  for (let i = 0; i < 14; i++) { const s = sprite(TEX.tail, 10 - i * 0.6, 0.85 - i * 0.055); scene.add(s); tail.push(s); }
  scene.add(c);
  const side = tmp1.randomDirection().cross(dir).normalize();
  const start = dir.clone().multiplyScalar(R + rand(18, 30)).addScaledVector(side, rand(80, 110));
  comets.push({ dir: dir.clone(), ang, ring, fill: fillMat, obj: c, core, tail, start, t: 0, hist: [] });
  sfx.warn();
}
function spawnCrater(dir, ang) {
  const c = { dir: dir.clone(), ang, depth: 0.018 };
  craterList.push(c);
  deformCrater(c);
  burnScatter(dir, ang * 1.25);
  craters.push({ dir: dir.clone(), ang, smoke: 5 });
}
function spawnShard() {
  const d = up.clone().applyAxisAngle(tmp1.randomDirection().cross(up).normalize(), rand(0.35, 1.3)).normalize();
  const g = new THREE.Group();
  const mk = (r, sy, x, y, z, rz) => { const m = new THREE.Mesh(shardGeo, shardMat); m.scale.set(0.6 * r, sy * r, 0.6 * r); m.position.set(x, y, z); m.rotation.z = rz; m.castShadow = true; withOutline(m, 0.06); return m; };
  const spin = new THREE.Group(); spin.add(mk(0.7, 1.5, 0, 1.2, 0, 0), mk(0.45, 1.4, -0.55, 0.75, 0.1, 0.4), mk(0.45, 1.4, 0.55, 0.7, -0.1, -0.4));
  const glow = sprite(TEX.cyan, 5, 0.7); glow.position.y = 1.1;
  g.add(spin, glow); g.scale.setScalar(2.2);
  scene.add(g);
  shards.push({ dir: d, obj: g, spin, t: Math.random() * 6 });
}

function burst(pos, normal, n = 16) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(chunkGeo, chunkMats[i % chunkMats.length]);
    m.position.copy(pos); m.scale.setScalar(rand(0.5, 1.4));
    const v = tmp1.randomDirection().multiplyScalar(rand(8, 18)).addScaledVector(normal, rand(12, 26));
    parts.push({ obj: m, v: v.clone(), life: rand(0.8, 1.4), spin: V(rand(-8, 8), rand(-8, 8), rand(-8, 8)) });
    scene.add(m);
  }
  const flash = sprite(TEX.fire, 14, 1); flash.position.copy(pos); scene.add(flash);
  parts.push({ obj: flash, flash: true, life: 0.35, max: 0.35 });
  const ring = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0c0).multiplyScalar(1.5), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  ring.position.copy(pos).addScaledVector(normal, 0.6); ring.quaternion.setFromUnitVectors(V(0, 0, 1), normal); ring.scale.setScalar(2);
  scene.add(ring); parts.push({ obj: ring, shock: true, life: 0.5, max: 0.5 });
  for (let i = 0; i < 8; i++) puff(pos, normal, 1.6, true);
}
function puff(pos, normal, size = 1, wide = false) {
  const s = sprite(TEX.dust, rand(2.5, 4.5) * size, 0.85, false);
  s.position.copy(pos); scene.add(s);
  const v = normal.clone().multiplyScalar(rand(2, 5)).addScaledVector(tmp1.randomDirection(), wide ? 9 : 1.2);
  puffs.push({ obj: s, v, life: wide ? 1.0 : 2.0, max: wide ? 1.0 : 2.0, smoke: !wide });
  if (!wide) s.material.color.set(0x8a7aa0);
}
function dust(pos, normal) {
  const s = sprite(TEX.dust, rand(1.2, 2.2), 0.8, false);
  s.position.copy(pos); scene.add(s);
  puffs.push({ obj: s, v: normal.clone().multiplyScalar(rand(1, 2.5)).addScaledVector(tmp1.randomDirection(), 1.5), life: 0.6, max: 0.6 });
}

// ---------------------------------------------------------------- sound (tiny WebAudio synth, no files)
const sfx = (() => {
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
  function noise(dur, vol = 0.5, freq = 800) {
    if (!ctx || !on) return;
    const len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const s = ctx.createBufferSource(); s.buffer = buf; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(master); s.start();
  }
  return {
    init, get on() { return on; },
    toggle() { on = !on; localStorage.setItem('crumble-sound', on ? 'on' : 'off'); if (master) master.gain.value = on ? 0.6 : 0; return on; },
    warn() { tone(880, 0.12, 'square', 0.05); tone(660, 0.12, 'square', 0.04, 0, 0.13); },
    impact() { noise(0.7, 0.7, 600); tone(90, 0.5, 'sine', 0.5, -50); },
    pickup() { tone(660, 0.12, 'triangle', 0.25); tone(990, 0.16, 'triangle', 0.25, 0, 0.08); tone(1320, 0.25, 'triangle', 0.2, 0, 0.16); },
    over() { tone(440, 0.9, 'sawtooth', 0.15, -330); noise(1.2, 0.5, 400); },
    bump() { tone(140, 0.12, 'sine', 0.2, -40); },
  };
})();

// ---------------------------------------------------------------- state
let state = 'title';
let R = CFG.startRadius, Rshown = R;
const up = V(0, 1, 0), fwd = V(0, 0, 1);
let steer = 0, steerVis = 0, elapsed = 0, shardCount = 0, spawnTimer = 1.5, shardTimer = 2, slowTimer = 0, shake = 0, dustTimer = 0;
const camUp = V(0, 1, 0), camFwd = V(0, 0, 1);
let best = Number(localStorage.getItem('crumble-best') || 0);
const score = () => Math.floor(elapsed) + shardCount * 10;

function clearWorld() {
  for (const arr of [comets, shards, parts, puffs]) {
    for (const o of arr) { disposeObj(o.obj); if (o.ring) disposeObj(o.ring); if (o.tail) o.tail.forEach(disposeObj); }
    arr.length = 0;
  }
  craters.length = 0;
  resetMoon();
}
function reset() {
  clearWorld();
  R = Rshown = CFG.startRadius;
  up.set(0, 1, 0); fwd.set(0, 0, 1); camUp.copy(up); camFwd.copy(fwd);
  elapsed = 0; shardCount = 0; spawnTimer = 1.8; shardTimer = 1.5; slowTimer = 0; shake = 0; steer = 0;
  rover.visible = true;
}
function show(id, yes) { $(id).classList.toggle('hidden', !yes); }
function setState(s) {
  state = s;
  show('title', s === 'title'); show('paused', s === 'paused'); show('over', s === 'over'); show('hud', s === 'playing' || s === 'paused');
  if (s === 'title') $('best-title').textContent = best ? `Best: ${best}` : '';
}
function startGame() { sfx.init(); reset(); setState('playing'); $('touch-hint').style.opacity = 1; setTimeout(() => ($('touch-hint').style.opacity = 0), 4000); }
function gameOver(reason) {
  if (state !== 'playing') return;
  sfx.over(); shake = 1.2;
  const s = score(); const isBest = s > best; if (isBest) { best = s; localStorage.setItem('crumble-best', String(best)); }
  $('over-reason').textContent = reason; $('final-score').textContent = s;
  $('final-best').textContent = isBest ? 'New best!' : `Best: ${best}`;
  state = 'dying';
  setTimeout(() => setState('over'), 900);
}

// ---------------------------------------------------------------- input
const keys = new Set(), pointers = new Map();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'playing') setState('paused'); else if (state === 'paused') setState('playing'); }
  if ((e.code === 'Space' || e.code === 'Enter') && (state === 'title' || state === 'over')) startGame();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); pointers.clear(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'playing') setState('paused'); });
canvas.addEventListener('pointerdown', (e) => { pointers.set(e.pointerId, e.clientX); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e.clientX); });
const endPtr = (e) => pointers.delete(e.pointerId);
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
if (!isTouch) document.body.classList.add('no-touch');
const pads = document.querySelectorAll('.pad');
function readSteer() {
  const kl = keys.has('ArrowLeft') || keys.has('KeyA'), kr = keys.has('ArrowRight') || keys.has('KeyD');
  let l = false, r = false;
  for (const x of pointers.values()) { if (x < innerWidth / 2) l = true; else r = true; }
  pads[0].classList.toggle('on', l || kl); pads[1].classList.toggle('on', r || kr);
  return (kr || r ? 1 : 0) - (kl || l ? 1 : 0);
}
$('play-btn').onclick = startGame;
$('retry-btn').onclick = startGame;
$('menu-btn').onclick = () => { reset(); setState('title'); };
$('pause-btn').onclick = () => state === 'playing' && setState('paused');
$('resume-btn').onclick = () => setState('playing');
$('restart-btn').onclick = startGame;
$('sound-btn').textContent = `SOUND: ${sfx.on ? 'ON' : 'OFF'}`;
$('sound-btn').onclick = () => { $('sound-btn').textContent = `SOUND: ${sfx.toggle() ? 'ON' : 'OFF'}`; };
$('gfx-btn').textContent = `GRAPHICS: ${HIGH ? 'HIGH' : 'LOW'}`;
$('gfx-btn').onclick = () => { localStorage.setItem('crumble-gfx', HIGH ? 'low' : 'high'); location.reload(); };

// ---------------------------------------------------------------- resize / camera fit
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  if (composer) { composer.setPixelRatio(Q.pixelRatio); composer.setSize(w, h); }
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
function camDistance() {
  const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
  const half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * camera.aspect));
  const fitR = 0.55 * Rshown + 0.45 * CFG.startRadius;
  return (fitR * (camera.aspect < 1 ? 1.1 : 1.34)) / Math.sin(half);
}

// ---------------------------------------------------------------- update
function moveRover(dt, speed) {
  fwd.applyAxisAngle(up, -steer * CFG.turnRate * dt);
  const axis = tmp2.crossVectors(up, fwd).normalize();
  const ang = (speed * dt) / R;
  up.applyAxisAngle(axis, ang).normalize();
  fwd.applyAxisAngle(axis, ang);
  fwd.addScaledVector(up, -fwd.dot(up)).normalize();
}
const surfacePoint = (d, out) => out.copy(d).multiplyScalar(Rshown * heightAt(d));
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
function placeRover(dt) {
  // sample the ground around the rover so it tilts with the hills
  const e = 2.2 / Rshown;
  const side = V().crossVectors(up, fwd).normalize();
  const pf = surfacePoint(up.clone().applyAxisAngle(side, e), V()), pb = surfacePoint(up.clone().applyAxisAngle(side, -e), V());
  const pl = surfacePoint(up.clone().applyAxisAngle(fwd, -e), V()), pr = surfacePoint(up.clone().applyAxisAngle(fwd, e), V());
  const f = pf.sub(pb).normalize(), s = pl.sub(pr).normalize();
  const n = V().crossVectors(f, s).normalize(); if (n.dot(up) < 0) n.negate();
  const sx = V().crossVectors(n, f).normalize();
  _m.makeBasis(sx, n, V().crossVectors(sx, n)); _q.setFromRotationMatrix(_m);
  roverQ.slerp(_q, Math.min(1, dt * 12));
  roverRoot.quaternion.copy(roverQ);
  surfacePoint(up, roverRoot.position);
}

function update(dt) {
  const playing = state === 'playing';
  if (state === 'paused') return;
  uTime.value += dt;

  if (playing) { elapsed += dt; steer = readSteer(); }
  else if (state === 'title' || state === 'over') steer = Math.sin(performance.now() / 1700) * 0.5;
  else steer = 0;

  let speed = 0;
  if (state !== 'dying') {
    slowTimer = Math.max(0, slowTimer - dt);
    speed = Math.min(CFG.roverSpeedMax, CFG.roverSpeed + elapsed * 0.03) * (slowTimer > 0 ? CFG.craterSlow : 1);
    moveRover(dt, speed);
  }
  Rshown += (R - Rshown) * Math.min(1, dt * 6);
  moon.scale.setScalar(Rshown);

  // rover
  steerVis += (steer - steerVis) * Math.min(1, dt * 8);
  placeRover(dt);
  rover.rotation.z = steerVis * 0.12;
  rover.position.y = slowTimer > 0 ? Math.abs(Math.sin(performance.now() / 50)) * 0.4 : Math.sin(uTime.value * 18) * 0.04;
  const ud = rover.userData;
  ud.wheels.forEach((w, i) => { w.children.forEach((c) => (c.rotation.x += (speed * dt) / (0.5 * ROVER_SCALE))); w.rotation.y = i < 2 ? -steerVis * 0.35 : 0; });
  const fp = ud.flag.geometry.attributes.position;
  for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(uTime.value * 12 - x * 8) * 0.1 * x); }
  fp.needsUpdate = true;
  if (speed > 0 && rover.visible) {
    dustTimer -= dt;
    if (dustTimer <= 0) { dustTimer = 0.07; dust(V(rand(-1, 1) * 1.6, 0.5, -2.6).applyQuaternion(roverRoot.quaternion).add(roverRoot.position), up); }
  }

  if (playing) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnTimer = Math.max(0.55, 2.1 - elapsed * 0.013) * rand(0.8, 1.2);
      let n = 1; if (elapsed > 35 && Math.random() < 0.35) n++; if (elapsed > 80 && Math.random() < 0.35) n++;
      for (let i = 0; i < n; i++) {
        const d = up.clone();
        if (Math.random() < 0.6) {
          d.applyAxisAngle(tmp2.crossVectors(up, fwd).normalize(), (CFG.roverSpeed * CFG.warnTime * rand(0.5, 1.15)) / R);
          d.applyAxisAngle(fwd, rand(-12, 12) / R);
        } else d.applyAxisAngle(tmp2.randomDirection().cross(up).normalize(), rand(0.05, 1.0));
        spawnComet(d.normalize());
      }
    }
    shardTimer -= dt;
    if (shardTimer <= 0 && shards.length < CFG.shardMax) { spawnShard(); shardTimer = CFG.shardEvery * rand(0.7, 1.3); }
  }

  for (let i = comets.length - 1; i >= 0; i--) {
    const c = comets[i];
    c.t += dt / CFG.warnTime;
    const surf = surfacePoint(c.dir, V());
    const k = Math.min(1, c.t);
    c.obj.position.copy(c.start).lerp(surf, k * k);
    c.core.rotation.x += dt * 4; c.core.rotation.y += dt * 3;
    c.hist.unshift(c.obj.position.clone()); if (c.hist.length > 28) c.hist.pop();
    c.tail.forEach((s, j) => { const h = c.hist[Math.min(c.hist.length - 1, j * 2)]; if (h) s.position.copy(h); });
    c.fill.opacity = 0.15 + 0.28 * (0.5 + 0.5 * Math.sin(c.t * 30 * k));
    if (c.t >= 1) {
      const hit = up.angleTo(c.dir) < c.ang * 0.95;
      burst(surf, c.dir, 18);
      disposeObj(c.obj); disposeObj(c.ring); c.tail.forEach(disposeObj);
      comets.splice(i, 1);
      if (state === 'playing') {
        sfx.impact(); shake = Math.max(shake, 0.6);
        R = Math.max(CFG.minRadius - 1, R - CFG.shrinkPerHit);
        spawnCrater(c.dir, CFG.craterWorldRadius / R);
        if (hit) { rover.visible = false; burst(roverRoot.position.clone(), up.clone(), 26); gameOver('HIT BY A COMET'); }
        else if (R < CFG.minRadius) gameOver('THE MOON CRUMBLED');
      }
    }
  }

  for (const cr of craters) {
    if (playing && up.angleTo(cr.dir) < cr.ang) { if (slowTimer <= 0) sfx.bump(); slowTimer = 0.5; }
    if (cr.smoke > 0) { cr.smoke -= dt; if (Math.random() < dt * 5) puff(surfacePoint(cr.dir, V()), cr.dir); }
  }

  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i]; s.t += dt;
    surfacePoint(s.dir, s.obj.position);
    s.obj.quaternion.setFromUnitVectors(Y_AXIS, s.dir);
    s.spin.rotation.y = s.t * 1.5; s.spin.position.y = Math.sin(s.t * 3) * 0.25;
    if (playing && s.obj.position.distanceTo(roverRoot.position) < CFG.shardPickRadius) {
      shardCount++; R = Math.min(CFG.startRadius, R + CFG.growPerShard); sfx.pickup();
      const fx = sprite(TEX.cyan, 8, 1); fx.position.copy(s.obj.position); scene.add(fx); parts.push({ obj: fx, flash: true, life: 0.5, max: 0.5, grow: 60 });
      disposeObj(s.obj); shards.splice(i, 1);
    }
  }

  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life -= dt;
    if (p.flash) { p.obj.material.opacity = Math.max(0, p.life / p.max); p.obj.scale.addScalar(dt * (p.grow || 60)); }
    else if (p.shock) { const t = 1 - p.life / p.max; p.obj.scale.setScalar(2 + t * 22); p.obj.material.opacity = 1 - t; }
    else {
      p.v.add(tmp1.copy(p.obj.position).normalize().multiplyScalar(-50 * dt));
      p.obj.position.addScaledVector(p.v, dt);
      p.obj.rotation.x += p.spin.x * dt; p.obj.rotation.y += p.spin.y * dt;
      if (p.obj.position.length() < Rshown * 0.99) p.life = 0;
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

  // clouds orbit; they fade out while drifting over the play area
  for (const c of clouds) {
    c.a += c.speed * dt;
    const d = tmp1.copy(c.start).applyAxisAngle(c.axis, c.a);
    c.s.position.copy(d).multiplyScalar(c.alt);
    c.s.material.opacity = 0.9 * (1 - smooth(0.35, 0.75, d.dot(camUp)));
  }

  // camera hovers above the rover; heading = screen up
  camUp.lerp(up, Math.min(1, dt * 5)).normalize();
  camFwd.lerp(fwd, Math.min(1, dt * 3)); camFwd.addScaledVector(camUp, -camFwd.dot(camUp)).normalize();
  camera.position.copy(camUp).multiplyScalar(camDistance());
  shake = Math.max(0, shake - dt * 2);
  if (shake > 0) camera.position.add(tmp1.randomDirection().multiplyScalar(shake * 2.5));
  camera.up.copy(camFwd);
  camera.lookAt(tmp1.copy(camFwd).multiplyScalar(Rshown * 0.12));

  // key light from the top-left of the view; shadow box follows the rover
  const right = tmp2.crossVectors(camFwd, camUp).normalize();
  const sunDir = tmp3.copy(camUp).multiplyScalar(0.62).addScaledVector(right, -0.95).addScaledVector(camFwd, 0.55).normalize();
  uSunDir.value.copy(sunDir);
  sun.target.position.copy(roverRoot.position);
  sun.position.copy(roverRoot.position).addScaledVector(sunDir, 120);

  if (playing) {
    $('score').textContent = score();
    $('shard-count').textContent = shardCount;
    $('radius').textContent = Math.max(0, Rshown).toFixed(1);
    $('radius-fill').style.width = `${clamp((Rshown - CFG.minRadius) / (CFG.startRadius - CFG.minRadius), 0, 1) * 100}%`;
    $('radius-box').classList.toggle('danger', R < CFG.minRadius + 8);
  }
}

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  update(dt);
  if (composer) composer.render(); else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
setState('title');
if (params.has('autoplay')) {
  startGame();
  // test hook: ?autoplay&sim=SECONDS fast-forwards the simulation (&bot steers automatically)
  const sim = Number(params.get('sim') || 0);
  for (let i = 0; i < sim * 60; i++) {
    if (params.has('bot')) { keys.clear(); keys.add(Math.sin(i / 50) > 0 ? 'KeyA' : 'KeyD'); }
    update(1 / 60);
  }
  keys.clear();
}
requestAnimationFrame(frame);
window.crumble = { get state() { return state; }, get R() { return R; }, get score() { return score(); }, startGame };
