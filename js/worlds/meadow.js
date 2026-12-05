// Meadow Moon: grassy low-gravity moon, rover, comets and craters.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  CFG, W, Q, G, V, rand, smooth, Y_AXIS, uTime, uSunDir, SHARED, fbm, toon, withOutline, setCount, TEX, sprite,
  skyTexture, moon, scene, surfacePoint, surfaceBand, burst, puff, trail, disposeObj, sfx, randomDir,
} from '../core.js';

export function createMeadow() {
  const group = new THREE.Group(); group.visible = false; moon.add(group);
  const PAL = {
    grassA: new THREE.Color(0x7cc95b), grassB: new THREE.Color(0xb8e07a), grassDeep: new THREE.Color(0x3f8f55),
    rockTop: new THREE.Color(0xf6dfb4), rockBand: new THREE.Color(0xeaa36d), cliff: new THREE.Color(0xc86f4f),
    scorch: new THREE.Color(0x4a2c3c), ember: new THREE.Color(0x8a3b3b), dirt: new THREE.Color(0xd9a57a),
  };

  // ---------------- terrain
  function terrain(d) {
    const hills = fbm(d.x * 1.8 + 3.1, d.y * 1.8, d.z * 1.8 - 2.2, 4);
    const mesaN = fbm(d.x * 2.6 - 7.3, d.y * 2.6 + 1.7, d.z * 2.6 + 4.4, 3);
    const mesa = smooth(0.16, 0.24, mesaN);
    const meadow = fbm(d.x * 4 + 11, d.y * 4 - 5, d.z * 4 + 2, 2);
    return { h: 1 + hills * 0.032 + mesa * 0.022, mesa, meadow, hills };
  }
  const craterList = [];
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

  // ---------------- moon mesh
  let moonGeo, basePos, baseCol, vDir;
  {
    let g = new THREE.IcosahedronGeometry(1, Q.detail);
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    g = mergeVertices(g);
    const p = g.attributes.position, n = p.count;
    vDir = new Float32Array(n * 3);
    const d = V(), c = new THREE.Color(), nrm = V(), info = [];
    for (let i = 0; i < n; i++) {
      d.fromBufferAttribute(p, i).normalize(); vDir.set([d.x, d.y, d.z], i * 3);
      const t = terrain(d); info.push(t); p.setXYZ(i, d.x * t.h, d.y * t.h, d.z * t.h);
    }
    g.computeVertexNormals();
    baseCol = new Float32Array(n * 3);
    const top = new THREE.Color();
    for (let i = 0; i < n; i++) {
      d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
      const t = info[i];
      const slope = 1 - nrm.fromBufferAttribute(g.attributes.normal, i).dot(d);
      c.copy(PAL.grassA).lerp(PAL.grassB, smooth(-0.1, 0.35, t.meadow)).lerp(PAL.grassDeep, smooth(0.05, -0.35, t.hills) * 0.6);
      if (t.mesa > 0.01) {
        const strata = Math.sin(t.h * 1400 + t.meadow * 3) > 0 ? PAL.rockBand : PAL.cliff;
        top.copy(PAL.rockTop).lerp(PAL.rockBand, smooth(0.1, 0.5, fbm(d.x * 30, d.y * 30, d.z * 30, 2)) * 0.5);
        const wall = smooth(0.0, 0.25, t.mesa) * (1 - smooth(0.75, 0.95, t.mesa));
        c.lerp(top, smooth(0.5, 0.9, t.mesa)); c.lerp(strata, wall * 0.95);
      }
      if (slope > 0.06) c.lerp(PAL.cliff, smooth(0.06, 0.16, slope) * 0.8);
      baseCol.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(baseCol.slice(), 3));
    basePos = p.array.slice(); moonGeo = g;
    const mesh = new THREE.Mesh(g, toon(0xffffff, { vertexColors: true, rim: 0.28 }));
    mesh.receiveShadow = true; withOutline(mesh, 0.0035); group.add(mesh);
    group.add(atmosphere(0xffb88a, 0xc58cff, 0.5));
  }

  // ---------------- scatter
  function surfaceMatrix(d, scale, sink = 0) {
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.random() * 6.283));
    return new THREE.Matrix4().compose(d.clone().multiplyScalar(heightAt(d) - sink), q, V(scale, scale, scale));
  }
  const scatter = [];
  const registerScatter = (meshes, dirs) => scatter.push({ meshes, dirs, base: meshes.map((m) => m.instanceMatrix.array.slice()) });
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
  {
    const blade = new THREE.PlaneGeometry(0.34, 1.6, 1, 4); blade.translate(0, 0.8, 0);
    const bp = blade.attributes.position;
    for (let i = 0; i < bp.count; i++) { const y = bp.getY(i) / 1.6; bp.setX(i, bp.getX(i) * (1 - y * 0.92)); bp.setZ(i, y * y * 0.25); }
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { uTime, uSun: uSunDir },
      vertexShader: `uniform float uTime; uniform vec3 uSun; varying float vH; varying float vL; varying vec3 vCol;
        void main(){ vH = uv.y; vec4 wp = instanceMatrix * vec4(position, 1.0); vec3 base = (instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz; vec3 n = normalize(base);
          float w = sin(uTime*1.9 + base.x*37.0 + base.z*23.0)*0.6 + sin(uTime*3.1 + base.y*51.0)*0.3;
          vec3 t = normalize(cross(n, vec3(0.37, 0.81, 0.45))); wp.xyz += t * w * vH * vH * 0.0042;
          vL = dot(n, uSun); vCol = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * wp; }`,
      fragmentShader: `varying float vH; varying float vL; varying vec3 vCol;
        void main(){ float band = vL > 0.12 ? 1.0 : (vL > -0.25 ? 0.8 : 0.62); vec3 c = mix(vCol*0.55, vCol*1.06, smoothstep(0.0, 1.0, vH));
          c = mix(c, vec3(1.0, 0.97, 0.78), smoothstep(0.75, 1.0, vH) * 0.35 * step(0.12, vL)); gl_FragColor = vec4(c * band, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.InstancedMesh(blade, mat, Q.grass); mesh.frustumCulled = false;
    const dirs = new Float32Array(Q.grass * 3), col = new THREE.Color(); let placed = 0, guard = 0;
    while (placed < Q.grass && guard++ < Q.grass * 8) {
      const d = randomDir(); const t = terrain(d); if (t.mesa > 0.1) continue;
      mesh.setMatrixAt(placed, surfaceMatrix(d, W * rand(0.75, 1.35), 0.0015));
      col.copy(PAL.grassA).lerp(PAL.grassB, smooth(-0.1, 0.35, t.meadow) * 0.8 + Math.random() * 0.2).multiplyScalar(rand(0.85, 1.1));
      mesh.setColorAt(placed, col); dirs.set([d.x, d.y, d.z], placed * 3); placed++;
    }
    setCount(mesh, placed); group.add(mesh); registerScatter([mesh], dirs);
  }
  function roundTree() {
    const trunk = new THREE.CylinderGeometry(0.28, 0.42, 2.4, 7); trunk.translate(0, 1.2, 0);
    const parts = [[0, 3.2, 0, 1.6], [0.9, 2.7, 0.3, 1.1], [-0.8, 2.8, -0.2, 1.15], [0.1, 4.2, -0.1, 1.1]].map(([x, y, z, r]) => { const s = new THREE.IcosahedronGeometry(r, 2); s.translate(x, y, z); s.deleteAttribute('uv'); return s; });
    return { trunk, leaves: mergeGeometries(parts) };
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
    setCount(trunk, i); setCount(leaves, i); group.add(trunk, leaves); registerScatter([trunk, leaves], dirs);
  }
  {
    const n = 46, geo = new THREE.DodecahedronGeometry(1, 0); geo.scale(1.3, 0.8, 1.1);
    const rocks = withOutline(new THREE.InstancedMesh(geo, toon(0xe9cfae, { rim: 0.3 }), n), 0.06);
    rocks.castShadow = rocks.receiveShadow = true; rocks.frustumCulled = false;
    const dirs = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const d = randomDir(); rocks.setMatrixAt(i, surfaceMatrix(d, W * rand(0.6, 1.6), 0.004)); dirs.set([d.x, d.y, d.z], i * 3); }
    group.add(rocks); registerScatter([rocks], dirs);
  }
  {
    const n = Q.flowers, geo = new THREE.IcosahedronGeometry(0.28, 0); geo.translate(0, 0.45, 0);
    const fl = new THREE.InstancedMesh(geo, toon(0xffffff, { rim: 0.2 }), n); fl.frustumCulled = false;
    const cols = [0xffffff, 0xffe27a, 0xff9fc2, 0xbfa6ff].map((c) => new THREE.Color(c));
    const dirs = new Float32Array(n * 3); let i = 0, guard = 0;
    while (i < n && guard++ < 30000) {
      const d = randomDir(); const t = terrain(d); if (t.mesa > 0.05 || t.meadow < 0.1) continue;
      fl.setMatrixAt(i, surfaceMatrix(d, W * rand(0.8, 1.3))); fl.setColorAt(i, cols[(Math.random() * 4) | 0]); dirs.set([d.x, d.y, d.z], i * 3); i++;
    }
    setCount(fl, i); group.add(fl); registerScatter([fl], dirs);
  }
  const clouds = makeClouds(group, TEX.cloudDusk, 0xe6dcf5);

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
  function deformCrater(c) {
    const p = moonGeo.attributes.position, col = moonGeo.attributes.color, cosR = Math.cos(c.ang * 1.6), d = V();
    for (let i = 0; i < p.count; i++) {
      d.set(vDir[i * 3], vDir[i * 3 + 1], vDir[i * 3 + 2]);
      if (d.dot(c.dir) < cosR) continue;
      const h = heightAt(d); p.setXYZ(i, d.x * h, d.y * h, d.z * h);
      const x = d.angleTo(c.dir) / c.ang, k = x < 1 ? 1 - x * 0.3 : smooth(1.6, 1.0, x) * 0.7;
      const tgt = x < 0.55 ? PAL.scorch : x < 1.05 ? PAL.ember : PAL.dirt;
      const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
      col.setXYZ(i, r + (tgt.r - r) * k, g + (tgt.g - g) * k, b + (tgt.b - b) * k);
    }
    p.needsUpdate = true; col.needsUpdate = true; moonGeo.computeVertexNormals();
  }

  // ---------------- rover
  function makeRover() {
    const g = new THREE.Group();
    const add = (mesh, outline = 0.05) => { mesh.castShadow = true; if (outline) withOutline(mesh, outline); g.add(mesh); return mesh; };
    add(new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.85, 2.6, 4, 0.38), toon(0xf6e6c4, { rim: 0.5 }))).position.y = 0.95;
    add(new THREE.Mesh(new RoundedBoxGeometry(1.74, 0.22, 2.64, 3, 0.1), toon(0xf08a4b)), 0).position.y = 0.9;
    add(new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.3, 0.3, 2, 0.12), toon(0x4b3a6a)), 0.04).position.set(0, 0.62, 1.38);
    const dome = add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x37c3cf, { rim: 0.8 })));
    dome.position.set(0, 1.36, -0.15); dome.scale.set(1, 0.95, 1.15);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    shine.position.set(-0.25, 1.78, 0.05); shine.scale.set(1.3, 0.6, 1); g.add(shine);
    const wheels = [];
    const tyreGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.42, 16).rotateZ(Math.PI / 2), hubGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.46, 8).rotateZ(Math.PI / 2);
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
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.3, 5), toon(0x4b3a6a)), 0).position.set(-0.55, 1.9, -0.95);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.36, 6, 1), toon(0xff5a5f, { side: THREE.DoubleSide }));
    flag.geometry.translate(0.3, 0, 0); flag.position.set(-0.55, 2.4, -0.95); flag.rotation.y = Math.PI / 2; g.add(flag);
    const bea = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5ef2e6).multiplyScalar(2) }));
    bea.position.set(-0.55, 2.58, -0.95); g.add(bea);
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 7), new THREE.MeshBasicMaterial({ map: TEX.beam, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7 }));
    beam.rotation.x = -Math.PI / 2; beam.position.set(0, 0.15, 4.8); g.add(beam);
    g.userData = { wheels, flag };
    return g;
  }
  const player = makeRover();

  // ---------------- comets + craters
  const comets = [], craters = [];
  const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4d5a).multiplyScalar(1.4), transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  const cometGeo = new THREE.DodecahedronGeometry(1.9, 0);
  const cometMat = toon(0x7a4258, { emissive: 0xff5a1e, emissiveIntensity: 0.9, rim: 1 });
  const chunkMats = [0xf08a4b, 0xf6dfb4, 0x7cc95b, 0x7a4258].map((c) => toon(c));
  const shardGeo = new THREE.OctahedronGeometry(1, 0);
  const shardMat = toon(0x5ef2e6, { emissive: 0x2bd6cc, emissiveIntensity: 0.9, rim: 1 });
  [ringMat, cometGeo, cometMat, shardGeo, shardMat, ...chunkMats].forEach((x) => SHARED.add(x));
  const RING_WORLD = 8.5, CRATER_WORLD = 6;

  function spawnHazard() {
    const { up, fwd, R } = G;
    const d = up.clone();
    if (Math.random() < 0.6) {
      d.applyAxisAngle(V().crossVectors(up, fwd).normalize(), (CFG.speed * CFG.warnTime * rand(0.5, 1.15)) / R);
      d.applyAxisAngle(fwd, rand(-12, 12) / R);
    } else d.applyAxisAngle(V().randomDirection().cross(up).normalize(), rand(0.05, 1.0));
    d.normalize();
    const ang = RING_WORLD / R;
    const ring = new THREE.Group();
    const fillMat = new THREE.MeshBasicMaterial({ color: 0xff5a5f, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
    ring.add(new THREE.Mesh(surfaceBand(d, 0, ang, 40), fillMat));
    ring.add(new THREE.Mesh(surfaceBand(d, ang * 0.86, ang, 64, 14), ringMat));
    ring.add(new THREE.Mesh(surfaceBand(d, ang * 0.42, ang * 0.5, 40), ringMat));
    ring.children.forEach((m) => (m.renderOrder = 2));
    group.add(ring);
    const c = new THREE.Group();
    const core = withOutline(new THREE.Mesh(cometGeo, cometMat), 0.12);
    c.add(core, sprite(TEX.fire, 13, 1));
    const tail = [];
    for (let i = 0; i < 14; i++) { const s = sprite(TEX.tail, 10 - i * 0.6, 0.85 - i * 0.055); scene.add(s); tail.push(s); }
    scene.add(c);
    const side = V().randomDirection().cross(d).normalize();
    const start = d.clone().multiplyScalar(R + rand(18, 30)).addScaledVector(side, rand(80, 110));
    comets.push({ dir: d, ang, ring, fill: fillMat, obj: c, core, tail, start, t: 0, hist: [] });
    sfx.warn();
  }

  function makePickup() {
    const g = new THREE.Group();
    const mk = (r, sy, x, y, z, rz) => { const m = new THREE.Mesh(shardGeo, shardMat); m.scale.set(0.6 * r, sy * r, 0.6 * r); m.position.set(x, y, z); m.rotation.z = rz; m.castShadow = true; withOutline(m, 0.06); return m; };
    const spin = new THREE.Group(); spin.add(mk(0.7, 1.5, 0, 1.2, 0, 0), mk(0.45, 1.4, -0.55, 0.75, 0.1, 0.4), mk(0.45, 1.4, 0.55, 0.7, -0.1, -0.4));
    const gl = sprite(TEX.cyan, 5, 0.7); gl.position.y = 1.1;
    g.add(spin, gl); g.scale.setScalar(2.2); g.userData.spin = spin;
    return g;
  }

  let dustTimer = 0;
  function update(dt, { playing, speed, camUp }) {
    const { up } = G;
    // rover animation
    const ud = player.userData;
    ud.wheels.forEach((w, i) => { w.children.forEach((c) => (c.rotation.x += (speed * dt) / 1.5)); w.rotation.y = i < 2 ? -G.steerVis * 0.35 : 0; });
    const fp = ud.flag.geometry.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(uTime.value * 12 - x * 8) * 0.1 * x); }
    fp.needsUpdate = true;
    if (speed > 0 && G.playerRoot.visible && player.visible) {
      dustTimer -= dt;
      if (dustTimer <= 0) { dustTimer = 0.07; trail(V(rand(-1, 1) * 1.6, 0.5, -2.6).applyQuaternion(G.playerRoot.quaternion).add(G.playerRoot.position), up); }
    }
    // comets
    for (let i = comets.length - 1; i >= 0; i--) {
      const c = comets[i];
      c.t += dt / CFG.warnTime;
      const surf = surfacePoint(c.dir);
      const k = Math.min(1, c.t);
      c.obj.position.copy(c.start).lerp(surf, k * k);
      c.core.rotation.x += dt * 4; c.core.rotation.y += dt * 3;
      c.hist.unshift(c.obj.position.clone()); if (c.hist.length > 28) c.hist.pop();
      c.tail.forEach((s, j) => { const h = c.hist[Math.min(c.hist.length - 1, j * 2)]; if (h) s.position.copy(h); });
      c.fill.opacity = 0.15 + 0.28 * (0.5 + 0.5 * Math.sin(c.t * 30 * k));
      if (c.t >= 1) {
        const hit = up.angleTo(c.dir) < c.ang * 0.95;
        burst(surf, c.dir, 18, chunkMats);
        disposeObj(c.obj); disposeObj(c.ring); c.tail.forEach(disposeObj);
        comets.splice(i, 1);
        if (G.state === 'playing') {
          sfx.impact(); G.shake = Math.max(G.shake, 0.6);
          G.hooks.shrink();
          const cr = { dir: c.dir.clone(), ang: CRATER_WORLD / G.R, depth: 0.018 };
          craterList.push(cr); deformCrater(cr); burnScatter(cr.dir, cr.ang * 1.25);
          craters.push({ dir: cr.dir, ang: cr.ang, smoke: 5 });
          if (hit) G.hooks.hit('HIT BY A COMET');
        }
      }
    }
    for (const cr of craters) {
      if (playing && up.angleTo(cr.dir) < cr.ang) { if (G.slowTimer <= 0) sfx.bump(); G.slowTimer = 0.5; }
      if (cr.smoke > 0) { cr.smoke -= dt; if (Math.random() < dt * 5) puff(surfacePoint(cr.dir), cr.dir); }
    }
    updateClouds(clouds, dt, camUp);
  }

  function reset() {
    for (const c of comets) { disposeObj(c.obj); disposeObj(c.ring); c.tail.forEach(disposeObj); }
    comets.length = 0; craters.length = 0;
    if (craterList.length) {
      craterList.length = 0;
      moonGeo.attributes.position.array.set(basePos); moonGeo.attributes.position.needsUpdate = true;
      moonGeo.attributes.color.array.set(baseCol); moonGeo.attributes.color.needsUpdate = true;
      moonGeo.computeVertexNormals();
      for (const s of scatter) s.meshes.forEach((m, k) => { m.instanceMatrix.array.set(s.base[k]); m.instanceMatrix.needsUpdate = true; });
    }
  }

  return {
    key: 'meadow', name: 'Meadow Moon', radiusLabel: 'MOON RADIUS', crumbleReason: 'THE MOON CRUMBLED',
    group, heightAt, player, playerScale: 3.0, makePickup, pickupGlow: TEX.cyan, pickupIcon: '◆', pickupColor: '#5ef2e6',
    sky: skyTexture([[0, '#1b1442'], [0.45, '#4a2a72'], [0.8, '#a2558a'], [1, '#f3a77c']]),
    bodyBg: 'linear-gradient(#1d1440,#5a2d6e)',
    light: { ambient: [0xc4b0ff, 0.8], sun: [0xfff0d2, 2.7], bloom: 0.6 },
    spawnHazard, update, reset, hazardCount: () => comets.length,
    deathBurst(pos, n) { burst(pos, G.up.clone(), n, chunkMats); },
  };
}

// ---------------- shared world helpers
export function atmosphere(c1, c2, strength) {
  return new THREE.Mesh(new THREE.SphereGeometry(1.14, 64, 48), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { c1: { value: new THREE.Color(c1) }, c2: { value: new THREE.Color(c2) }, k: { value: strength } },
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 c1; uniform vec3 c2; uniform float k; varying vec3 vN; varying vec3 vV;
      void main(){ float f = abs(dot(vN, vV)); float i = pow(smoothstep(0.0, 0.5, f), 1.8); gl_FragColor = vec4(mix(c2, c1, smoothstep(0.2, 0.5, f)) * i * k, 1.0); }`,
  }));
}
export function makeClouds(group, tex, tint, n = 9) {
  const clouds = [];
  for (let i = 0; i < n; i++) {
    const s = sprite(tex, rand(0.22, 0.34), 0.9, false); s.material.color.set(tint);
    const axis = randomDir(), start = randomDir().cross(axis).normalize();
    clouds.push({ s, axis, start, speed: rand(0.02, 0.05) * (Math.random() < 0.5 ? -1 : 1), a: rand(0, 6.28), alt: rand(1.16, 1.24) });
    group.add(s);
  }
  return clouds;
}
const _cd = V();
export function updateClouds(clouds, dt, camUp) {
  for (const c of clouds) {
    c.a += c.speed * dt;
    const d = _cd.copy(c.start).applyAxisAngle(c.axis, c.a);
    c.s.position.copy(d).multiplyScalar(c.alt);
    c.s.material.opacity = 0.9 * (1 - smooth(0.35, 0.75, d.dot(camUp)));
  }
}
