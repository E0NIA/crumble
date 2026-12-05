// Ice World: a frozen planet, a penguin on a sled, ice cracks that split into crevasses,
// slippery frozen lakes and fish to collect.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  CFG, W, Q, G, V, rand, clamp, smooth, Y_AXIS, uTime, uSunDir, SHARED, fbm, toon, withOutline, setCount, TEX, sprite,
  skyTexture, moon, scene, camera, burst, puff, trail, disposeObj, sfx, randomDir,
} from '../core.js';
import { atmosphere, makeClouds, updateClouds } from './meadow.js';

export function createIce() {
  const group = new THREE.Group(); group.visible = false; moon.add(group);
  const OUTLINE = 0x1c2a52;
  const C = (h) => new THREE.Color(h);
  const PAL = {
    snow: C(0xf2f7fd), snowShade: C(0xcfe0f5), drift: C(0xbcd4f0), rock: C(0x7183ad),
    lake: C(0x92dcf4), lakeDeep: C(0x59b2e6), lakeLine: C(0xeafcff),
    crevDeep: C(0x0f2a63), crevWall: C(0x2f74c8), crevRim: C(0xbfeaff),
  };

  // ---------------- terrain: snowy hills and flat frozen lakes (kept away from the spawn point)
  function terrain(d) {
    const hills = fbm(d.x * 1.6 + 5.2, d.y * 1.6 - 1.3, d.z * 1.6 + 0.7, 4);
    const lakeN = fbm(d.x * 2.2 - 3.1, d.y * 2.2 + 6.4, d.z * 2.2 - 2.5, 3);
    const lake = smooth(0.08, 0.15, lakeN) * smooth(0.18, 0.4, d.angleTo(Y_AXIS));
    const drift = fbm(d.x * 5 + 1, d.y * 5 - 4, d.z * 5 + 9, 2);
    const land = 1 + hills * 0.03 + Math.max(0, drift) * 0.012;
    const flat = 1 + hills * 0.008 - 0.003;
    return { h: land + (flat - land) * lake, lake, hills, drift };
  }

  // ---------------- crevasses (cracks that have split open)
  const crevs = [];
  const shiftOf = (c, along) => c.hw * 0.45 * (Math.sin(along * 25 + c.ph1) * 0.6 + Math.sin(along * 61 + c.ph2) * 0.4);
  function local(c, d) {
    const along = Math.atan2(d.dot(c.t), d.dot(c.P));
    return { lat: Math.asin(clamp(d.dot(c.A), -1, 1)) - shiftOf(c, along), along };
  }
  const widthAt = (c, along) => c.hw * (0.3 + 0.7 * smooth(c.L, c.L - c.hw * 1.6, Math.abs(along)));
  function crevOffset(d) {
    let off = 0;
    for (const c of crevs) {
      if (c.open <= 0 || d.dot(c.P) < c.cosR) continue;
      const { lat, along } = local(c, d);
      if (Math.abs(along) > c.L) continue;
      const w = widthAt(c, along), x = Math.abs(lat) / w;
      if (x < 1) off = Math.min(off, -c.depth * Math.sqrt(1 - x * x) * c.open);
      else if (x < 1.6) off += c.depth * 0.08 * Math.sin(((x - 1) / 0.6) * Math.PI) * c.open;
    }
    return off;
  }
  const heightAt = (d) => terrain(d).h + crevOffset(d);
  function crevAt(d, pad = 0) { // > 0 when d is inside an open crevasse (with padding in radians)
    for (const c of crevs) {
      if (c.open < 0.3 || d.dot(c.P) < c.cosR) continue;
      const { lat, along } = local(c, d);
      if (Math.abs(along) < c.L - c.hw * 0.3 && Math.abs(lat) < widthAt(c, along) + pad) return c;
    }
    return null;
  }

  // ---------------- planet mesh
  let geo, basePos, baseCol, vDir;
  const uSunView = { value: V(0, 1, 0) };
  {
    let g = new THREE.IcosahedronGeometry(1, Q.detail + 10);
    g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
    const p = g.attributes.position, n = p.count, d = V(), c = new THREE.Color(), nrm = V();
    vDir = new Float32Array(n * 3); const info = [], ice = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      d.fromBufferAttribute(p, i).normalize(); vDir.set([d.x, d.y, d.z], i * 3);
      const t = terrain(d); info.push(t); p.setXYZ(i, d.x * t.h, d.y * t.h, d.z * t.h); ice[i] = t.lake;
    }
    g.computeVertexNormals();
    baseCol = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
      const t = info[i], slope = 1 - nrm.fromBufferAttribute(g.attributes.normal, i).dot(d);
      c.copy(PAL.snow).lerp(PAL.snowShade, smooth(0.0, -0.4, t.hills) * 0.7).lerp(PAL.drift, smooth(0.05, 0.3, t.drift) * 0.45);
      if (slope > 0.05) c.lerp(PAL.rock, smooth(0.05, 0.13, slope) * 0.85);
      if (t.lake > 0.01) {
        const streak = Math.abs(fbm(d.x * 14 + 2, d.y * 14, d.z * 14 - 6, 2));
        const ic = PAL.lake.clone().lerp(PAL.lakeDeep, smooth(-0.1, 0.25, fbm(d.x * 6, d.y * 6 + 3, d.z * 6, 2))).lerp(PAL.lakeLine, smooth(0.035, 0.0, streak) * 0.8);
        c.lerp(ic, smooth(0.3, 0.8, t.lake));
        if (t.lake > 0.05 && t.lake < 0.4) c.lerp(PAL.snow, 0.5);
      }
      baseCol.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(baseCol.slice(), 3));
    g.setAttribute('aIce', new THREE.BufferAttribute(ice, 1));
    basePos = p.array.slice(); geo = g;
    const m = toon(0xffffff, { vertexColors: true, rim: 0.3, rimColor: 0xd6f4ff });
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base(sh, r);
      sh.uniforms.uTime = uTime; sh.uniforms.uSunView = uSunView;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'attribute float aIce; varying float vIce; varying vec3 vP;\nvoid main() {')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vIce = aIce; vP = normalize(position);');
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', `varying float vIce; varying vec3 vP; uniform float uTime; uniform vec3 uSunView;
          float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
          void main() {`)
        .replace('#include <opaque_fragment>', `
          { vec3 hv = normalize(uSunView + normalize(vViewPosition));
            float ice = smoothstep(0.4, 0.9, vIce);
            float sp = pow(max(dot(normal, hv), 0.0), 140.0);
            float streaks = 0.5 + 0.5 * sin(dot(vP, vec3(90.0, 40.0, -70.0)) + sin(dot(vP, vec3(-30.0, 80.0, 20.0))) * 2.0);
            outgoingLight += vec3(0.9, 0.97, 1.0) * smoothstep(0.4, 0.55, sp * streaks) * 0.3 * ice;
            vec3 cell = floor(vP * 260.0); float hsh = hash3(cell);
            float tw = 0.5 + 0.5 * sin(uTime * (2.0 + hsh * 4.0) + hsh * 40.0);
            outgoingLight += vec3(0.85, 0.95, 1.0) * step(0.985, hsh) * tw * tw * (0.7 + ice * 0.6) * step(0.55, dot(normal, normalize(vViewPosition))); }
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'ice-ground-v1';
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true; withOutline(mesh, 0.0035, OUTLINE); group.add(mesh);
    group.add(atmosphere(0xd2fbff, 0x6fd6c4, 0.18));
  }
  function crevColor(i, c, d, out) {
    const { lat, along } = local(c, d);
    if (Math.abs(along) > c.L + c.hw) return false;
    const x = Math.abs(lat) / widthAt(c, Math.min(Math.abs(along), c.L));
    if (x > 1.45) return false;
    const k = c.open;
    const tgt = x < 0.55 ? PAL.crevDeep : x < 1.0 ? PAL.crevWall.clone().lerp(PAL.crevDeep, smooth(1.0, 0.55, x)) : PAL.crevRim;
    out.lerp(tgt, (x < 1.0 ? 1 : smooth(1.45, 1.0, x) * 0.8) * k);
    return true;
  }
  const _d = V(), _c = new THREE.Color();
  function refreshRegion(verts) {
    const p = geo.attributes.position, col = geo.attributes.color;
    for (const i of verts) {
      _d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
      const h = heightAt(_d); p.setXYZ(i, _d.x * h, _d.y * h, _d.z * h);
      _c.setRGB(baseCol[i * 3], baseCol[i * 3 + 1], baseCol[i * 3 + 2]);
      for (const c of crevs) if (c.open > 0 && _d.dot(c.P) > c.cosR) crevColor(i, c, _d, _c);
      col.setXYZ(i, _c.r, _c.g, _c.b);
    }
    p.needsUpdate = true; col.needsUpdate = true; geo.computeVertexNormals();
  }
  function regionOf(c) {
    const out = [];
    for (let i = 0, n = vDir.length / 3; i < n; i++) if (vDir[i * 3] * c.P.x + vDir[i * 3 + 1] * c.P.y + vDir[i * 3 + 2] * c.P.z > c.cosR) out.push(i);
    return out;
  }

  // ---------------- scenery
  function surfaceMatrix(d, scale, sink = 0) {
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.random() * 6.283));
    return new THREE.Matrix4().compose(d.clone().multiplyScalar(heightAt(d) - sink), q, V(scale, scale, scale));
  }
  const onSurface = (obj, d, sink = 0) => { obj.position.copy(d).multiplyScalar(heightAt(d) - sink); obj.quaternion.setFromUnitVectors(Y_AXIS, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, rand(0, 6.28))); group.add(obj); return obj; };
  const landSpot = (minAng = 0.22) => { for (let k = 0; k < 400; k++) { const d = randomDir(); if (d.angleTo(Y_AXIS) < minAng) continue; const t = terrain(d); if (t.lake < 0.02 && t.hills > -0.35) return d; } return randomDir(); };
  const scatter = []; // { meshes, dirs } for hiding things that fall into a crevasse
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
  const colored = (g, col) => { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); const c = C(col), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };

  // snowy pines
  {
    const parts = [];
    const trunk = colored(new THREE.CylinderGeometry(0.22, 0.3, 1.4, 6).translate(0, 0.7, 0), 0x7a5544); parts.push(trunk);
    for (const [y, r, h] of [[1.8, 1.55, 2.2], [2.9, 1.2, 1.9], [3.9, 0.85, 1.6]]) {
      parts.push(colored(new THREE.ConeGeometry(r, h, 8).translate(0, y, 0), 0x2f7d66));
      parts.push(colored(new THREE.ConeGeometry(r * 0.56, h * 0.52, 8).translate(0, y + h * 0.25 + 0.03, 0), 0xf7fbff));
      parts.push(colored(new THREE.TorusGeometry(r * 0.86, 0.12, 4, 10).rotateX(Math.PI / 2).translate(0, y - h * 0.48, 0), 0xeaf4ff));
    }
    const pg = mergeGeometries(parts);
    const n = 60, mesh = withOutline(new THREE.InstancedMesh(pg, toon(0xffffff, { vertexColors: true, rim: 0.35, rimColor: 0xe8f6ff }), n), 0.07, OUTLINE);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    const dirs = new Float32Array(n * 3); let i = 0;
    while (i < n) {
      // pines grow in little groves
      const c = landSpot(), k = Math.min(n - i, 2 + ((Math.random() * 4) | 0));
      for (let j = 0; j < k; j++) { const d = c.clone().applyAxisAngle(randomDir(), rand(0, 0.06)).normalize(); if (terrain(d).lake > 0.02) continue; mesh.setMatrixAt(i, surfaceMatrix(d, W * rand(1.2, 1.9), 0.002)); dirs.set([d.x, d.y, d.z], i * 3); i++; }
    }
    setCount(mesh, i); group.add(mesh); scatter.push({ meshes: [mesh], dirs });
  }
  // glowing ice crystals
  {
    const parts = [[0, 1.3, 0, 0.55, 2.6, 0, 0], [0.6, 0.8, 0.2, 0.38, 1.7, 0.5, 0.2], [-0.55, 0.75, -0.15, 0.4, 1.6, -0.45, -0.1], [0.1, 0.6, -0.6, 0.3, 1.2, 0.1, -0.5]].map(([x, y, z, r, h, rz, rx]) => {
      const o = new THREE.OctahedronGeometry(1, 0); o.scale(r, h / 2, r); o.rotateZ(rz); o.rotateX(rx); o.translate(x, y, z); o.deleteAttribute('uv'); return o;
    });
    const cg = mergeGeometries(parts);
    const n = 26, mesh = withOutline(new THREE.InstancedMesh(cg, toon(0xa6ecff, { emissive: 0x3aa6ff, emissiveIntensity: 0.55, rim: 1.1, rimColor: 0xffffff }), n), 0.05, OUTLINE);
    mesh.castShadow = true; mesh.frustumCulled = false;
    const dirs = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const d = randomDir(); mesh.setMatrixAt(i, surfaceMatrix(d, W * rand(1.2, 2.1), 0.003)); dirs.set([d.x, d.y, d.z], i * 3); }
    group.add(mesh); scatter.push({ meshes: [mesh], dirs });
  }
  // rocks poking out of the snow
  {
    const rg = colored(new THREE.DodecahedronGeometry(1, 0).scale(1.3, 0.8, 1.1), 0x7183ad);
    const cap = colored(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2.6).scale(1.2, 0.55, 1.0).translate(0, 0.38, 0), 0xf7fbff);
    const n = 34, mesh = withOutline(new THREE.InstancedMesh(mergeGeometries([rg, cap]), toon(0xffffff, { vertexColors: true, rim: 0.3 }), n), 0.06, OUTLINE);
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
    const dirs = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const d = landSpot(0.12); mesh.setMatrixAt(i, surfaceMatrix(d, W * rand(0.6, 1.5), 0.004)); dirs.set([d.x, d.y, d.z], i * 3); }
    group.add(mesh); scatter.push({ meshes: [mesh], dirs });
  }
  // igloos and snowmen
  const props = [];
  const snowMat = toon(0xf7fbff, { rim: 0.35, rimColor: 0xd6f4ff }), lineMat = toon(0xc9dcf3), darkMat = toon(0x1c2a52), carrotMat = toon(0xff8a3c), scarfMat = toon(0xe8453c), coalMat = toon(0x2a2f45);
  function igloo() {
    const g = new THREE.Group();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.5, 22, 11, 0, Math.PI * 2, 0, Math.PI / 2), snowMat); dome.castShadow = dome.receiveShadow = true; withOutline(dome, 0.05, OUTLINE); g.add(dome);
    for (const y of [0.45, 0.9, 1.25]) { const r = Math.sqrt(1.5 * 1.5 - y * y) + 0.01; const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 4, 32), lineMat); ring.rotation.x = Math.PI / 2; ring.position.y = y; g.add(ring); }
    const tunnel = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.1, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), snowMat);
    tunnel.position.set(0, 0, 1.45); tunnel.castShadow = true; withOutline(tunnel, 0.04, OUTLINE); g.add(tunnel);
    const door = new THREE.Mesh(new THREE.CircleGeometry(0.45, 16, 0, Math.PI), darkMat); door.position.set(0, 0.02, 2.01); g.add(door);
    return g;
  }
  function snowman() {
    const g = new THREE.Group();
    for (const [r, y] of [[0.85, 0.75], [0.62, 1.9], [0.45, 2.75]]) { const s = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), snowMat); s.position.y = y; s.castShadow = true; withOutline(s, 0.04, OUTLINE); g.add(s); }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.5, 8).rotateX(Math.PI / 2), carrotMat); nose.position.set(0, 2.72, 0.62); g.add(nose);
    for (const x of [-0.16, 0.16]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), coalMat); e.position.set(x, 2.88, 0.38); g.add(e); }
    const sc = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.11, 6, 16), scarfMat); sc.rotation.x = Math.PI / 2; sc.position.y = 2.35; g.add(sc);
    return g;
  }
  for (let i = 0; i < 6; i++) { const d = landSpot(); const o = onSurface(igloo(), d, 0.003); o.scale.setScalar(W * 1.5); props.push({ obj: o, d }); }
  for (let i = 0; i < 5; i++) { const d = landSpot(); const o = onSurface(snowman(), d, 0.002); o.scale.setScalar(W * 1.1); props.push({ obj: o, d }); }

  // twinkling sparkles on the snow
  const glints = [];
  for (let i = 0; i < 60; i++) { const d = randomDir(), s = sprite(TEX.pearl, rand(0.006, 0.013), 0); s.position.copy(d).multiplyScalar(heightAt(d) + 0.004); group.add(s); glints.push({ s, ph: rand(0, 6), sp: rand(1.5, 3.5) }); }
  const clouds = makeClouds(group, TEX.cloudDay, 0xe4eeff, 6);

  // aurora curtains around the planet
  const auroraMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime },
    vertexShader: `varying vec2 vUv; varying float vFace; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vec3 n = normalize(normalMatrix * normal); vFace = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv; varying float vFace;
      void main(){ float y = vUv.y; vec3 col = mix(vec3(0.25, 1.0, 0.65), vec3(1.0, 0.45, 0.85), smoothstep(0.35, 1.0, y));
        float rays = 0.75 + 0.25 * sin(vUv.x * 70.0 + uTime * 1.2 + sin(vUv.x * 13.0 - uTime * 0.5) * 3.0);
        float a = smoothstep(0.0, 0.12, y) * pow(1.0 - y, 1.6) * rays * smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        a *= smoothstep(0.15, 0.6, vFace) * (0.75 + 0.25 * sin(uTime * 0.6 + vUv.x * 9.0));
        gl_FragColor = vec4(col * a * 0.75, 1.0); }`,
  });
  SHARED.add(auroraMat);
  const auroras = [];
  for (let k = 0; k < 3; k++) {
    const axis = randomDir(), start = randomDir().cross(axis).normalize(), span = rand(1.6, 2.4), segs = 120, pos = [], uv = [], idx = [];
    const ph = rand(0, 6);
    for (let i = 0; i <= segs; i++) {
      const u = i / segs, d = start.clone().applyAxisAngle(axis, u * span);
      d.applyAxisAngle(V().crossVectors(axis, d).normalize(), Math.sin(u * 9 + ph) * 0.06 + Math.sin(u * 23 + ph * 2) * 0.02).normalize();
      for (const [r, v] of [[1.05, 0], [1.32, 1]]) { pos.push(d.x * r, d.y * r, d.z * r); uv.push(u, v); }
    }
    for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, auroraMat); m.renderOrder = 3; m.frustumCulled = false; group.add(m); auroras.push({ m, axis, sp: rand(0.01, 0.025) * (k % 2 ? -1 : 1) });
  }

  // gentle snowfall, drifting in front of the camera
  const SNOW_N = Q.bloom ? 220 : 140;
  const snowPts = new Float32Array(SNOW_N * 3), snowV = [];
  for (let i = 0; i < SNOW_N; i++) { const z = -rand(30, 120); snowPts.set([rand(-1, 1) * -z * 0.8, rand(-1, 1) * -z * 0.5, z], i * 3); snowV.push(rand(0.6, 1.4)); }
  const snowGeo = new THREE.BufferGeometry(); snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPts, 3));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ map: TEX.foam, size: 0.55, transparent: true, opacity: 0.7, depthWrite: false }));
  snow.frustumCulled = false; snow.visible = false; camera.add(snow);

  // ---------------- penguin on a sled
  function makePenguin() {
    const g = new THREE.Group();
    const add = (parent, mesh, o = 0.05) => { mesh.castShadow = true; if (o) withOutline(mesh, o, OUTLINE); parent.add(mesh); return mesh; };
    const red = toon(0xe8453c, { rim: 0.5 }), wood = toon(0xd9a066), gold = toon(0xffd166, { rim: 0.6 });
    const navy = toon(0x22305a, { rim: 0.6, rimColor: 0xbfe8ff }), white = toon(0xffffff, { rim: 0.3 }), orange = toon(0xff9a3c), black = new THREE.MeshBasicMaterial({ color: 0x111522 });
    add(g, new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.24, 2.5, 3, 0.1), red)).position.y = 0.42;
    for (const z of [-0.7, 0, 0.7]) add(g, new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.08, 0.5, 2, 0.03), wood), 0).position.set(0, 0.57, z);
    for (const x of [-0.62, 0.62]) {
      const curve = new THREE.CatmullRomCurve3([V(x, 0.08, -1.35), V(x, 0.06, 0.8), V(x, 0.28, 1.45), V(x, 0.62, 1.3)]);
      add(g, new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.07, 6), gold), 0.03);
      for (const z of [-0.8, 0.4]) add(g, new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.32, 6), gold), 0).position.set(x, 0.22, z);
    }
    const pg = new THREE.Group(); pg.position.set(0, 0.55, -0.3); g.add(pg);
    const torso = add(pg, new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 14), navy)); torso.scale.set(1, 1.2, 0.95); torso.position.y = 0.72;
    const belly = add(pg, new THREE.Mesh(new THREE.SphereGeometry(0.5, 18, 12), white), 0); belly.scale.set(0.88, 1.1, 0.62); belly.position.set(0, 0.66, 0.3);
    const head = new THREE.Group(); head.position.set(0, 1.5, 0.04); pg.add(head);
    add(head, new THREE.Mesh(new THREE.SphereGeometry(0.43, 20, 14), navy));
    const face = add(head, new THREE.Mesh(new THREE.SphereGeometry(0.33, 16, 12), white), 0); face.scale.set(1, 0.9, 0.6); face.position.set(0, -0.03, 0.24);
    for (const x of [-0.13, 0.13]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), black); e.position.set(x, 0.08, 0.38); head.add(e);
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff })); s.position.set(x + 0.02, 0.11, 0.44); head.add(s);
    }
    const beak = add(head, new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.32, 8).rotateX(Math.PI / 2), orange), 0.025); beak.position.set(0, -0.04, 0.5);
    const scarf = add(pg, new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.11, 8, 18), toon(0x46d6d2, { rim: 0.4 })), 0.03); scarf.rotation.x = Math.PI / 2; scarf.position.y = 1.18;
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.2, 7, 1).translate(0.35, 0, 0), toon(0x46d6d2, { side: THREE.DoubleSide }));
    tail.position.set(0.15, 1.15, -0.35); tail.rotation.y = Math.PI / 2 + 0.4; pg.add(tail);
    const flippers = [];
    for (const s of [-1, 1]) {
      const f = add(pg, new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), navy), 0.04); f.scale.set(0.35, 1, 0.6); f.position.set(s * 0.62, 0.85, 0.05); f.rotation.z = s * 0.6; flippers.push(f);
    }
    for (const x of [-0.22, 0.22]) { const ft = add(g, new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 6), orange), 0.03); ft.scale.set(1, 0.4, 1.4); ft.position.set(x, 0.66, 0.55); }
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 6.5), new THREE.MeshBasicMaterial({ map: TEX.beam, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.45 }));
    beam.rotation.x = -Math.PI / 2; beam.position.set(0, 0.1, 4.6); g.add(beam);
    g.userData = { pg, head, flippers, tail };
    return g;
  }
  const player = makePenguin();

  // ---------------- hazards: ice cracks
  const cracks = [];
  const bandMat = new THREE.MeshBasicMaterial({ color: 0xe0302a, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide });
  const crackMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.25, 0.2).multiplyScalar(1.25), transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const iceMats = [0xffffff, 0xcfefff, 0x8fd6f2, 0x5bb3e6].map((c) => toon(c, { rim: 0.8, rimColor: 0xffffff }));
  const deathMats = [0xe8453c, 0x22305a, 0xffffff, 0xff9a3c, 0xffd166].map((c) => toon(c));
  [bandMat, crackMat, ...iceMats, ...deathMats].forEach((x) => SHARED.add(x));
  // ribbon along the crack: lateral from l0 to l1 (radians, relative to the jagged centre line), along from 0 towards s*L
  function ribbon(c, l0, l1, sgn, lift, segs = 40) {
    const pos = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const along = sgn * c.L * (i / segs), sh = shiftOf(c, along), wk = widthAt(c, along) / c.hw;
      for (const l of [l0 * wk, l1 * wk]) {
        const d = c.P.clone().applyAxisAngle(c.A, along); const tt = V().crossVectors(c.A, d).normalize();
        d.applyAxisAngle(tt, -(sh + l)).normalize(); // positive lat is toward A
        d.multiplyScalar(heightAt(d) + lift); pos.push(d.x, d.y, d.z);
      }
    }
    for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
  }
  function spawnHazard() {
    const { up, fwd, R } = G;
    const P = up.clone();
    if (Math.random() < 0.6) {
      P.applyAxisAngle(V().crossVectors(up, fwd).normalize(), (CFG.speed * CFG.warnTime * rand(0.45, 1.05)) / R);
      P.applyAxisAngle(fwd, rand(-8, 8) / R);
    } else P.applyAxisAngle(V().randomDirection().cross(up).normalize(), rand(0.15, 0.9));
    P.normalize();
    const t = V().randomDirection(); t.addScaledVector(P, -t.dot(P)).normalize();
    const A = V().crossVectors(P, t).normalize();
    const c = { P, t, A, L: rand(20, 27) / R, hw: 3.3 / R, depth: 2.6 / R, ph1: rand(0, 6), ph2: rand(0, 6), open: 0, age: 0 };
    c.cosR = Math.cos(c.L + c.hw * 3);
    const warn = new THREE.Group();
    for (const s of [-1, 1]) warn.add(new THREE.Mesh(ribbon(c, -1.15, 1.15, s, 0.0045), bandMat));
    const lines = [];
    for (const s of [-1, 1]) { const m = new THREE.Mesh(ribbon(c, -0.09, 0.09, s, 0.0055, 60), crackMat); m.geometry.setDrawRange(0, 0); warn.add(m); lines.push(m); }
    warn.children.forEach((m) => (m.renderOrder = 2));
    group.add(warn);
    cracks.push({ c, warn, lines, t: 0 });
    sfx.warn();
  }
  const ptOnCrack = (c, along, lat = 0) => {
    const d = c.P.clone().applyAxisAngle(c.A, along); const tt = V().crossVectors(c.A, d).normalize();
    return d.applyAxisAngle(tt, -(shiftOf(c, along) + lat)).normalize();
  };
  function split(k) {
    const { c, warn } = k;
    disposeObj(warn);
    const playing = G.state === 'playing';
    const { lat, along } = local(c, G.up);
    const hit = Math.abs(along) < c.L - c.hw * 0.2 && Math.abs(lat) < widthAt(c, along) + 1.0 / G.R;
    c.verts = regionOf(c); c.opening = true;
    crevs.push(c);
    for (let i = 0; i < 6; i++) {
      const d = ptOnCrack(c, ((i + 0.5) / 6 - 0.5) * 2 * c.L * 0.9), p = d.clone().multiplyScalar(G.Rshown * terrain(d).h);
      burst(p, d, 4, iceMats, { tex: TEX.foam, puffTint: 0xe8f4ff, flash: false, chunkScale: 0.8, ring: false, puffs: 2 });
    }
    // anything standing on the crack falls in
    const cosA = Math.cos(c.L + c.hw);
    for (const s of scatter) {
      const d = s.dirs; let changed = false;
      for (let i = 0, n = s.meshes[0].count; i < n; i++) {
        _d.set(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]); if (_d.dot(c.P) < cosA) continue;
        const l = local(c, _d); if (Math.abs(l.along) < c.L && Math.abs(l.lat) < widthAt(c, l.along) * 1.3) { s.meshes.forEach((m) => m.setMatrixAt(i, ZERO_M)); changed = true; }
      }
      if (changed) s.meshes.forEach((m) => (m.instanceMatrix.needsUpdate = true));
    }
    for (const p of props) { const l = local(c, p.d); if (p.obj.visible && Math.abs(l.along) < c.L && Math.abs(l.lat) < widthAt(c, l.along) * 1.6) p.obj.visible = false; }
    if (playing) {
      sfx.crack(); G.shake = Math.max(G.shake, 0.6);
      G.hooks.shrink();
      if (hit) G.hooks.hit('FELL INTO A CREVASSE');
    }
    if (crevs.filter((x) => !x.closing).length > 6) crevs.find((x) => !x.closing).closing = true;
  }

  // ---------------- pickups: fish
  const fishMat = toon(0xff9a3c, { rim: 0.8, rimColor: 0xfff2c0 }), finMat = toon(0xffd166), bellyMat = toon(0xfff1d6);
  const fishBody = new THREE.SphereGeometry(0.6, 18, 12), fishTail = new THREE.ConeGeometry(0.42, 0.6, 4).rotateX(-Math.PI / 2);
  [fishMat, finMat, bellyMat, fishBody, fishTail].forEach((x) => SHARED.add(x));
  function makePickup() {
    const g = new THREE.Group(), spin = new THREE.Group(), flop = new THREE.Group(); spin.add(flop);
    const b = new THREE.Mesh(fishBody, fishMat); b.scale.set(0.5, 0.75, 1.15); b.castShadow = true; withOutline(b, 0.04, OUTLINE); flop.add(b);
    const bl = new THREE.Mesh(fishBody, bellyMat); bl.scale.set(0.42, 0.45, 0.95); bl.position.y = -0.18; flop.add(bl);
    const tl = new THREE.Mesh(fishTail, finMat); tl.scale.set(0.3, 1, 1); tl.position.z = -0.95; withOutline(tl, 0.03, OUTLINE); flop.add(tl);
    const fin = new THREE.Mesh(fishTail, finMat); fin.scale.set(0.15, 0.6, 0.6); fin.rotation.x = Math.PI / 2 + 0.3; fin.position.set(0, 0.45, -0.1); flop.add(fin);
    for (const x of [-0.24, 0.24]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0x111522 })); e.position.set(x, 0.12, 0.45); flop.add(e); }
    flop.position.y = 1.0;
    const gl = sprite(TEX.pearl, 3.6, 0.75); gl.position.y = 1.0;
    g.add(spin, gl); g.scale.setScalar(2.3);
    g.userData.spin = spin; g.userData.flop = flop;
    return g;
  }
  function animPickup(ud, t) { ud.flop.rotation.z = Math.sin(t * 7) * 0.25; ud.flop.rotation.x = Math.sin(t * 3.5) * 0.15; }

  // ---------------- per-frame
  let sprayTimer = 0;
  function update(dt, { playing, speed, camUp }) {
    const { up, fwd } = G, T = uTime.value;
    uSunView.value.copy(uSunDir.value).transformDirection(camera.matrixWorldInverse);
    snow.visible = true;
    // penguin
    const ud = player.userData;
    ud.pg.position.y = 0.55 + Math.abs(Math.sin(T * 9)) * 0.05;
    ud.pg.rotation.z = -G.steerVis * 0.22;
    ud.head.rotation.y = -G.steerVis * 0.35 + Math.sin(T * 1.3) * 0.1;
    ud.flippers.forEach((f, i) => { const s = i ? 1 : -1; f.rotation.z = s * (0.6 + Math.sin(T * 13 + i) * 0.12 + (s * G.steerVis > 0 ? 0.35 : 0)); });
    const fp = ud.tail.geometry.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(T * 14 - x * 9) * 0.12 * x); }
    fp.needsUpdate = true;
    const onIce = terrain(up).lake > 0.5;
    const skid = G.mv ? 1 - Math.max(0, G.mv.dot(fwd)) : 0;
    if (speed > 0 && player.visible) {
      sprayTimer -= dt;
      if (sprayTimer <= 0) {
        sprayTimer = onIce ? 0.03 : 0.045;
        for (const s of [-1, 1]) trail(V(s * 0.62, 0.2, -1.4).applyQuaternion(G.playerRoot.quaternion).add(G.playerRoot.position), up, TEX.foam, onIce ? [0.5, 0.9] : [0.9, 1.6], onIce ? 0.5 : 0.8, onIce ? 0.6 + skid * 6 : 1.4);
        if (onIce && Math.random() < 0.5) trail(G.playerRoot.position.clone().addScaledVector(up, 0.6), up, TEX.pearl, [0.6, 1.2], 0.4, 2);
      }
    }
    // scenery life
    for (const gl of glints) gl.s.material.opacity = Math.max(0, Math.sin(T * gl.sp + gl.ph)) ** 6 * 0.9;
    for (const a of auroras) a.m.rotateOnAxis(a.axis, a.sp * dt);
    updateClouds(clouds, dt, camUp);
    const p = snowGeo.attributes.position.array, vH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    for (let i = 0; i < SNOW_N; i++) {
      const z = p[i * 3 + 2], hh = -z * vH * 1.1, hw = hh * camera.aspect;
      p[i * 3] += (Math.sin(T * 0.7 + i) * 2 + 3) * snowV[i] * dt; p[i * 3 + 1] -= 5 * snowV[i] * dt;
      if (p[i * 3 + 1] < -hh) p[i * 3 + 1] += 2 * hh; if (p[i * 3] > hw) p[i * 3] -= 2 * hw;
    }
    snowGeo.attributes.position.needsUpdate = true;

    // cracks: the glowing line races out from the middle, then the ice splits
    for (let i = cracks.length - 1; i >= 0; i--) {
      const k = cracks[i];
      k.t += dt / CFG.warnTime;
      bandMat.opacity = 0.3 + 0.12 * Math.sin(T * 10);
      const grow = Math.min(1, k.t * 1.6);
      for (const m of k.lines) m.geometry.setDrawRange(0, Math.floor(grow * 60) * 6);
      if (Math.random() < dt * 14 && grow < 1) { const d = ptOnCrack(k.c, (Math.random() < 0.5 ? -1 : 1) * grow * k.c.L); trail(d.clone().multiplyScalar(G.Rshown * heightAt(d)), d, TEX.foam, [0.6, 1.2], 0.5, 2.5); }
      if (k.t >= 1) { cracks.splice(i, 1); split(k); }
    }
    // crevasses open fast, stay for a while, then freeze over again
    for (let i = crevs.length - 1; i >= 0; i--) {
      const c = crevs[i];
      c.age += dt;
      if (c.age > 30) c.closing = true;
      if (c.opening) { c.open = Math.min(1, c.open + dt * 4); if (c.open >= 1) c.opening = false; refreshRegion(c.verts); }
      else if (c.closing) {
        c.open = Math.max(0, c.open - dt * 0.8); refreshRegion(c.verts);
        if (c.open <= 0) { crevs.splice(i, 1); refreshRegion(c.verts); }
      }
    }
    // crevasses are solid: slide along the edge instead of falling in
    if (playing) {
      const c = crevAt(up, 1.4 / G.R);
      if (c && !c.opening) {
        const { lat, along } = local(c, up), side = lat >= 0 ? 1 : -1;
        const target = side * (widthAt(c, along) + 1.45 / G.R);
        up.addScaledVector(c.A, target - lat).normalize();
        const n = c.A.clone().multiplyScalar(side); n.addScaledVector(up, -n.dot(up)).normalize();
        for (const v of [fwd, G.mv]) if (v && v.dot(n) < 0) { v.addScaledVector(n, -2 * v.dot(n)); v.addScaledVector(up, -v.dot(up)).normalize(); }
        if (G.slowTimer <= 0) sfx.bump();
        G.slowTimer = 0.35;
      }
    }
  }

  function reset() {
    for (const k of cracks) disposeObj(k.warn);
    cracks.length = 0;
    if (crevs.length) {
      crevs.length = 0;
      geo.attributes.position.array.set(basePos); geo.attributes.color.array.set(baseCol);
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.computeVertexNormals();
    }
    restoreScatter();
    for (const p of props) p.obj.visible = true;
    snow.visible = false;
  }
  const scatterBase = scatter.map((s) => s.meshes.map((m) => m.instanceMatrix.array.slice()));
  function restoreScatter() { scatter.forEach((s, j) => s.meshes.forEach((m, k) => { m.instanceMatrix.array.set(scatterBase[j][k]); m.instanceMatrix.needsUpdate = true; })); }

  return {
    key: 'ice', name: 'Ice World', radiusLabel: 'ICE RADIUS', crumbleReason: 'THE ICE SHATTERED',
    group, heightAt, player, playerScale: 3.4, makePickup, animPickup, pickupGlow: TEX.pearl,
    pickupIcon: '><>', pickupColor: '#ffb066',
    isBlocked: (d) => !!crevAt(d, 3 / G.R),
    slideAt: (d) => (terrain(d).lake > 0.5 ? 1.5 : 0),
    spawn: { base: 2.3, min: 0.95, ramp: 0.012, maxActive: 2 },
    sky: skyTexture([[0, '#081232'], [0.45, '#173a6a'], [0.8, '#2f7f96'], [1, '#9fe8d0']]),
    bodyBg: 'linear-gradient(#081232,#2f7f96)',
    light: { ambient: [0xaec3f5, 0.78], sun: [0xfff1dc, 2.15], bloom: 0.25, stars: 1.0 },
    spawnHazard, update, reset, hazardCount: () => cracks.length, cracks, crevs,
    deathBurst(pos, n) {
      burst(pos, G.up.clone(), n, deathMats, { tex: TEX.foam, puffTint: 0xffffff, flash: false, chunkScale: 0.8 });
      burst(pos, G.up.clone(), 10, iceMats, { tex: TEX.foam, puffTint: 0xffffff, flash: false, chunkScale: 0.7 });
    },
  };
}
