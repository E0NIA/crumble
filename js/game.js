// Crumble — keep your tiny world alive. Game loop, menus, input and camera.
// Plain ES modules + Three.js, no build step. Works on GitHub Pages.
import * as THREE from 'three';
import { CFG, Q, HIGH, G, V, $, params, isTouch, rand, clamp, Y_AXIS, uTime, uSunDir,
  renderer, composer, scene, camera, canvas, ambient, sun, moon, sfx, surfacePoint, disposeObj,
  updateParticles, clearParticles, flashSprite } from './core.js';
import { createMeadow } from './worlds/meadow.js';
import { createOcean } from './worlds/ocean.js';
import { createIce } from './worlds/ice.js';

const FACTORIES = { meadow: createMeadow, ocean: createOcean, ice: createIce };
const ORDER = ['meadow', 'ocean', 'ice'];
const worlds = {};

// distant stars, shared by every world
const starMat = new THREE.PointsMaterial({ color: 0xfff4e0, size: 2, sizeAttenuation: false, transparent: true, opacity: 0.8 });
{
  const n = 1200, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = V().randomDirection().multiplyScalar(rand(1200, 1500)); pos.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, starMat));
}

const playerRoot = new THREE.Group(); scene.add(playerRoot);
G.playerRoot = playerRoot; G.steerVis = 0;
const playerQ = new THREE.Quaternion();
const pickups = [];
let steer = 0, pickupCount = 0, spawnTimer = 1.5, pickupTimer = 2;
const camUp = V(0, 1, 0), camFwd = V(0, 0, 1);
const tmp1 = V(), tmp2 = V(), tmp3 = V();

// carry the old single-world best score over to the meadow
if (localStorage.getItem('crumble-best') && !localStorage.getItem('crumble-best-meadow')) localStorage.setItem('crumble-best-meadow', localStorage.getItem('crumble-best'));
const bestOf = (k) => Number(localStorage.getItem('crumble-best-' + k) || 0);
const score = () => Math.floor(G.elapsed) + pickupCount * 10;

// ---------------------------------------------------------------- worlds
function setWorld(key) {
  if (!FACTORIES[key]) key = 'meadow';
  if (!worlds[key]) worlds[key] = FACTORIES[key]();
  const w = worlds[key];
  if (G.world && G.world !== w) { G.world.reset(); G.world.group.visible = false; }
  G.world = w; w.group.visible = true;
  scene.background = w.sky; document.body.style.background = w.bodyBg;
  ambient.color.set(w.light.ambient[0]); ambient.intensity = w.light.ambient[1];
  sun.color.set(w.light.sun[0]); sun.intensity = w.light.sun[1];
  starMat.opacity = w.light.stars ?? 0.8;
  if (composer) composer.passes[1].strength = w.light.bloom;
  playerRoot.clear(); playerRoot.add(w.player); w.player.scale.setScalar(w.playerScale); w.player.visible = true;
  document.querySelector('#radius-box .lbl').textContent = w.radiusLabel;
  $('pickup-icon').textContent = w.pickupIcon; $('pickup-icon').style.color = w.pickupColor;
  $('shards').style.color = w.pickupColor;
  document.querySelectorAll('.planet').forEach((el) => el.classList.toggle('sel', el.dataset.world === key));
  localStorage.setItem('crumble-world', key);
  reset();
}

function clearPickups() { for (const p of pickups) disposeObj(p.obj); pickups.length = 0; }
function reset() {
  G.world.reset(); clearPickups(); clearParticles();
  G.R = G.Rshown = CFG.startRadius;
  G.up.set(0, 1, 0); G.fwd.set(0, 0, 1); G.mv.set(0, 0, 1); camUp.copy(G.up); camFwd.copy(G.fwd);
  G.elapsed = 0; pickupCount = 0; spawnTimer = 1.8; pickupTimer = 1.5; G.slowTimer = 0; G.shake = 0; steer = 0;
  G.world.player.visible = true;
}

// ---------------------------------------------------------------- states
function show(id, yes) { $(id).classList.toggle('hidden', !yes); }
function setState(s) {
  G.state = s;
  show('title', s === 'title'); show('paused', s === 'paused'); show('over', s === 'over'); show('hud', s === 'playing' || s === 'paused');
  if (s === 'title') document.querySelectorAll('.planet').forEach((el) => { const b = bestOf(el.dataset.world); el.querySelector('.pbest').textContent = b ? `Best: ${b}` : 'New!'; });
}
function startGame() {
  sfx.init(); reset(); setState('playing');
  $('touch-hint').style.opacity = 1; setTimeout(() => ($('touch-hint').style.opacity = 0), 4000);
}
function gameOver(reason) {
  if (G.state !== 'playing') return;
  sfx.over(); G.shake = 1.2;
  const k = G.world.key, s = score(), best = bestOf(k), isBest = s > best;
  if (isBest) localStorage.setItem('crumble-best-' + k, String(s));
  $('over-reason').textContent = reason; $('final-score').textContent = s;
  $('final-best').textContent = isBest ? 'New best!' : `Best: ${best}`;
  G.state = 'dying';
  setTimeout(() => setState('over'), 900);
}
G.hooks.shrink = () => {
  G.R = Math.max(CFG.minRadius - 1, G.R - CFG.shrinkPerHit);
  if (G.R < CFG.minRadius) gameOver(G.world.crumbleReason);
};
G.hooks.hit = (reason) => {
  if (G.state !== 'playing' || G.godMode) return;
  G.world.player.visible = false;
  G.world.deathBurst(playerRoot.position.clone(), 26);
  gameOver(reason);
};

// ---------------------------------------------------------------- input
const keys = new Set(), pointers = new Map();
function pick(key) { if (key !== G.world.key) { sfx.init(); sfx.click(); setWorld(key); } }
function cycle(dir) { const i = ORDER.indexOf(G.world.key); pick(ORDER[(i + dir + ORDER.length) % ORDER.length]); }
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Escape' || e.code === 'KeyP') { if (G.state === 'playing') setState('paused'); else if (G.state === 'paused') setState('playing'); }
  if ((e.code === 'Space' || e.code === 'Enter') && (G.state === 'title' || G.state === 'over')) { e.preventDefault(); startGame(); }
  if (G.state === 'title' && ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code)) cycle(e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 1);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); pointers.clear(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && G.state === 'playing') setState('paused'); });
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
document.querySelectorAll('.planet').forEach((el) => { el.onclick = () => pick(el.dataset.world); });
$('play-btn').onclick = startGame;
$('retry-btn').onclick = startGame;
$('menu-btn').onclick = () => { reset(); setState('title'); };
$('quit-btn').onclick = () => { reset(); setState('title'); };
$('pause-btn').onclick = () => G.state === 'playing' && setState('paused');
$('resume-btn').onclick = () => setState('playing');
$('restart-btn').onclick = startGame;
$('sound-btn').textContent = `SOUND: ${sfx.on ? 'ON' : 'OFF'}`;
$('sound-btn').onclick = () => { $('sound-btn').textContent = `SOUND: ${sfx.toggle() ? 'ON' : 'OFF'}`; };
$('gfx-btn').textContent = `GRAPHICS: ${HIGH ? 'HIGH' : 'LOW'}`;
$('gfx-btn').onclick = () => { localStorage.setItem('crumble-gfx', HIGH ? 'low' : 'high'); location.reload(); };

// ---------------------------------------------------------------- resize / camera fit
export function resize(w = innerWidth, h = innerHeight) {
  renderer.setSize(w, h, false);
  if (composer) { composer.setPixelRatio(Q.pixelRatio); composer.setSize(w, h); }
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
if (!params.has('w')) { addEventListener('resize', () => resize()); resize(); }
else resize(Number(params.get('w')), Number(params.get('h') || 720));
function camDistance() {
  const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
  const half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * camera.aspect));
  const fitR = 0.55 * G.Rshown + 0.45 * CFG.startRadius;
  return (fitR * (camera.aspect < 1 ? 1.1 : 1.34)) / Math.sin(half);
}

// ---------------------------------------------------------------- movement
function movePlayer(dt, speed) {
  const { up, fwd, mv } = G;
  fwd.applyAxisAngle(up, -steer * CFG.turnRate * dt);
  // on slippery ground the direction of travel lags behind the heading, so you slide
  const slide = G.world.slideAt ? G.world.slideAt(up) : 0;
  if (slide > 0) mv.lerp(fwd, Math.min(1, dt * slide)).addScaledVector(up, -mv.dot(up)).normalize();
  else mv.copy(fwd);
  const axis = tmp2.crossVectors(up, mv).normalize();
  const ang = (speed * dt) / G.R;
  up.applyAxisAngle(axis, ang).normalize();
  fwd.applyAxisAngle(axis, ang).addScaledVector(up, -fwd.dot(up)).normalize();
  mv.applyAxisAngle(axis, ang).addScaledVector(up, -mv.dot(up)).normalize();
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
function placePlayer(dt) {
  // sample the surface around the player so it tilts with the ground
  const { up, fwd } = G, e = 2.2 / G.Rshown;
  const side = V().crossVectors(up, fwd).normalize();
  const pf = surfacePoint(up.clone().applyAxisAngle(side, e)), pb = surfacePoint(up.clone().applyAxisAngle(side, -e));
  const pl = surfacePoint(up.clone().applyAxisAngle(fwd, -e)), pr = surfacePoint(up.clone().applyAxisAngle(fwd, e));
  const f = pf.sub(pb).normalize(), s = pl.sub(pr).normalize();
  const n = V().crossVectors(f, s).normalize(); if (n.dot(up) < 0) n.negate();
  const sx = V().crossVectors(n, f).normalize();
  _m.makeBasis(sx, n, V().crossVectors(sx, n)); _q.setFromRotationMatrix(_m);
  playerQ.slerp(_q, Math.min(1, dt * 12));
  playerRoot.quaternion.copy(playerQ);
  surfacePoint(up, playerRoot.position);
}
function spawnPickup() {
  const w = G.world;
  let d;
  for (let tries = 0; tries < 12; tries++) {
    d = G.up.clone().applyAxisAngle(V().randomDirection().cross(G.up).normalize(), rand(0.18, 0.75)).normalize();
    if (!w.isBlocked || !w.isBlocked(d)) break;
  }
  const obj = w.makePickup(); scene.add(obj);
  pickups.push({ dir: d, obj, t: rand(0, 6) });
}

// ---------------------------------------------------------------- update
export function update(dt) {
  const playing = G.state === 'playing';
  if (G.state === 'paused') return;
  uTime.value += dt;
  const w = G.world;

  if (playing) { G.elapsed += dt; steer = G.botSteer !== undefined ? G.botSteer : readSteer(); }
  else if (G.state === 'title' || G.state === 'over') steer = Math.sin(performance.now() / 1700) * 0.5;
  else steer = 0;

  let speed = 0;
  if (G.state !== 'dying') {
    G.slowTimer = Math.max(0, G.slowTimer - dt);
    speed = Math.min(CFG.speedMax, CFG.speed + G.elapsed * 0.03) * (G.slowTimer > 0 ? 0.5 : 1);
    movePlayer(dt, speed);
  }
  G.Rshown += (G.R - G.Rshown) * Math.min(1, dt * 6);
  moon.scale.setScalar(G.Rshown);

  G.steerVis += (steer - G.steerVis) * Math.min(1, dt * 8);
  w.update(dt, { playing, speed, camUp });
  placePlayer(dt);
  if (w.key === 'meadow') {
    w.player.rotation.z = G.steerVis * 0.12;
    w.player.position.y = G.slowTimer > 0 ? Math.abs(Math.sin(performance.now() / 50)) * 0.4 : Math.sin(uTime.value * 18) * 0.04;
  }

  if (playing) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      const sc = G.spawnScale || 1, plan = w.spawn;
      if (plan) {
        spawnTimer = Math.max(plan.min, plan.base - G.elapsed * plan.ramp) * rand(0.85, 1.2) * sc;
        if (w.hazardCount() < plan.maxActive + (G.elapsed > 60 ? 1 : 0)) w.spawnHazard();
      } else {
        spawnTimer = Math.max(0.55, 2.1 - G.elapsed * 0.013) * rand(0.8, 1.2) * sc;
        let n = 1; if (G.elapsed > 35 && Math.random() < 0.35) n++; if (G.elapsed > 80 && Math.random() < 0.35) n++;
        for (let i = 0; i < n; i++) w.spawnHazard();
      }
    }
    pickupTimer -= dt;
    if (pickupTimer <= 0 && pickups.length < CFG.pickupMax) { spawnPickup(); pickupTimer = CFG.pickupEvery * rand(0.7, 1.3); }
  }

  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.t += dt;
    surfacePoint(p.dir, p.obj.position);
    p.obj.quaternion.setFromUnitVectors(Y_AXIS, p.dir);
    const ud = p.obj.userData;
    ud.spin.rotation.y = p.t * 1.5; ud.spin.position.y = Math.sin(p.t * 3) * 0.25;
    if (w.animPickup) w.animPickup(ud, p.t);
    if (playing && p.obj.position.distanceTo(playerRoot.position) < CFG.pickupRadius) {
      pickupCount++; G.R = Math.min(CFG.startRadius, G.R + CFG.growPerPickup); sfx.pickup();
      flashSprite(p.obj.position.clone(), w.pickupGlow, 8);
      disposeObj(p.obj); pickups.splice(i, 1);
    }
  }
  updateParticles(dt);

  // camera hovers above the player; heading = screen up
  camUp.lerp(G.up, Math.min(1, dt * 5)).normalize();
  camFwd.lerp(G.fwd, Math.min(1, dt * 3)); camFwd.addScaledVector(camUp, -camFwd.dot(camUp)).normalize();
  camera.position.copy(camUp).multiplyScalar(camDistance());
  G.shake = Math.max(0, G.shake - dt * 2);
  if (G.shake > 0) camera.position.add(tmp1.randomDirection().multiplyScalar(G.shake * 2.5));
  camera.up.copy(camFwd);
  camera.lookAt(tmp1.copy(camFwd).multiplyScalar(G.Rshown * 0.12));

  // key light from the top-left of the view; shadow box follows the player
  const right = tmp2.crossVectors(camFwd, camUp).normalize();
  const sunDir = tmp3.copy(camUp).multiplyScalar(0.62).addScaledVector(right, -0.95).addScaledVector(camFwd, 0.55).normalize();
  uSunDir.value.copy(sunDir);
  sun.target.position.copy(playerRoot.position);
  sun.position.copy(playerRoot.position).addScaledVector(sunDir, 120);

  if (playing) {
    $('score').textContent = score();
    $('shard-count').textContent = pickupCount;
    $('radius').textContent = Math.max(0, G.Rshown).toFixed(1);
    $('radius-fill').style.width = `${clamp((G.Rshown - CFG.minRadius) / (CFG.startRadius - CFG.minRadius), 0, 1) * 100}%`;
    $('radius-box').classList.toggle('danger', G.R < CFG.minRadius + 8);
  }
}

// ---------------------------------------------------------------- loop
export const render = () => (composer ? composer.render() : renderer.render(scene, camera));
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  update(dt); render();
  requestAnimationFrame(frame);
}

setWorld(params.get('world') || localStorage.getItem('crumble-world') || 'meadow');
setState('title');
if (params.has('autoplay')) {
  if (params.has('god')) G.godMode = true;
  startGame();
  // test hook: ?autoplay&sim=SECONDS fast-forwards the simulation (&bot steers automatically)
  const sim = Number(params.get('sim') || 0);
  for (let i = 0; i < sim * 60; i++) {
    if (params.has('bot')) G.botSteer = Math.sin(i / 50) > 0 ? -1 : 1;
    update(1 / 60);
  }
  delete G.botSteer;
}
if (!params.has('capture')) requestAnimationFrame(frame);
window.crumble = { G, startGame, setWorld, setState, update, render, resize, score, pickups, keys };
