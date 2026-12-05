// Ocean World: a planet of water, tugboat, tsunamis, whirlpools and pearl clams.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  CFG, W, Q, G, V, rand, smooth, Y_AXIS, uTime, SHARED, fbm, toon, withOutline, TEX, sprite, canvasTex,
  skyTexture, moon, scene, camera, uSunDir, surfacePoint, burst, puff, trail, disposeObj, sfx, randomDir, flashSprite,
} from '../core.js';
import { atmosphere, makeClouds, updateClouds } from './meadow.js';

export function createOcean() {
  const group = new THREE.Group(); group.visible = false; moon.add(group);
  const OUTLINE = 0x14233f;

  // ---------------- islands (kept away from the spawn point)
  const ISLANDS = [];
  for (let guard = 0; ISLANDS.length < 7 && guard < 500; guard++) {
    const d = randomDir(), r = rand(0.045, 0.085);
    if (d.angleTo(Y_AXIS) < 0.45) continue;
    if (ISLANDS.some(([c, rr]) => c.angleTo(d) < r + rr + 0.12)) continue;
    ISLANDS.push([d, r]);
  }
  function islandAt(d) { let best = 9; for (const [c, r] of ISLANDS) best = Math.min(best, d.angleTo(c) / r); return best; }
  function baseHeight(d) {
    const isl = islandAt(d);
    if (isl < 1) return 1 + 0.014 * Math.cos(isl * Math.PI / 2) + 0.002;
    return 1 + fbm(d.x * 9, d.y * 9, d.z * 9, 2) * 0.0025;
  }
  // ---------------- moving sea: the same wave sum runs in the shader and here, so things float on the swell
  const WAVES = [ // direction (object space), frequency, speed, amplitude
    [V(0.8, 0.3, 0.5).normalize(), 24, 1.1, 0.55], [V(-0.3, 0.9, 0.4).normalize(), 31, 1.4, 0.35],
    [V(0.2, -0.4, 0.9).normalize(), 45, 1.9, 0.2], [V(-0.7, -0.2, 0.6).normalize(), 70, 2.6, 0.1],
  ];
  const WAVE_AMP = 0.0018, NORMAL_STR = 0.03;
  const waterMask = (isl) => smooth(1.0, 1.3, isl);
  function swellAt(d) { let h = 0; for (const [k, f, sp, a] of WAVES) h += a * Math.sin(d.dot(k) * f + uTime.value * sp); return h; }
  const heightAt = (d) => baseHeight(d) + swellAt(d) * WAVE_AMP * waterMask(islandAt(d));

  const vec = (v) => `vec3(${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)})`;
  const WAVE_GLSL = `
    uniform float uTime;
    float oceanH(vec3 p) { float h = 0.0;
      ${WAVES.map(([k, f, sp, a]) => `h += ${a.toFixed(3)} * sin(dot(p, ${vec(k)}) * ${f.toFixed(1)} + uTime * ${sp.toFixed(2)});`).join('\n      ')}
      return h; }
    vec3 oceanGrad(vec3 p) { vec3 g = vec3(0.0);
      ${WAVES.map(([k, f, sp, a]) => `g += ${(a * f).toFixed(3)} * cos(dot(p, ${vec(k)}) * ${f.toFixed(1)} + uTime * ${sp.toFixed(2)}) * ${vec(k)};`).join('\n      ')}
      return g; }
  `;
  const uSunView = { value: V(0, 1, 0) };
  function waterMaterial() {
    const m = toon(0xffffff, { vertexColors: true, rim: 0.22, rimColor: 0xcff6ff });
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base(sh, r);
      sh.uniforms.uTime = uTime; sh.uniforms.uSunView = uSunView;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', `attribute float aIsl; varying vec3 vP; varying float vIsl; varying vec3 vAX; varying vec3 vAY; varying vec3 vAZ;
          ${WAVE_GLSL}
          void main() {`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 pd = normalize(position); vP = pd; vIsl = aIsl;
          transformed += pd * oceanH(pd) * smoothstep(1.0, 1.3, aIsl) * ${WAVE_AMP.toFixed(5)};
          vAX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0)); vAY = normalize(normalMatrix * vec3(0.0, 1.0, 0.0)); vAZ = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`);
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', `varying vec3 vP; varying float vIsl; varying vec3 vAX; varying vec3 vAY; varying vec3 vAZ; uniform vec3 uSunView;
          ${WAVE_GLSL}
          void main() { float oWat = 0.0, oFoam = 0.0; vec3 oP = normalize(vP);`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          oWat = smoothstep(1.0, 1.25, vIsl);
          float hn = oceanH(oP) / 1.2;
          // two-tone swell bands: darker troughs, lighter faces, cel style
          diffuseColor.rgb *= mix(1.0, mix(0.8, 1.06, smoothstep(-0.15, 0.1, hn)) + 0.08 * hn, oWat);
          // foam on the crests, broken up so it reads as whitecaps
          float brk = sin(dot(oP, vec3(53.0, -41.0, 67.0)) + uTime * 0.7) * sin(dot(oP, vec3(-38.0, 71.0, 29.0)) - uTime * 0.5);
          float crest = smoothstep(0.8, 0.86, hn + brk * 0.16);
          // drifting ripple lines
          float rl = abs(sin(dot(oP, vec3(0.31, 0.62, -0.72)) * 62.0 + uTime * 1.3) + sin(dot(oP, vec3(-0.85, 0.12, 0.51)) * 78.0 - uTime * 1.1) + sin(dot(oP, vec3(0.44, -0.80, 0.41)) * 54.0 + uTime * 0.8));
          float lines = smoothstep(0.14, 0.0, rl) * 0.4 * smoothstep(-0.1, 0.3, hn);
          // surf hugging the beaches, with rings rolling in
          float isW = step(1.0, vIsl);
          float surf = smoothstep(1.1, 1.03, vIsl) * isW;
          float ph = fract(uTime * 0.3 + dot(oP, vec3(3.0)));
          float ring = smoothstep(0.035, 0.0, abs(vIsl - (1.38 - ph * 0.3))) * ph * isW;
          oFoam = clamp(max(max(crest, lines) * oWat, max(surf, ring * 0.85)), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.99, 1.0), oFoam);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec3 gr = oceanGrad(oP); gr -= dot(gr, oP) * oP;
            vec3 nO = normalize(oP - gr * ${NORMAL_STR.toFixed(4)});
            vec3 nV = normalize(nO.x * vAX + nO.y * vAY + nO.z * vAZ);
            normal = normalize(mix(normal, nV, oWat)); }`)
        .replace('#include <opaque_fragment>', `
          { vec3 hv = normalize(uSunView + normalize(vViewPosition));
            float sp = pow(max(dot(normal, hv), 0.0), 70.0);
            outgoingLight += vec3(1.0, 0.97, 0.88) * smoothstep(0.45, 0.55, sp) * 0.7 * oWat * (1.0 - oFoam); }
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'ocean-water-v1';
    return m;
  }

  // ---------------- ocean mesh
  {
    let g = new THREE.IcosahedronGeometry(1, Q.detail + 6);
    g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
    const p = g.attributes.position, col = new Float32Array(p.count * 3), isl = new Float32Array(p.count), d = V(), c = new THREE.Color();
    const deep = new THREE.Color(0x1f68b8), mid = new THREE.Color(0x3aa0e0), shallow = new THREE.Color(0x46d6d2);
    const sand = new THREE.Color(0xf7deaa), grass = new THREE.Color(0x7cc95b);
    for (let i = 0; i < p.count; i++) {
      d.fromBufferAttribute(p, i).normalize();
      const swell = fbm(d.x * 2.5 + 4, d.y * 2.5, d.z * 2.5 - 1, 3), il = islandAt(d);
      const h = baseHeight(d);
      c.copy(deep).lerp(mid, smooth(-0.35, 0.35, swell));
      c.lerp(shallow, smooth(2.4, 1.0, il));
      if (il < 1.0) { c.copy(sand); if (il < 0.6) c.lerp(grass, smooth(0.6, 0.4, il)); }
      p.setXYZ(i, d.x * h, d.y * h, d.z * h); col.set([c.r, c.g, c.b], i * 3); isl[i] = Math.min(il, 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aIsl', new THREE.BufferAttribute(isl, 1)); g.computeVertexNormals();
    const ocean = new THREE.Mesh(g, waterMaterial());
    ocean.receiveShadow = true; withOutline(ocean, 0.003, OUTLINE); group.add(ocean);
    group.add(atmosphere(0xbff2ff, 0x5aa8ff, 0.2));
  }
  const onSurface = (obj, d, lift = 0, spin = 0) => {
    obj.position.copy(d).multiplyScalar(heightAt(d) + lift);
    obj.quaternion.setFromUnitVectors(Y_AXIS, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, spin));
    group.add(obj); return obj;
  };

  // ---------------- island props
  const trunkMat = toon(0xb07a4f, { rim: 0.2 }), leafMat = toon(0x46b05a, { rim: 0.5 }), cocoMat = toon(0x6b4a2f);
  function palm(h = 3) {
    const g = new THREE.Group(); const pos = V(), dir = V(0.15, 1, 0).normalize();
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.16 - i * 0.015, 0.2 - i * 0.015, h / 5, 7), trunkMat);
      s.position.copy(pos).addScaledVector(dir, h / 10); s.quaternion.setFromUnitVectors(Y_AXIS, dir); s.castShadow = true; withOutline(s, 0.04, OUTLINE); g.add(s);
      pos.addScaledVector(dir, h / 5); dir.x += 0.06; dir.normalize();
    }
    const leaves = new THREE.Group(); leaves.position.copy(pos); g.add(leaves);
    for (let k = 0; k < 6; k++) {
      const l = new THREE.Mesh(new THREE.ConeGeometry(0.32, 2.0, 4).translate(0, 1, 0), leafMat);
      l.rotation.set(0, (k / 6) * Math.PI * 2, 0); l.rotateZ(1.9); l.scale.set(1, 1, 0.35); l.castShadow = true; withOutline(l, 0.035, OUTLINE); leaves.add(l);
    }
    const coco = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), cocoMat); coco.position.copy(pos).add(V(0.1, -0.2, 0.1)); g.add(coco);
    g.userData.leaves = leaves;
    return g;
  }
  const palms = [];
  for (const [c, r] of ISLANDS) {
    const n = Math.max(2, Math.round(r * 45));
    for (let i = 0; i < n; i++) {
      const d = c.clone().applyAxisAngle(V().randomDirection(), rand(0, r * 0.55)).normalize();
      const p = palm(rand(2.4, 3.4)); p.scale.setScalar(W); onSurface(p, d, -0.0005, rand(0, 6)); palms.push(p);
    }
  }
  {
    const lh = new THREE.Group(), m = (geo, col, y) => { const x = new THREE.Mesh(geo, toon(col, { rim: 0.4 })); x.position.y = y; x.castShadow = true; withOutline(x, 0.05, OUTLINE); lh.add(x); return x; };
    m(new THREE.CylinderGeometry(0.55, 0.8, 1.2, 12), 0xffffff, 0.6); m(new THREE.CylinderGeometry(0.5, 0.55, 1.2, 12), 0xff5a5f, 1.8); m(new THREE.CylinderGeometry(0.45, 0.5, 1.2, 12), 0xffffff, 3.0);
    m(new THREE.CylinderGeometry(0.5, 0.5, 0.6, 12), 0x2d3a5a, 3.9); m(new THREE.ConeGeometry(0.6, 0.7, 12), 0xff5a5f, 4.55);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe08a).multiplyScalar(2) })); lamp.position.y = 3.9; lh.add(lamp);
    lh.scale.setScalar(1.3 * W); onSurface(lh, ISLANDS[0][0], -0.0005);
  }
  // buoys bobbing on the water
  const buoys = [];
  for (let i = 0; i < 10; i++) {
    const d = randomDir(); if (islandAt(d) < 1.6) continue;
    const b = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8), toon(i % 2 ? 0xff5a5f : 0xffd166, { rim: 0.4 })); body.castShadow = true; withOutline(body, 0.05, OUTLINE);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.4, 6), toon(0xffffff)); pole.position.y = 0.9;
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2a0).multiplyScalar(2) })); top.position.y = 1.7;
    b.add(body, pole, top); b.scale.setScalar(W * 1.2); onSurface(b, d, 0, rand(0, 6));
    buoys.push({ b, d, ph: rand(0, 6) });
  }
  // sun glints twinkling on the sea
  const glints = [];
  for (let i = 0; i < 70; i++) {
    const d = randomDir(); if (islandAt(d) < 1.3) continue;
    const s = sprite(TEX.pearl, rand(0.006, 0.014), 0.0); s.position.copy(d).multiplyScalar(1.004); group.add(s);
    glints.push({ s, ph: rand(0, 6), sp: rand(1.5, 3.5) });
  }
  const clouds = makeClouds(group, TEX.cloudDay, 0xffffff);

  // ---------------- tugboat
  function makeBoat() {
    const g = new THREE.Group(), hull = new THREE.Group(); g.add(hull);
    const shape = new THREE.Shape();
    shape.moveTo(-0.9, -1.4); shape.quadraticCurveTo(-1.0, 0.3, 0, 1.8); shape.quadraticCurveTo(1.0, 0.3, 0.9, -1.4); shape.quadraticCurveTo(0, -1.65, -0.9, -1.4);
    const mk = (depth, col, y, s = 1) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 3, curveSegments: 16 });
      geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI);
      const m = new THREE.Mesh(geo, toon(col, { rim: 0.5 })); m.position.y = y; m.scale.set(s, 1, s); m.castShadow = true; withOutline(m, 0.05, OUTLINE); hull.add(m); return m;
    };
    mk(0.45, 0xe8453c, -0.15, 0.92); mk(0.32, 0xffffff, 0.3);
    const deck = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: false }).rotateX(-Math.PI / 2).rotateY(Math.PI), toon(0xd9a066)); deck.position.y = 0.71; deck.scale.set(0.9, 1, 0.9); hull.add(deck);
    const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.85, 1.2, 3, 0.15), toon(0xfff2d6, { rim: 0.5 })); cabin.position.set(0, 1.15, -0.35); cabin.castShadow = true; withOutline(cabin, 0.05, OUTLINE); hull.add(cabin);
    const roof = new THREE.Mesh(new RoundedBoxGeometry(1.35, 0.18, 1.4, 2, 0.08), toon(0xf08a4b)); roof.position.set(0, 1.65, -0.35); roof.castShadow = true; withOutline(roof, 0.04, OUTLINE); hull.add(roof);
    for (const x of [-0.3, 0.3]) { const w = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.3, 0.05, 2, 0.05), toon(0x47c9d8, { rim: 0.9 })); w.position.set(x, 1.23, 0.27); hull.add(w); }
    const chim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.7, 12), toon(0xffd166)); chim.position.set(0, 2.05, -0.7); chim.castShadow = true; withOutline(chim, 0.04, OUTLINE); hull.add(chim);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.14, 12), toon(0x1d3557)); band.position.set(0, 2.25, -0.7); hull.add(band);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.08, 8, 20), toon(0xff7a45)); ring.position.set(0.6, 1.15, -0.35); ring.rotation.y = Math.PI / 2; withOutline(ring, 0.03, OUTLINE); hull.add(ring);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 5), toon(0x1d3557)); mast.position.set(0, 1.8, 1.0); hull.add(mast);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.3, 6, 1).translate(0.25, 0, 0), toon(0x46d6d2, { side: THREE.DoubleSide })); flag.position.set(0, 2.1, 1.0); flag.rotation.y = Math.PI / 2; hull.add(flag);
    for (const x of [-0.25, 0.25]) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe6a0).multiplyScalar(2) })); l.position.set(x, 0.6, 1.55); hull.add(l); }
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 6), new THREE.MeshBasicMaterial({ map: TEX.beam, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.45 }));
    beam.rotation.x = -Math.PI / 2; beam.position.set(0, 0.05, 4.6); g.add(beam);
    g.userData = { hull, flag };
    return g;
  }
  const player = makeBoat();

  // ---------------- hazards: tsunamis
  const waves = [], whirls = [];
  const plankMats = [0xe8453c, 0xffffff, 0xd9a066, 0x46d6d2].map((c) => toon(c));
  const foamMats = [0xffffff, 0xd6f4ff, 0x9fe7f5].map((c) => toon(c, { rim: 0.6, rimColor: 0xffffff }));
  const laneMat = new THREE.MeshBasicMaterial({ color: 0xff6a4d, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  const chevMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff6b6b).multiplyScalar(1.3), transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x0b2c5a, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
  const chevGeo = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-0.6, -0.2), new THREE.Vector2(0, 0.35), new THREE.Vector2(0.6, -0.2), new THREE.Vector2(0.6, 0.05), new THREE.Vector2(0, 0.6), new THREE.Vector2(-0.6, 0.05)]));
  [...plankMats, ...foamMats, laneMat, chevMat, shadowMat, chevGeo].forEach((x) => SHARED.add(x));
  const WAVE_W = 30, WAVE_L = 58, WAVE_H = 5.5, RUN_TIME = 1.7;

  // band on the sphere: lateral half-width w/2, along-track from a0 to a1 (radians), around start c and travel t
  function laneGeo(c, t, w, a0, a1, rows = 20, cols = 30, gap = 0, lift = 0.005) {
    const A = V().crossVectors(c, t).normalize(), pos = [], idx = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const d = c.clone().applyAxisAngle(t, ((i / cols) - 0.5) * w).applyAxisAngle(A, a0 + (a1 - a0) * (j / rows)).normalize();
      d.multiplyScalar(Math.max(baseHeight(d), 1.0025) + lift); pos.push(d.x, d.y, d.z);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { if (gap && j % gap === gap - 1) continue; const a = j * (cols + 1) + i, b = a + cols + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
  }
  function waveGeo(c, t, w, height) {
    const A = V().crossVectors(c, t).normalize();
    const prof = [[-0.09, 0], [-0.06, 0.12], [-0.035, 0.38], [-0.015, 0.72], [0.0, 0.95], [0.014, 1.0], [0.026, 0.9], [0.03, 0.7], [0.022, 0.55]];
    const cols = [0x2a78c8, 0x2b8fd0, 0x2ba3d6, 0x46d6d2, 0x9cefea, 0xffffff, 0xffffff, 0xe8fbff, 0xbfefff].map((h) => new THREE.Color(h));
    const segs = 64, pos = [], col = [], idx = [], scale = 1.7; // profile scale in radians relative to WAVE_W units
    for (let i = 0; i <= segs; i++) {
      const u = i / segs, taper = Math.pow(Math.sin(Math.PI * u), 0.6), wob = 1 + 0.12 * Math.sin(u * 23) + 0.08 * Math.sin(u * 51);
      const d = c.clone().applyAxisAngle(t, (u - 0.5) * w);
      prof.forEach(([fx, fy], k) => {
        const q = d.clone().applyAxisAngle(A, fx * taper * scale * 0.9 * (60 * W) * (w / (WAVE_W * W)));
        const r = 1.0025 + fy * height * taper * wob;
        pos.push(q.x * r, q.y * r, q.z * r);
        const cc = cols[k].clone(); if (taper < 0.35) cc.lerp(cols[3], 0.4); col.push(cc.r, cc.g, cc.b);
      });
    }
    const n = prof.length;
    for (let i = 0; i < segs; i++) for (let k = 0; k < n - 1; k++) { const a = i * n + k, b = a + n; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  const waveMat = toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide, rim: 0.6, rimColor: 0xe8fbff }); SHARED.add(waveMat);

  function spawnHazard() {
    const { up, fwd, R } = G;
    const w = WAVE_W / R, L = WAVE_L / R;
    // pick the point the wave should sweep through
    const P = up.clone();
    const aimed = Math.random() < 0.65;
    if (aimed) P.applyAxisAngle(V().crossVectors(up, fwd).normalize(), (CFG.speed * (CFG.warnTime + RUN_TIME * 0.5) * rand(0.35, 1.0)) / R);
    else P.applyAxisAngle(V().randomDirection().cross(up).normalize(), rand(0.2, 0.9));
    P.normalize();
    // travel direction: random tangent at P, never straight along the boat's heading
    let t = V().randomDirection(); t.addScaledVector(P, -t.dot(P)).normalize();
    const f = fwd.clone().addScaledVector(P, -fwd.dot(P)).normalize();
    if (Math.abs(t.dot(f)) > 0.8) t.applyAxisAngle(P, Math.PI / 3);
    // lateral jitter, then step back half the run so the wave crosses P mid-way
    P.applyAxisAngle(t, rand(-0.3, 0.3) * w);
    const A = V().crossVectors(P, t).normalize();
    const c = P.clone().applyAxisAngle(A, -L / 2).normalize();
    const tc = V().crossVectors(A, c).normalize(); // travel tangent at the start point

    const lane = new THREE.Group();
    lane.add(new THREE.Mesh(laneGeo(c, tc, w, 0.0, L, 24, 30, 4), laneMat));
    for (let k = 1; k <= 4; k++) {
      const d = c.clone().applyAxisAngle(A, (k / 5) * L).normalize(), tt = V().crossVectors(A, d).normalize();
      const ch = new THREE.Mesh(chevGeo, chevMat); ch.scale.setScalar(4 * W * (60 / R));
      ch.position.copy(d).multiplyScalar(baseHeight(d) + 0.0075);
      ch.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V().crossVectors(tt, d), tt, d));
      lane.add(ch);
    }
    lane.children.forEach((m) => (m.renderOrder = 2));
    group.add(lane);

    const wave = new THREE.Group();
    const body = new THREE.Mesh(waveGeo(c, tc, w, WAVE_H * W * (60 / R)), waveMat); body.castShadow = true; withOutline(body, 0.0012, OUTLINE);
    const shadow = new THREE.Mesh(laneGeo(c, tc, w * 0.95, 0.004, 0.05, 2, 24, 0, 0.0055), shadowMat);
    wave.add(shadow, body);
    const sprays = [];
    for (let i = 0; i < 40; i++) {
      const u = rand(0.08, 0.92), taper = Math.pow(Math.sin(Math.PI * u), 0.6);
      const d = c.clone().applyAxisAngle(tc, (u - 0.5) * w).applyAxisAngle(A, rand(0.0, 0.025) * taper * (60 / R)).normalize();
      const s = sprite(TEX.foam, (rand(0.6, 1.6) * taper + 0.3) * W * (60 / R), 0.95, false);
      s.position.copy(d).multiplyScalar(1.0025 + WAVE_H * W * (60 / R) * taper * rand(0.85, 1.2)); wave.add(s); sprays.push({ s, base: s.position.clone(), ph: rand(0, 6) });
    }
    wave.visible = false; group.add(wave);
    waves.push({ c, tc, A, w, L, lane, wave, sprays, t: 0, running: false });
    sfx.warn();
  }

  function waveHit(wv, s) {
    // boat position relative to the moving crest: lateral angle (along A) and along-track offset
    const u = G.up, k = 60 / G.R;
    const p = wv.c.clone().applyAxisAngle(wv.A, s * wv.L), tt = V().crossVectors(wv.A, p).normalize();
    const lateral = Math.asin(Math.max(-1, Math.min(1, u.dot(wv.A))));
    const uP = u.clone().addScaledVector(wv.A, -u.dot(wv.A));
    const along = Math.atan2(uP.dot(tt), uP.dot(p));
    return Math.abs(lateral) < wv.w * 0.46 && along > -0.06 * k && along < 0.045 * k;
  }

  const spiralTex = canvasTex(256, (g, s) => {
    const cx = s / 2; const r = g.createRadialGradient(cx, cx, 0, cx, cx, cx); r.addColorStop(0, '#0b2c5a'); r.addColorStop(0.6, '#1d5fa8'); r.addColorStop(1, 'rgba(43,143,208,0)');
    g.fillStyle = r; g.beginPath(); g.arc(cx, cx, cx, 0, 7); g.fill();
    g.strokeStyle = 'rgba(240,252,255,0.95)'; g.lineCap = 'round';
    for (let arm = 0; arm < 4; arm++) { g.lineWidth = 7; g.beginPath(); for (let k = 0; k < 120; k++) { const t = k / 120, a = arm * Math.PI / 2 + t * 7.5, rr = 12 + t * (cx - 22); const x = cx + Math.cos(a) * rr, y = cx + Math.sin(a) * rr; k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
  });
  const whirlMat = new THREE.MeshBasicMaterial({ map: spiralTex, transparent: true, depthWrite: false }); SHARED.add(whirlMat);
  const whirlGeo = new THREE.CircleGeometry(1, 40); SHARED.add(whirlGeo);
  function spawnWhirl(d) {
    if (islandAt(d) < 1.6) return;
    const ang = 7 / G.R;
    const m = new THREE.Mesh(whirlGeo, whirlMat); m.renderOrder = 1;
    const holder = new THREE.Group(); holder.position.copy(d).multiplyScalar(1.0045); holder.quaternion.setFromUnitVectors(V(0, 0, 1), d); holder.add(m); m.scale.setScalar(0.001);
    group.add(holder);
    whirls.push({ dir: d.clone(), ang, holder, m, age: 0 });
    if (whirls.length > 7) { const old = whirls.shift(); disposeObj(old.holder); }
  }

  // ---------------- pickups: pearl clams
  const shellGeo = (() => {
    const g = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, 0.35, 1);
    const pc = g.attributes.position, colr = [];
    for (let i = 0; i < pc.count; i++) { const a = Math.atan2(pc.getZ(i), pc.getX(i)); const c = new THREE.Color(Math.sin(a * 9) > 0 ? 0xffb3c7 : 0xffd6e0); colr.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); return g;
  })();
  const shellMat = toon(0xffffff, { vertexColors: true, rim: 0.5, side: THREE.DoubleSide });
  const pearlMat = toon(0xffffff, { emissive: 0xc9f6ff, emissiveIntensity: 0.6, rim: 1.2, rimColor: 0xffd6f5 });
  const pearlGeo = new THREE.SphereGeometry(0.45, 24, 16);
  [shellGeo, shellMat, pearlMat, pearlGeo].forEach((x) => SHARED.add(x));
  function makePickup() {
    const g = new THREE.Group(), spin = new THREE.Group();
    const bottom = new THREE.Mesh(shellGeo, shellMat); bottom.rotation.x = Math.PI; bottom.position.y = 0.35; bottom.castShadow = true;
    const top = new THREE.Mesh(shellGeo, shellMat); top.position.set(0, 0.42, -0.9); top.rotation.x = -1.05; top.castShadow = true;
    const pearl = new THREE.Mesh(pearlGeo, pearlMat); pearl.position.y = 0.75; withOutline(pearl, 0.04, OUTLINE);
    const gl = sprite(TEX.pearl, 3.4, 0.8); gl.position.y = 0.8;
    spin.add(bottom, top, pearl); g.add(spin, gl); g.scale.setScalar(2.4);
    g.userData.spin = spin; g.userData.lid = top;
    return g;
  }

  // ---------------- per-frame
  let wakeTimer = 0;
  function update(dt, { playing, speed, camUp }) {
    uSunView.value.copy(uSunDir.value).transformDirection(camera.matrixWorldInverse);
    const { up, fwd } = G, T = uTime.value;
    const hull = player.userData.hull;
    hull.rotation.z = Math.sin(T * 2.1) * 0.06 - G.steerVis * 0.12;
    hull.rotation.x = Math.sin(T * 1.6 + 1) * 0.04;
    hull.position.y = Math.sin(T * 2.6) * 0.08;
    const fp = player.userData.flag.geometry.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(T * 12 - x * 8) * 0.1 * x); }
    fp.needsUpdate = true;
    // wake: foam left behind on both sides of the stern
    if (speed > 0 && player.visible) {
      wakeTimer -= dt;
      if (wakeTimer <= 0) {
        wakeTimer = 0.035;
        for (const s of [-1, 1]) trail(V(s * rand(1.2, 1.8), 0.3, -2.2).applyQuaternion(G.playerRoot.quaternion).add(G.playerRoot.position), up, TEX.foam, [1.0, 1.8], 1.1, 0.6);
        if (Math.random() < 0.5) trail(V(rand(-0.4, 0.4), 0.5, 3.6).applyQuaternion(G.playerRoot.quaternion).add(G.playerRoot.position), up, TEX.foam, [0.6, 1.1], 0.35, 2.5);
      }
    }
    // islands are solid: bounce off the beach
    for (const [c, r] of ISLANDS) {
      const a = up.angleTo(c), lim = r * 1.05 + 1.8 / G.R;
      if (a < lim) {
        const n = up.clone().addScaledVector(c, -up.dot(c)).normalize();
        up.copy(c).multiplyScalar(Math.cos(lim)).addScaledVector(n, Math.sin(lim)).normalize();
        const nn = n.clone().addScaledVector(up, -n.dot(up)).normalize();
        if (fwd.dot(nn) < 0) fwd.addScaledVector(nn, -2 * fwd.dot(nn));
        fwd.addScaledVector(up, -fwd.dot(up)).normalize();
        if (playing && G.slowTimer <= 0) sfx.bump();
        G.slowTimer = 0.4;
      }
    }
    // scenery life
    for (const b of buoys) { b.b.position.copy(b.d).multiplyScalar(heightAt(b.d) + Math.sin(T * 2 + b.ph) * 0.0012); b.b.rotation.z = Math.sin(T * 1.7 + b.ph) * 0.15; }
    for (const p of palms) p.userData.leaves.rotation.y = Math.sin(T * 1.3 + p.position.x * 50) * 0.08;
    for (const gl of glints) gl.s.material.opacity = Math.max(0, Math.sin(T * gl.sp + gl.ph)) ** 6 * 0.9;
    updateClouds(clouds, dt, camUp);

    // tsunamis
    for (let i = waves.length - 1; i >= 0; i--) {
      const wv = waves[i];
      if (!wv.running) {
        wv.t += dt / CFG.warnTime;
        laneMat.opacity = 0.22 + 0.12 * Math.sin(T * 10);
        if (wv.t >= 1) { wv.running = true; wv.t = 0; wv.wave.visible = true; if (G.state === 'playing') sfx.wave(); }
        continue;
      }
      wv.t += dt / RUN_TIME;
      const s = Math.min(1, wv.t);
      wv.wave.quaternion.setFromAxisAngle(wv.A, s * wv.L);
      for (const sp of wv.sprays) sp.s.position.copy(sp.base).multiplyScalar(1 + Math.sin(T * 9 + sp.ph) * 0.002);
      if (G.state === 'playing' && !wv.done && waveHit(wv, s)) { wv.done = true; G.hooks.hit('SWALLOWED BY A TSUNAMI'); }
      if (Math.random() < dt * 20) {
        const u = rand(0.15, 0.85), p = wv.c.clone().applyAxisAngle(wv.A, s * wv.L).applyAxisAngle(V().crossVectors(wv.A, wv.c.clone().applyAxisAngle(wv.A, s * wv.L)).normalize(), (u - 0.5) * wv.w).normalize();
        trail(surfacePoint(p).addScaledVector(p, WAVE_H * 0.8), p, TEX.foam, [1.5, 3], 0.7, 3);
      }
      if (wv.t >= 1) {
        const end = wv.c.clone().applyAxisAngle(wv.A, wv.L).normalize();
        for (let k = 0; k < 6; k++) { const u = (k + 0.5) / 6, p = end.clone().applyAxisAngle(V().crossVectors(wv.A, end).normalize(), (u - 0.5) * wv.w).normalize(); puff(surfacePoint(p), p, 1.6, true, TEX.foam, 0xffffff); }
        disposeObj(wv.lane); disposeObj(wv.wave); waves.splice(i, 1);
        if (G.state === 'playing') {
          sfx.splash(); G.shake = Math.max(G.shake, 0.5);
          G.hooks.shrink();
          spawnWhirl(end);
        }
      }
    }
    // whirlpools: spin and slow the boat
    for (const wh of whirls) {
      wh.age += dt; wh.m.rotation.z -= dt * 2.4;
      const sc = wh.ang * Math.min(1, wh.age * 1.5); wh.m.scale.setScalar(Math.max(0.001, sc));
      if (playing && up.angleTo(wh.dir) < wh.ang * 0.9) {
        if (G.slowTimer <= 0) sfx.bump();
        G.slowTimer = 0.5;
        fwd.applyAxisAngle(up, dt * 2.2).addScaledVector(up, -fwd.dot(up)).normalize();
        const pull = wh.dir.clone().addScaledVector(up, -wh.dir.dot(up)); // drift toward the eye
        if (pull.lengthSq() > 1e-8) up.addScaledVector(pull.normalize(), dt * 1.5 / G.R).normalize();
      }
    }
  }

  function reset() {
    for (const wv of waves) { disposeObj(wv.lane); disposeObj(wv.wave); }
    waves.length = 0;
    for (const wh of whirls) disposeObj(wh.holder);
    whirls.length = 0;
    player.userData.hull.rotation.set(0, 0, 0);
  }

  return {
    key: 'ocean', name: 'Ocean World', radiusLabel: 'OCEAN RADIUS', crumbleReason: 'THE OCEAN DRAINED AWAY',
    group, heightAt, player, playerScale: 3.2, makePickup, pickupGlow: TEX.pearl, pickupIcon: '●', pickupColor: '#fff3fb',
    animPickup: (ud, t) => { ud.lid.rotation.x = -0.75 - 0.35 * (0.5 + 0.5 * Math.sin(t * 2.2)); },
    spawn: { base: 2.6, min: 1.1, ramp: 0.012, maxActive: 2 },
    isBlocked: (d) => islandAt(d) < 1.6,
    sky: skyTexture([[0, '#16285c'], [0.45, '#2f5fa0'], [0.8, '#7fb4d8'], [1, '#ffd9a8']]),
    bodyBg: 'linear-gradient(#16285c,#7fb4d8)',
    light: { ambient: [0xbcd4ff, 0.85], sun: [0xfff4dc, 2.8], bloom: 0.45, stars: 0.35 },
    spawnHazard, update, reset, hazardCount: () => waves.length,
    deathBurst(pos, n) {
      burst(pos, G.up.clone(), n, plankMats, { tex: TEX.foam, puffTint: 0xffffff, flash: false, chunkScale: 0.8 });
      for (let i = 0; i < 10; i++) puff(pos, G.up, 2.2, true, TEX.foam, 0xffffff);
    },
  };
}
