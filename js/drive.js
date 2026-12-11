import * as THREE from 'three';
import { ITEMS, earningsFor } from './data.js';
import { makePart, bake, envFor } from './models.js';
import { World } from './world.js';
import { heightAt, startPose, WATER, CELL, nodeInfo, LANDMARKS, roadNear, biomeAt, cameraBoxesNear, zoneAt } from './terrain.js';
import { Vehicle } from './physics.js';
import { adminOn, adminNum, adminVal } from './state.js';
import { RoadEvents } from './events.js';
import { liveEvent, magnetOn } from './liveevent.js';
import { RaceSession } from './race.js';
import { Minimap } from './minimap.js';
import { engineStart, engineUpdate, engineStop, skidUpdate, sfx } from './audio.js';

const DT = 1 / 240;
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');
const BOLT_VALUE = 10;
// HUD writes go through a cache, so the page is only touched when a value really changes
// (rewriting a dozen labels every frame made the browser restyle the HUD every frame).
const _el = {}, _hud = {};
const hudEl = (id) => _el[id] || (_el[id] = $(id));
function hudText(id, v) { if (_hud[id] !== v) { _hud[id] = v; hudEl(id).textContent = v; } }
function hudStyle(id, prop, v) { const k = id + '|' + prop; if (_hud[k] !== v) { _hud[k] = v; hudEl(id).style[prop] = v; } }
function hudVar(id, prop, v) { const k = id + '|' + prop; if (_hud[k] !== v) { _hud[k] = v; hudEl(id).style.setProperty(prop, v); } }
function hudClass(id, cls, on) { const k = id + '.' + cls; if (_hud[k] !== on) { _hud[k] = on; hudEl(id).classList.toggle(cls, on); } }
const _fw = new THREE.Vector3();
const DISCOVERY_BONUS = 300;

function skyDome() {
  const g = new THREE.SphereGeometry(900, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x3d8fd6) }, mid: { value: new THREE.Color(0xa9d2ef) }, bot: { value: new THREE.Color(0xf6dcb0) }, sunDir: { value: new THREE.Vector3(-0.4, 0.75, -0.3).normalize() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 sunDir; varying vec3 vP;
      void main(){ float h = vP.y; vec3 c = h > 0.06 ? mix(mid, top, smoothstep(0.06, 0.6, h)) : mix(bot, mid, smoothstep(-0.05, 0.06, h));
      float s = max(dot(normalize(vP), sunDir), 0.0); c += vec3(1.0,0.9,0.7) * (pow(s, 600.0) * 2.0 + pow(s, 12.0) * 0.18);
      gl_FragColor = vec4(c,1.0); }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = -1;
  return mesh;
}
function starField() {
  const n = 700, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, y = 0.08 + Math.random() * 0.92, r = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(a) * r * 850; pos[i * 3 + 1] = y * 850; pos[i * 3 + 2] = Math.sin(a) * r * 850;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  p.visible = false; p.renderOrder = -1;
  return p;
}
// day, sunset and night looks for the sky and lights
const TOD = [
  { top: 0x3d8fd6, mid: 0xa9d2ef, bot: 0xf6dcb0, sun: 0xfff0d6, sunI: 2.6, hemi: 1.15, env: 0.35, tint: [1, 1, 1], dir: [-0.45, 0.81, -0.32] },
  { top: 0x2d4a8a, mid: 0xf29a5c, bot: 0xffc27a, sun: 0xffa060, sunI: 1.7, hemi: 0.72, env: 0.24, tint: [1, 0.74, 0.58], dir: [-0.62, 0.3, -0.72] },
  { top: 0x040818, mid: 0x0d1634, bot: 0x18203c, sun: 0x9fb8ff, sunI: 0.4, hemi: 0.2, env: 0.06, tint: [0.12, 0.15, 0.25], dir: [0.35, 0.7, 0.6] },
].map((t) => ({ ...t, top: new THREE.Color(t.top), mid: new THREE.Color(t.mid), bot: new THREE.Color(t.bot), sun: new THREE.Color(t.sun) }));
const _c1 = new THREE.Color(), _sd = new THREE.Vector3(), _hf = new THREE.Vector3();
function softSprite() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

class Particles {
  constructor(scene, n, size, opts = {}) {
    this.n = n; this.i = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.col = new Float32Array(n * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({ size, map: softSprite(), vertexColors: true, transparent: true, opacity: opts.opacity ?? 0.7, depthWrite: false, blending: opts.add ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.pts = new THREE.Points(g, this.mat);
    this.pts.frustumCulled = false;
    scene.add(this.pts);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.decay = opts.decay ?? 1.2;
    this.grav = opts.grav ?? 0;
  }
  emit(x, y, z, vx, vy, vz, c) {
    const k = this.i++ % this.n;
    this.pos[k * 3] = x; this.pos[k * 3 + 1] = y; this.pos[k * 3 + 2] = z;
    this.vel[k * 3] = vx; this.vel[k * 3 + 1] = vy; this.vel[k * 3 + 2] = vz;
    this.col[k * 3] = c.r; this.col[k * 3 + 1] = c.g; this.col[k * 3 + 2] = c.b;
    this.life[k] = 1;
  }
  update(dt) {
    for (let k = 0; k < this.n; k++) {
      if (this.life[k] <= 0) { this.pos[k * 3 + 1] = -9999; continue; }
      this.life[k] -= dt * this.decay;
      this.vel[k * 3 + 1] -= this.grav * dt;
      this.pos[k * 3] += this.vel[k * 3] * dt; this.pos[k * 3 + 1] += this.vel[k * 3 + 1] * dt; this.pos[k * 3 + 2] += this.vel[k * 3 + 2] * dt;
      const f = Math.max(0, this.life[k]);
      this.col[k * 3] *= 0.999; void f;
    }
    this.pts.geometry.attributes.position.needsUpdate = true;
    this.pts.geometry.attributes.color.needsUpdate = true;
  }
  clear() { this.life.fill(0); }
}

class SkidMarks {
  constructor(scene, n = 1400) {
    this.n = n; this.i = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 4 * 3).fill(-9999);
    const idx = new Uint32Array(n * 6);
    for (let q = 0; q < n; q++) { const a = q * 4; idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], q * 6); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x15151a, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  add(a, b, w) {
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
    if (l < 0.05 || l > 3) return;
    const px = (-dz / l) * w, pz = (dx / l) * w;
    const q = this.i++ % this.n, o = q * 12;
    const p = this.pos;
    p[o] = a.x + px; p[o + 1] = a.y + 0.04; p[o + 2] = a.z + pz;
    p[o + 3] = a.x - px; p[o + 4] = a.y + 0.04; p[o + 5] = a.z - pz;
    p[o + 6] = b.x + px; p[o + 7] = b.y + 0.04; p[o + 8] = b.z + pz;
    p[o + 9] = b.x - px; p[o + 10] = b.y + 0.04; p[o + 11] = b.z - pz;
    this.dirty = true;
  }
  flush() { if (this.dirty) { this.mesh.geometry.attributes.position.needsUpdate = true; this.dirty = false; } }
  clear() { this.pos.fill(-9999); this.dirty = true; this.flush(); }
}

const SURF_COL = { sand: new THREE.Color(0xe8c79a), dirt: new THREE.Color(0xb08a5a), grass: new THREE.Color(0x9ab06a), snow: new THREE.Color(0xffffff), asphalt: new THREE.Color(0xd8d8dc) };

const _cf = new THREE.Vector3(), _cb = [];
// first entry (0..1) of segment a->b into any oriented box, or 1 if clear
function segmentBoxes(a, b, boxes) {
  let best = 1;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  for (const B of boxes) {
    // into box space (same rotation convention as the physics)
    const ox = a.x - B.x, oz = a.z - B.z;
    const lx = ox * B.c - oz * B.s, lz = ox * B.s + oz * B.c;
    const ldx = dx * B.c - dz * B.s, ldz = dx * B.s + dz * B.c;
    let t0 = 0, t1 = best;
    const slab = (o, d, lo, hi) => {
      if (Math.abs(d) < 1e-6) return o >= lo && o <= hi;
      let ta = (lo - o) / d, tb = (hi - o) / d;
      if (ta > tb) { const t = ta; ta = tb; tb = t; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      return t0 <= t1;
    };
    if (!slab(lx, ldx, -B.hx, B.hx) || !slab(lz, ldz, -B.hz, B.hz) || !slab(a.y, dy, B.y0, B.y0 + B.h)) continue;
    if (t0 > 0 && t0 < best) best = t0;
  }
  return best;
}
export class DriveMode {
  constructor(renderer, hooks) {
    this.renderer = renderer;
    this.hooks = hooks; // { onRunEnd(result), getDiscovered(), onDiscover(key, name) }
    this.scene = new THREE.Scene();
    this.fogCol = new THREE.Color(0xf2dcb6);
    this.scene.fog = new THREE.Fog(this.fogCol.clone(), 140, 520); // biome colour × time-of-day tint
    this.scene.environment = envFor(renderer);
    this.scene.environmentIntensity = 0.35;
    this.sky = skyDome();
    this.scene.add(this.sky);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.2, 1600);
    this.hemi = new THREE.HemisphereLight(0xdcecff, 0xb98a5c, 1.15);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 260 });
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    // time of day (admin / Night Drive): headlights, and stars on the sky dome
    this.head = new THREE.SpotLight(0xfff1c8, 0, 120, 0.6, 0.55, 1);
    this.head.visible = false; // only switched on at night, so daytime shaders don't pay for it
    this.scene.add(this.head, this.head.target);
    this.stars = starField();
    this.sky.add(this.stars);
    this.tod = 0;
    this.world = new World(this.scene);
    this.input = { throttle: 0, brake: false, steer: 0, boost: false, handbrake: false };
    this.keys = new Set();
    this.touch = {};
    this.active = false;
    this.camMode = 0;
    this.look = { yaw: 0, pitch: 0, t: 0, zoom: 1 };
    this.dust = new Particles(this.scene, 260, 1.5, { opacity: 0.55, decay: 0.9 });
    this.sparks = new Particles(this.scene, 120, 0.25, { add: true, opacity: 1, decay: 2.5, grav: 12 });
    this.skids = new SkidMarks(this.scene);
    this.minimap = new Minimap($('minimap'));
    this.events = new RoadEvents(this);
    this.bindInput();
  }

  bindInput() {
    window.addEventListener('keydown', (e) => {
      if (!this.active || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || document.querySelector('#modal-root .backdrop')) return;
      this.keys.add(e.code);
      if (e.code === 'KeyJ') this.rocketJump();
      if (e.code === 'KeyR') this.tryRightUp();
      if (e.code === 'KeyC') this.cycleCam();
      if (e.code === 'Escape') this.finish('Ended the run');
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.querySelectorAll('[data-touch]').forEach((b) => {
      const k = b.dataset.touch;
      const on = (e) => { e.preventDefault(); this.touch[k] = true; b.classList.add('on'); if (k === 'flip') this.tryRightUp(); if (k === 'cam') this.cycleCam(); };
      const off = (e) => { e.preventDefault(); this.touch[k] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointerleave', off);
      b.addEventListener('pointercancel', off);
    });
    // drag to look around, wheel to zoom
    const el = this.renderer.domElement;
    let drag = null;
    el.addEventListener('pointerdown', (e) => { if (this.active) drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId || !this.active) return;
      this.look.yaw -= (e.clientX - drag.x) * 0.008;
      this.look.pitch = THREE.MathUtils.clamp(this.look.pitch + (e.clientY - drag.y) * 0.005, -0.3, 0.9);
      drag.x = e.clientX; drag.y = e.clientY;
      this.look.t = 1.6;
    });
    const end = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => { if (!this.active) return; this.look.zoom = THREE.MathUtils.clamp(this.look.zoom * (1 + Math.sign(e.deltaY) * 0.1), 0.6, 2.2); }, { passive: true });
  }
  // day → sunset → night, eased so a change fades in over a couple of seconds
  timeOfDay(dt, veh) {
    const want = liveEvent() === 'night' ? 2 : adminVal('tod', 0);
    if (Math.abs(want - this.tod) < 0.002 && this._todDone) { this.scene.fog.color.copy(this.fogCol).multiply(this._tint); return this.placeHead(veh); }
    this.tod += (want - this.tod) * Math.min(1, dt * 0.9);
    if (Math.abs(want - this.tod) < 0.002) this.tod = want;
    const i = Math.min(1, Math.floor(this.tod)), f = this.tod - i, A = TOD[i], B = TOD[i + 1];
    const u = this.sky.material.uniforms;
    u.top.value.copy(A.top).lerp(B.top, f); u.mid.value.copy(A.mid).lerp(B.mid, f); u.bot.value.copy(A.bot).lerp(B.bot, f);
    _sd.set(...A.dir).lerp(_hf.set(...B.dir), f).normalize();
    u.sunDir.value.copy(_sd).setY(Math.max(0.12, _sd.y - (this.tod > 0.5 && this.tod < 1.5 ? 0.15 : 0))).normalize();
    this.sunDir = _sd.clone();
    this.sun.color.copy(A.sun).lerp(B.sun, f);
    this.sun.intensity = A.sunI + (B.sunI - A.sunI) * f;
    this.hemi.intensity = A.hemi + (B.hemi - A.hemi) * f;
    this.scene.environmentIntensity = A.env + (B.env - A.env) * f;
    this._tint = (this._tint || new THREE.Color()).setRGB(A.tint[0] + (B.tint[0] - A.tint[0]) * f, A.tint[1] + (B.tint[1] - A.tint[1]) * f, A.tint[2] + (B.tint[2] - A.tint[2]) * f);
    this.scene.fog.color.copy(this.fogCol).multiply(this._tint);
    const night = Math.max(0, this.tod - 1);
    this.stars.material.opacity = night; this.stars.visible = night > 0.02;
    this.head.visible = night > 0.3; this.head.intensity = 70 * night;
    this._todDone = this.tod === want;
    this.placeHead(veh);
  }
  placeHead(veh) {
    if (!this.head.visible) return;
    veh.forward(_hf);
    this.head.position.set(veh.p.x + _hf.x * 2, veh.p.y + 1.4, veh.p.z + _hf.z * 2);
    this.head.target.position.set(veh.p.x + _hf.x * 26, veh.p.y - 1.5, veh.p.z + _hf.z * 26);
  }
  // admin: J launches the car into the air
  rocketJump() {
    if (!this.vehicle || this.ended || !adminOn('jump') || this.time - (this._jumpAt || -9) < 0.8) return;
    this._jumpAt = this.time;
    this.vehicle.v.y = Math.max(this.vehicle.v.y, 0) + 13;
    this.shake = Math.max(this.shake || 0, 0.4);
    sfx('whoosh');
  }
  cycleCam() {
    this.camMode = (this.camMode + 1) % 3;
    this.message(['CHASE CAM', 'FAR CAM', 'HOOD CAM'][this.camMode], 0.8);
    this.camPos = null;
  }

  readInput() {
    const k = this.keys, t = this.touch;
    const gas = k.has('KeyW') || k.has('ArrowUp') || t.gas;
    const brake = k.has('KeyS') || k.has('ArrowDown') || t.brake;
    const left = k.has('KeyA') || k.has('ArrowLeft') || t.left;
    const right = k.has('KeyD') || k.has('ArrowRight') || t.right;
    this.input.throttle = gas ? 1 : 0;
    this.input.brake = !!brake;
    const want = (left ? 1 : 0) - (right ? 1 : 0);
    // smooth keyboard steering so taps don't twitch the car
    this.input.steer += (want - this.input.steer) * Math.min(1, (want === 0 ? 10 : 6) * (this._dt || 0.016));
    this.input.boost = !!(k.has('ShiftLeft') || k.has('ShiftRight') || t.boost);
    this.input.handbrake = !!(k.has('Space') || t.hand);
  }

  buildCarMesh(spec) {
    const car = new THREE.Group();
    const com = spec.com;
    this.wheelMeshes = [];
    this.flames = [];
    const has = new Set(spec.parts.map((p) => `${p.x},${p.y},${p.z}`));
    for (const p of spec.parts) {
      const d = ITEMS[p.id];
      const m = makePart(p.id, { color: p.color, rot: p.rot });
      m.position.set(p.x - com.x, p.y + 0.5 - com.y, p.z - com.z);
      if (d.cat === 'wheel') {
        const wg = m.getObjectByName('wheel');
        const l = has.has(`${p.x + 1},${p.y},${p.z}`), r = has.has(`${p.x - 1},${p.y},${p.z}`);
        if (l && !r) wg.position.x = -0.1; else if (r && !l) wg.position.x = 0.1;
        this.wheelMeshes.push({ g: wg, spin: wg.getObjectByName('spin') });
      }
      if (d.cat === 'booster') this.flames.push(m.getObjectByName('flame'));
      car.add(m);
    }
    bake(car, undefined, { pbr: true });
    car.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (!o.geometry.userData.shared) o.geometry.userData.merged = true; } });
    return car;
  }

  start(spec, opts = {}) {
    this.spec = spec;
    if (this.race) { this.race.dispose(); this.race = null; }
    if (this.car) {
      this.scene.remove(this.car);
      // free the last run's merged car on the GPU (repeated runs used to pile these up)
      this.car.traverse((o) => { if (o.isMesh && o.geometry.userData.merged) o.geometry.dispose(); });
    }
    this.car = this.buildCarMesh(spec);
    this.scene.add(this.car);
    let minY = 0;
    for (const c of spec.cells) minY = Math.min(minY, c.y - c.rad);
    for (const w of spec.wheels) minY = Math.min(minY, w.y - w.hang - w.r);
    const pose = startPose();
    // online race: a starting grid, two abreast, so racers don't spawn inside each other
    let sx = pose.x, sz = pose.z;
    if (opts.race) {
      const gi = Math.max(0, opts.race.racers.findIndex((r) => r.id === opts.meId));
      const fx = Math.sin(pose.yaw), fz = Math.cos(pose.yaw), side = gi % 2 ? 1 : -1, row = Math.floor(gi / 2);
      sx += fz * side * 3.2 - fx * row * 9; sz += -fx * side * 3.2 - fz * row * 9;
    }
    const start = new THREE.Vector3(sx, heightAt(sx, sz) - minY + 0.15, sz);
    this.vehicle = new Vehicle(spec, start, pose.yaw);
    this.vehicle.infFuel = adminOn('infFuel');
    this.vehicle.god = adminOn('god');
    this.baseP = this.vehicle.P; // admin power and admin events scale this every frame
    this.world.reset();
    this.world.update(sx, sz, 0, this.discovered());
    this.distance = 0;
    this.startZ = pose.z;
    this.zoneIdx = 0;
    this.bonus = 0;
    this.boltsGot = 0;
    this.found = [];
    this.loot = [];
    this.mult = 1;
    this.usedStations = new Set();
    this.time = 0;
    this.acc = 0;
    this.stillTime = 0;
    this.flipTime = 0;
    this.sinkTime = 0;
    this.flipsLeft = 3;
    this.ended = false;
    this.maxSpeed = 0;
    this.bestAir = 0;
    this.camPos = null;
    this.shake = 0;
    this.zone = '';
    this.lastXZ = [start.x, start.z];
    this.look = { yaw: 0, pitch: 0, t: 0, zoom: this.look.zoom };
    this.active = true;
    this.keys.clear();
    this.touch = {};
    this.input.steer = 0;
    this.dust.clear(); this.sparks.clear(); this.skids.clear();
    this.prevCp = this.vehicle.wheels.map(() => null);
    document.querySelectorAll('[data-touch]').forEach((b) => b.classList.remove('on'));
    $('hud-boost-wrap').hidden = !(spec.thrust > 0);
    $('hud-flip').textContent = `R flip (${this.flipsLeft})`;
    $('hud-zone').className = 'hud-zone';
    this.events.reset(!opts.race); // road events and stunt bonuses are for solo runs
    if (opts.race) this.race = new RaceSession(this, opts.race);
    else this.message('GO!', 1.2);
    engineStart();
  }
  discovered() { return (this.hooks.getDiscovered && this.hooks.getDiscovered()) || {}; }

  // admin: jump ahead to the road at a given distance north of the start
  warpTo(dist) {
    const z = this.startZ + Math.max(0, dist) + 25;
    let q = roadNear(this.vehicle.p.x, z, 400);
    for (let i = 0; i < 3 && q.edge; i++) q = roadNear(q.edge.xs[q.k], z, 80);
    if (!q.edge) return;
    const e = q.edge, k = Math.min(q.k, e.n - 2);
    let yaw = Math.atan2(e.xs[k + 1] - e.xs[k], e.zs[k + 1] - e.zs[k]);
    if (Math.cos(yaw) < 0) yaw += Math.PI; // always face on up the road
    this.teleport(e.xs[k], e.zs[k], yaw);
    this.world.update(e.xs[k], e.zs[k], 0, this.discovered());
  }

  // used by tests / debugging: drop the car at a spot facing a direction
  teleport(x, z, yaw = 0) {
    const v = this.vehicle;
    v.p.set(x, Math.max(heightAt(x, z), WATER) + v.radius + 0.5, z);
    v.v.set(0, 0, 0); v.w.set(0, 0, 0);
    v.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.lastXZ = [x, z];
    this.camPos = null; this.camDir = null;
  }

  tryRightUp() {
    if (!this.vehicle || this.ended) return;
    const up = this.vehicle.upVec(new THREE.Vector3());
    if (up.y > 0.6 && this.vehicle.grounded) return;
    if (this.flipsLeft <= 0 && !adminOn('flips')) { this.message('No flips left', 1); return; }
    if (!adminOn('flips')) this.flipsLeft--;
    $('hud-flip').textContent = `R flip (${this.flipsLeft})`;
    this.vehicle.rightUp();
    this.lastXZ = [this.vehicle.p.x, this.vehicle.p.z];
    this.flipTime = 0;
  }

  message(text, secs = 1.5, cls = '') {
    const el = $('hud-msg');
    el.textContent = text;
    el.className = `hud-msg show ${cls}`;
    clearTimeout(this._msgT);
    this._msgT = setTimeout(() => (el.className = 'hud-msg'), secs * 1000);
  }
  zoneBanner(title, sub) {
    const el = $('hud-zone');
    el.innerHTML = `<b>${title}</b><span>${sub}</span>`;
    el.className = 'hud-zone show';
    clearTimeout(this._zoneT);
    this._zoneT = setTimeout(() => (el.className = 'hud-zone'), 3200);
  }
  popText(text, cls = '') {
    const el = document.createElement('div');
    el.className = `pop ${cls}`;
    el.textContent = text;
    $('pops').appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }

  finish(reason) {
    if (this.ended) return;
    this.ended = true;
    this.active = false;
    engineStop();
    const distance = Math.max(0, Math.floor(this.distance));
    if (this.race) this.race.end();
    const mult = this.race ? 1 : this.mult;
    this.hooks.onRunEnd({ race: this.race, distance, earned: (earningsFor(distance) + this.bonus) * mult, mult, bonus: this.bonus, bolts: this.boltsGot, found: this.found, loot: this.loot, stunts: this.events.total, events: this.events.count, reason, maxSpeed: this.maxSpeed, bestAir: this.bestAir });
  }

  // pickups, gas stations, discoveries, town banners
  checkWorld(dt) {
    const veh = this.vehicle;
    if (veh.knocked.length) {
      for (const cy of veh.knocked) this.world.knockLamp(cy);
      veh.knocked.length = 0;
      sfx('clang');
      this.shake = Math.max(this.shake || 0, 0.25);
    }
    for (const p of this.world.collect(veh.p, magnetOn() ? 10 : Math.max(1.4, veh.radius * 0.8))) {
      if (p.kind === 'bolt') { this.bonus += BOLT_VALUE; this.boltsGot++; sfx('pickup'); this.popText(`+${BOLT_VALUE}`, 'gold'); }
      else { veh.refuel(this.spec.fuelCap * 0.35); sfx('refuel'); this.message('FUEL +35%', 1.2); }
    }
    const disc = this.discovered();
    const ci = Math.round(veh.p.x / CELL), cj = Math.round(veh.p.z / CELL);
    let town = null;
    this.refueling = false;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const N = nodeInfo(i, j);
      if (N.kind === 'town' && Math.hypot(N.x - veh.p.x, N.z - veh.p.z) < 170) town = N;
      if (N.gas && !this.usedStations.has(N.key) && Math.hypot(N.gas.x - veh.p.x, N.gas.z - veh.p.z) < N.gas.r) {
        if (veh.speed() < 9) {
          this.refueling = true;
          veh.refuel(this.spec.fuelCap * 0.3 * dt);
          if (!this._fuelSnd || this._fuelSnd < 0) { sfx('click'); this._fuelSnd = 0.25; }
          this._fuelSnd -= dt;
          if (veh.fuel >= this.spec.fuelCap - 0.01) { this.usedStations.add(N.key); sfx('refuel'); this.message('TANK FULL', 1.4); }
        } else if (!this._gasHint) { this._gasHint = true; this.message('Slow down to refuel', 1.2); setTimeout(() => (this._gasHint = false), 2500); }
      }
      if (N.landmark && !disc[N.landmark.key] && Math.hypot(N.landmark.x - veh.p.x, N.landmark.z - veh.p.z) < 75) {
        this.bonus += DISCOVERY_BONUS;
        this.found.push(N.landmark.name);
        this.hooks.onDiscover && this.hooks.onDiscover(N.landmark.key, N.landmark.name);
        sfx('discover');
        this.zoneBanner(`${LANDMARKS[N.landmark.type].icon} ${N.landmark.name}`, `DISCOVERED · +${DISCOVERY_BONUS} BOLTS`);
        $('hud-zone').classList.add('gold');
      }
    }
    const name = town ? town.name : '';
    if (name !== this.zone) {
      this.zone = name;
      if (name) this.zoneBanner(name, `TOWN · ${zoneAt(town.z).name.toUpperCase()}`);
    }
    $('hud-refuel').classList.toggle('show', this.refueling);
  }

  update(dt) {
    if (!this.vehicle) return;
    this._dt = dt;
    if (this.active) this.readInput();
    if (this.race && !this.ended) this.race.control(this.input);
    const veh = this.vehicle;
    if (!this.ended) {
      // admin cheats and admin events can switch on and off mid-run
      const live = liveEvent();
      veh.grav = adminOn('lowGrav') || live === 'moon' ? 0.3 : 1;
      veh.P = this.baseP * adminNum('power') * (live === 'turbo' ? 2 : 1);
      veh.god = adminOn('god') || live === 'iron';
      veh.infFuel = adminOn('infFuel') || live === 'fuel';
      if (live === 'double') this.mult = Math.max(this.mult, 2);
      if (live === 'triple') this.mult = Math.max(this.mult, 3);
      this.acc += Math.min(dt, 1);
      let steps = 0;
      const prevHealth = veh.health;
      while (this.acc >= DT && steps < 240) {
        veh.step(DT, this.input);
        this.acc -= DT;
        steps++;
      }
      if (this.acc >= DT) this.acc = 0; // too far behind: drop the rest rather than spiral
      this.time += dt;
      // distance is how far along the road (north) the car has got
      this.distance = Math.max(this.distance, veh.p.z - this.startZ);
      const Z = zoneAt(veh.p.z);
      if (Z.index !== this.zoneIdx) {
        if (Z.index > this.zoneIdx) { this.zoneBanner(Z.name, `ZONE ${Z.index + 1} · ${(Z.start / 1000).toFixed(1)} KM`); sfx('discover'); }
        this.zoneIdx = Z.index;
      }
      const sp = veh.speed();
      this.maxSpeed = Math.max(this.maxSpeed, sp);
      if (!veh.grounded) this.bestAir = Math.max(this.bestAir, veh.airTime);
      if (veh.health < prevHealth) {
        sfx('crash');
        this.shake = Math.min(1, (prevHealth - veh.health) / 60);
        if (veh.lastHit && veh.lastHit.kind === 'traffic' && !this._honk) { this._honk = true; this.message('WATCH THE TRAFFIC!', 1, 'bad'); setTimeout(() => (this._honk = false), 2000); }
      }
      this.checkWorld(dt);
      this.events.update(dt); // scenery always; events only in solo runs
      if (this.race) this.race.update(dt);
      if (this.ended) return;
      // end conditions
      if (veh.health <= 0) { this.message('WRECKED!', 2, 'bad'); this.finish('Wrecked'); }
      const up = veh.upVec(new THREE.Vector3());
      if (up.y < 0.3 && sp < 3) this.flipTime += dt; else this.flipTime = 0;
      if (this.flipTime > 1.2 && this.flipsLeft > 0 && this.flipTime < 1.3) this.message('Press R to flip back', 2);
      if (this.flipTime > 5) { this.message('FLIPPED!', 2, 'bad'); this.finish('Flipped over'); }
      if (veh.submerged > 0.6) { this.sinkTime += dt; if (this.sinkTime > 0.3 && this.sinkTime < 0.35) this.message('SPLASH!', 1.2, 'bad'); }
      else this.sinkTime = 0;
      if (this.sinkTime > 2.5) this.finish('Sank in a lake');
      if (veh.fuel <= 0) {
        if (!this._outMsg) { this._outMsg = true; this.message('OUT OF FUEL', 2.5, 'bad'); }
        if (sp < 0.6 && veh.grounded) this.stillTime += dt; else this.stillTime = 0;
        if (this.stillTime > 1.5) this.finish('Out of fuel');
      } else this._outMsg = false;
      if (veh.fuel > 0 && sp < 0.4 && this.time > 4 && !this.refueling) { this.stuckTime = (this.stuckTime || 0) + dt; if (this.stuckTime > 15) this.finish('Stuck'); }
      else this.stuckTime = 0;
      if (veh.p.y < -200) this.finish('Fell off the world');
      engineUpdate(sp, this.input.throttle && veh.fuel > 0 ? 1 : 0, veh.boosting, veh.fuel > 0, veh.rpm);
      skidUpdate(veh.grounded && sp > 3 ? veh.slip : 0);
      this.effects(dt);
    }
    else if (this.race) this.race.update(dt); // keep the other racers moving behind the results
    this.dust.update(dt);
    this.sparks.update(dt);
    this.skids.flush();
    this.world.traffic.level = liveEvent() === 'rushhour' ? 3 : adminVal('traffic', 1);
    this.world.update(veh.p.x, veh.p.z, dt, this.discovered());

    // sync visuals
    this.car.position.copy(veh.p);
    this.car.quaternion.copy(veh.q);
    veh.wheels.forEach((w, i) => {
      const m = this.wheelMeshes[i];
      if (!m) return;
      m.g.position.y += (-w.curHang - m.g.position.y) * 0.5;
      m.g.rotation.y = w.steerAngle;
      if (m.spin) m.spin.rotation.x = w.spin;
    });
    for (const f of this.flames) {
      if (!f) continue;
      f.visible = veh.boosting;
      if (f.visible) f.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    }
    this.updateCamera(dt);
    this.updateHud();
  }

  effects(dt) {
    const veh = this.vehicle;
    const sp = veh.speed();
    veh.wheels.forEach((w, i) => {
      if (!w.contact) { this.prevCp[i] = null; return; }
      const cp = w.cp;
      // skid marks
      if (w.slip > 0.25 && sp > 3 && w.surface !== 'snow') {
        if (this.prevCp[i]) this.skids.add(this.prevCp[i], cp, Math.min(0.35, w.r * 0.35));
        this.prevCp[i] = cp.clone();
      } else this.prevCp[i] = null;
      // dust / smoke by surface
      const loose = w.surface !== 'asphalt';
      const rate = loose ? Math.min(1, sp / 25) * 0.7 : w.slip > 0.3 ? w.slip * 0.8 : 0;
      if (Math.random() < rate) {
        const c = SURF_COL[w.surface] || SURF_COL.sand;
        this.dust.emit(cp.x + (Math.random() - 0.5) * 0.6, cp.y + 0.15, cp.z + (Math.random() - 0.5) * 0.6, -veh.v.x * 0.15 + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.6, -veh.v.z * 0.15 + (Math.random() - 0.5) * 2, c);
      }
    });
    if (veh.scrape > 5) {
      const n = Math.min(6, Math.floor(veh.scrape / 4));
      const c = new THREE.Color(0xffb040);
      for (let k = 0; k < n; k++) this.sparks.emit(veh.scrapePos.x, veh.scrapePos.y, veh.scrapePos.z, -veh.v.x * 0.3 + (Math.random() - 0.5) * 5, 2 + Math.random() * 4, -veh.v.z * 0.3 + (Math.random() - 0.5) * 5, c);
    }
    if (veh.submerged > 0 && sp > 2) {
      const c = new THREE.Color(0xcfe8ff);
      for (let k = 0; k < 3; k++) this.dust.emit(veh.p.x + (Math.random() - 0.5) * 3, WATER + 0.2, veh.p.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 4, 2 + Math.random() * 3, (Math.random() - 0.5) * 4, c);
    }
  }

  updateCamera(dt) {
    const veh = this.vehicle;
    const fwd = veh.forward(new THREE.Vector3());
    const flat = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (flat.lengthSq() < 0.01) flat.set(0, 0, 1);
    flat.normalize();
    const vflat = new THREE.Vector3(veh.v.x, 0, veh.v.z);
    if (vflat.length() > 4 && vflat.dot(flat) > 0) flat.lerp(vflat.normalize(), 0.3).normalize();
    // smoothed heading so the camera swings rather than snaps
    if (!this.camDir) this.camDir = flat.clone();
    this.camDir.lerp(flat, 1 - Math.exp(-dt * 3.5)).normalize();
    if (this.look.t > 0) this.look.t -= dt;
    else { this.look.yaw *= Math.exp(-dt * 2.5); this.look.pitch *= Math.exp(-dt * 2.5); }
    const dir = this.camDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.look.yaw);
    const R = veh.radius;
    if (this.camMode === 2) {
      const up = veh.upVec(new THREE.Vector3());
      const eye = veh.p.clone().addScaledVector(up, R * 0.5 + 0.6).addScaledVector(fwd, R * 0.3);
      this.camera.position.copy(eye);
      const d2 = fwd.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.look.yaw);
      const tgt = eye.clone().addScaledVector(d2, 10);
      tgt.y -= this.look.pitch * 6;
      this.camera.up.copy(up);
      this.camera.lookAt(tgt);
      this.camera.up.set(0, 1, 0);
    } else {
      const far = this.camMode === 1 ? 1.7 : 1;
      const dist = (5 + R * 1.7) * far * this.look.zoom;
      const hgt = (2.2 + R * 0.7) * far * this.look.zoom + Math.sin(this.look.pitch) * dist;
      const want = veh.p.clone().addScaledVector(dir, -dist * Math.cos(this.look.pitch * 0.8));
      want.y = Math.max(veh.p.y + hgt, heightAt(want.x, want.z) + 1.5, WATER + 1);
      if (!this.camPos) this.camPos = want.clone();
      this.camPos.lerp(want, 1 - Math.exp(-dt * 6));
      // keep buildings and canopies from blocking the view: pull the camera in toward the car
      const focus = _cf.set(veh.p.x, veh.p.y + 1, veh.p.z);
      const hitT = segmentBoxes(focus, this.camPos, cameraBoxesNear(veh.p.x, veh.p.z, dist + 4, _cb));
      const clipT = hitT < 1 ? Math.max(0.12, hitT - 0.06) : 1;
      this.camClip = clipT < (this.camClip ?? 1) ? clipT : Math.min(clipT, (this.camClip ?? 1) + dt * 1.5);
      this.camera.position.copy(focus).lerp(this.camPos, this.camClip);
      const ahead = Math.min(8, veh.speed() * 0.25);
      this.camera.lookAt(veh.p.x + dir.x * (3 + ahead), veh.p.y + 1, veh.p.z + dir.z * (3 + ahead));
    }
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.6;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.6;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    const fov = 62 + Math.min(16, veh.speed() * 0.2) + (veh.boosting ? 6 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.1) { this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4); this.camera.updateProjectionMatrix(); }
    this.sky.position.copy(this.camera.position);
    const sd = this.sunDir || _sd.set(-0.45, 0.81, -0.32);
    this.sun.position.set(veh.p.x + sd.x * 110, veh.p.y + Math.max(0.3, sd.y) * 110, veh.p.z + sd.z * 110);
    this.sun.target.position.copy(veh.p);
    // fog tint follows the biome
    if (!this._fogT || this._fogT < 0) {
      this._fogT = 0.5;
      const w = biomeAt(veh.p.x, veh.p.z, {});
      const target = new THREE.Color(0xf2dcb6).multiplyScalar(w.desert).add(new THREE.Color(0xcfe0e8).multiplyScalar(w.grass + w.forest)).add(new THREE.Color(0xe4ecf4).multiplyScalar(w.snow));
      this.fogTarget = target;
    }
    this._fogT -= dt;
    if (this.fogTarget) this.fogCol.lerp(this.fogTarget, Math.min(1, dt));
    this.timeOfDay(dt, veh);
  }

  updateHud() {
    const veh = this.vehicle;
    const spec = this.spec;
    hudText('hud-dist', `${fmt(this.distance)} m`);
    hudText('hud-earn', `+${fmt((earningsFor(this.distance) + this.bonus) * (this.race ? 1 : this.mult))}${!this.race && this.mult > 1 ? ` ×${this.mult}` : ''}`);
    const kmh = veh.speed() * 3.6;
    hudText('hud-speed', fmt(kmh));
    hudText('hud-gear', String(veh.v.dot(veh.forward(_fw)) < -0.5 && this.input.brake ? 'R' : veh.gear));
    hudStyle('hud-needle', 'transform', `rotate(${(-120 + Math.min(240, (kmh / 300) * 240)).toFixed(1)}deg)`);
    const fuelPct = spec.fuelCap ? (veh.fuel / spec.fuelCap) * 100 : 0;
    hudVar('hud-fuel', '--p', fuelPct.toFixed(1));
    hudText('hud-fuel-txt', `${veh.fuel.toFixed(1)} / ${spec.fuelCap} L`);
    hudClass('hud-fuel', 'low', fuelPct < 20);
    const hpPct = (veh.health / spec.health) * 100;
    hudStyle('hud-health-bar', 'width', `${hpPct.toFixed(1)}%`);
    hudClass('hud-health-bar', 'low', hpPct < 30);
    if (spec.thrust > 0) hudStyle('hud-boost-bar', 'width', `${((veh.boostLeft / spec.boostImpulse) * 100).toFixed(1)}%`);
    if (!veh.grounded && veh.airTime > 0.6) { hudText('hud-air', `AIR ${veh.airTime.toFixed(1)}s`); hudClass('hud-air', 'show', true); }
    else hudClass('hud-air', 'show', false);
    this._mm = (this._mm || 0) + 1;
    if (this._mm % 3 === 0) {
      const f = veh.forward(_fw);
      const cars = this.world.traffic.cars.map((c) => c.mesh.position);
      this.minimap.draw(veh.p.x, veh.p.z, Math.atan2(f.x, f.z), this.discovered(), cars);
      const rq = roadNear(veh.p.x, veh.p.z);
      hudText('hud-road', zoneAt(veh.p.z).name.toUpperCase() + (rq.edge && rq.d < rq.hw + 1 ? '' : ' · OFF ROAD'));
    }
  }

  exit() {
    this.active = false;
    this.events.reset(false);
    if (this.race) { this.race.dispose(); this.race = null; }
    engineStop();
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
