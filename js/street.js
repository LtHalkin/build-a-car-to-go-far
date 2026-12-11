// Garage Row: when online, every player's garage sits side by side along one street.
// Each player sees their own garage in the middle; neighbours' plots are placed by slot.
import * as THREE from 'three';
import { ITEMS } from './data.js';
import { GRID, state, computeSpec } from './state.js';
import { makePart, mat, bake, matteify } from './models.js';
import { makeAvatar } from './avatar.js';
import { LIFT } from './garage.js';
import { net } from './net.js';

export const SPACING = 96;
const STREET_Z = 39;
const SHIRTS = ['#2e6be0', '#d8352a', '#2e9a5a', '#8a55d0', '#e8a81a', '#1aa3b8', '#e0559a', '#555b66', '#ff7a1a', '#6a8f2a'];
const HATS = [0xff7a1a, 0x1b1f2a, 0xf4efe6, 0x2e6be0, 0xd8352a, 0x2e9a5a];
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export const validBuild = (b) => (Array.isArray(b) ? b.filter((p) => p && ITEMS[p.id]) : []);

export function avatarFor(name) {
  const h = hash(name || '?');
  return makeAvatar({ shirt: SHIRTS[h % SHIRTS.length], accent: SHIRTS[(h >>> 5) % SHIRTS.length], hat: HATS[(h >>> 9) % HATS.length], label: (name || '?')[0].toUpperCase() });
}

// a sprite label: name tags and chat bubbles
export function labelSprite(text, { bg = 'rgba(20,24,34,0.78)', fg = '#fff', size = 34, maxW = 560, h = 0.42 } = {}) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = `800 ${size}px Rubik, sans-serif`;
  let t = text;
  while (g.measureText(t).width > maxW - 32 && t.length > 3) t = t.slice(0, -2);
  if (t !== text) t += '…';
  const w = Math.ceil(g.measureText(t).width) + 32, hh = size + 22;
  c.width = w; c.height = hh;
  g.font = `800 ${size}px Rubik, sans-serif`;
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(0, 0, w, hh, hh / 2); g.fill();
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(t, w / 2, hh / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set((h * w) / hh, h, 1);
  s.renderOrder = 10;
  return s;
}
const disposeSprite = (s) => { if (!s) return; s.material.map.dispose(); s.material.dispose(); };

// a car as one baked group, placed like the build pad shows it (or centred on its mass for driving)
export function carGroup(build, { centred = false } = {}) {
  const parts = validBuild(build);
  const g = new THREE.Group();
  if (!parts.length) return g;
  const spec = centred ? computeSpec(parts) : null;
  const list = centred ? spec.parts : parts;
  const off = centred ? spec.com : { x: 0, y: 0, z: 0 };
  const has = new Set(list.map((p) => `${p.x},${p.y},${p.z}`));
  for (const p of list) {
    const m = makePart(p.id, { color: p.color, rot: p.rot });
    m.position.set(p.x - off.x, p.y + 0.5 - off.y, p.z - off.z);
    const d = ITEMS[p.id];
    if (d.cat === 'wheel') {
      const wg = m.getObjectByName('wheel');
      if (wg) {
        wg.position.y = -Math.max(0.05, 0.65 - 0.5 * d.r);
        const l = has.has(`${p.x + 1},${p.y},${p.z}`), r = has.has(`${p.x - 1},${p.y},${p.z}`);
        if (l && !r) wg.position.x = -0.1; else if (r && !l) wg.position.x = 0.1;
      }
    }
    const fl = m.getObjectByName('flame');
    if (fl) fl.visible = false;
    g.add(m);
  }
  bake(g, [], { pbr: true });
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (!o.geometry.userData.shared) o.geometry.userData.merged = true; } });
  return g;
}
const disposeGroup = (g) => g && g.traverse((o) => { if (o.isMesh && o.geometry.userData.merged) o.geometry.dispose(); });

// shared look of a neighbour's lot (built once, cloned per plot)
let plotTemplate = null;
const FENCE = [[-38, -35, 38, -35], [-38, -35, -38, 31], [38, -35, 38, 31], [-38, 31, -7, 31], [7, 31, 38, 31]];
function getPlotTemplate() {
  if (plotTemplate) return plotTemplate;
  const g = new THREE.Group();
  const box = (w, h, d, color, x, y, z, ry = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, { rough: 0.85 })); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  box(76, 0.2, 66, 0xc9c4bc, 0, -0.09, -2);
  const pw = GRID.maxX - GRID.minX + 1, pd = GRID.maxZ - GRID.minZ + 1;
  box(pw, LIFT, pd, 0x34507a, (GRID.minX + GRID.maxX) / 2, LIFT / 2, (GRID.minZ + GRID.maxZ) / 2);
  for (const [x1, z1, x2, z2] of FENCE) {
    const len = Math.hypot(x2 - x1, z2 - z1), n = Math.round(len / 3);
    for (let i = 0; i <= n; i++) box(0.25, 1.6, 0.25, 0x8a6a4a, x1 + (x2 - x1) * (i / n), 0.8, z1 + (z2 - z1) * (i / n));
    for (const y of [0.6, 1.3]) box(len, 0.12, 0.08, 0x8a6a4a, (x1 + x2) / 2, y, (z1 + z2) / 2, -Math.atan2(z2 - z1, x2 - x1));
  }
  // workshop shed at the back
  box(34, 8, 0.4, 0x8fa5b8, 0, 4, -24);
  box(0.4, 8, 10, 0x8fa5b8, -17, 4, -19);
  box(0.4, 8, 10, 0x8fa5b8, 17, 4, -19);
  box(35, 0.3, 11, 0x6b7f92, 0, 8.2, -19);
  // gate posts
  for (const x of [-6, 6]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 7, 14), mat(0xd8352a, { rough: 0.5 })); c.position.set(x, 3.5, 24); c.castShadow = true; g.add(c); }
  bake(g, [], { vcol: true });
  matteify(g, 0.55);
  g.traverse((o) => { if (o.isMesh) o.geometry.userData.shared = true; });
  plotTemplate = g;
  return g;
}
function plotColliders(ox) {
  const out = [];
  for (const [x1, z1, x2, z2] of FENCE) out.push({ minX: Math.min(x1, x2) - 0.3 + ox, maxX: Math.max(x1, x2) + 0.3 + ox, minY: 0, maxY: 3, minZ: Math.min(z1, z2) - 0.3, maxZ: Math.max(z1, z2) + 0.3 });
  out.push({ minX: ox - 17, maxX: ox + 17, minY: 0, maxY: 8, minZ: -24.2, maxZ: -23.8 });
  out.push({ minX: ox - 17.2, maxX: ox - 16.8, minY: 0, maxY: 8, minZ: -24, maxZ: -14 });
  out.push({ minX: ox + 16.8, maxX: ox + 17.2, minY: 0, maxY: 8, minZ: -24, maxZ: -14 });
  out.push({ minX: ox + GRID.minX - 0.5, maxX: ox + GRID.maxX + 0.5, minY: 0, maxY: LIFT, minZ: GRID.minZ - 0.5, maxZ: GRID.maxZ + 0.5 });
  for (const x of [-6, 6]) out.push({ minX: ox + x - 0.45, maxX: ox + x + 0.45, minY: 0, maxY: 7, minZ: 23.55, maxZ: 24.45 });
  return out;
}

export class Street {
  constructor(garage) {
    this.garage = garage;
    this.scene = garage.scene;
    this.remotes = new Map(); // id -> { p, plot, car, avatar, tag, bubble, cur, tgt }
    this.root = new THREE.Group();
    this.root.visible = false;
    this.scene.add(this.root);
    this.buildStreet();
    this.sendT = 0;
    this.lastSent = '';
    net.on('welcome', () => this.resetAll());
    net.on('reset', () => this.clear());
    net.on('join', (p) => this.add(net.players.get(p.id)));
    net.on('leave', (id) => this.remove(id));
    net.on('build', (p) => this.setCar(p.id));
    net.on('chat', (m) => this.bubble(m.id, m.text));
  }

  buildStreet() {
    const g = new THREE.Group();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(3600, 420), new THREE.MeshLambertMaterial({ color: 0xe2b880 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, -0.04, -20); ground.receiveShadow = true;
    this.root.add(ground);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(3600, 12), new THREE.MeshLambertMaterial({ color: 0x55575c }));
    road.rotation.x = -Math.PI / 2; road.position.set(0, 0.015, STREET_Z); road.receiveShadow = true;
    g.add(road);
    for (const dz of [-6.6, 6.6]) {
      const kerb = new THREE.Mesh(new THREE.BoxGeometry(3600, 0.18, 1.2), mat(0xd9d2c6, { rough: 0.9 }));
      kerb.position.set(0, 0.09, STREET_Z + dz); kerb.receiveShadow = true; g.add(kerb);
    }
    const dash = new THREE.MeshBasicMaterial({ color: 0xfff1c0 });
    const dg = new THREE.PlaneGeometry(3, 0.25);
    const dashes = new THREE.InstancedMesh(dg, dash, 360);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    for (let i = 0; i < 360; i++) dashes.setMatrixAt(i, mtx.compose(new THREE.Vector3(-1800 + i * 10, 0.02, STREET_Z), q, new THREE.Vector3(1, 1, 1)));
    g.add(dashes);
    // street sign
    const sign = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 4.2, 8), mat(0x2a2d33, { metal: 0.5 }));
    pole.position.y = 2.1; sign.add(pole);
    const plate = labelSprite('GARAGE ROW', { bg: '#2e6a3a', size: 40, h: 0.9 });
    plate.position.y = 4.4; sign.add(plate);
    sign.position.set(9, 0, 32.6);
    g.add(sign);
    this.root.add(g);
  }

  get mySlot() { return net.me ? net.me.slot : 0; }
  offsetOf(slot) { return (slot - this.mySlot) * SPACING; }

  setOnline(on) {
    this.root.visible = on;
    if (!on) this.clear();
    this.updateBounds();
  }

  resetAll() {
    this.clear();
    this.root.visible = true;
    for (const p of net.players.values()) this.add(p);
    this.updateBounds();
  }
  clear() {
    for (const id of [...this.remotes.keys()]) this.remove(id, true);
    this.updateBounds();
  }

  add(p) {
    if (!p || this.remotes.has(p.id)) return;
    const ox = this.offsetOf(p.slot);
    const plot = new THREE.Group();
    plot.add(getPlotTemplate().clone());
    const banner = labelSprite(`${p.name.toUpperCase()}'S GARAGE`, { bg: '#1b1f2a', fg: '#ff7a1a', size: 40, h: 1.3, maxW: 900 });
    banner.position.set(0, 7.6, 24);
    plot.add(banner);
    plot.position.set(ox, 0, 0);
    this.scene.add(plot);
    const avatar = avatarFor(p.name);
    matteify(avatar, this.scene.environmentIntensity);
    this.scene.add(avatar);
    const tag = labelSprite(p.name, { h: 0.55 });
    this.scene.add(tag);
    const r = { p, plot, banner, avatar, tag, car: null, bubble: null, bubbleT: 0, cur: null, colliders: plotColliders(ox), carCols: [], prompt: null };
    r.prompt = { pos: new THREE.Vector3(ox, 1.5, (GRID.maxZ + 2)), r: 5, text: `${p.name}'s car`, action: () => this.garage.hooks.inspect && this.garage.hooks.inspect(p) };
    this.garage.prompts.push(r.prompt);
    this.remotes.set(p.id, r);
    this.setCar(p.id);
    this.updateBounds();
  }
  remove(id, quiet) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.scene.remove(r.plot, r.avatar, r.tag);
    if (r.bubble) { this.scene.remove(r.bubble); disposeSprite(r.bubble); }
    disposeSprite(r.tag); disposeSprite(r.banner);
    if (r.car) { r.plot.remove(r.car); disposeGroup(r.car); }
    const i = this.garage.prompts.indexOf(r.prompt);
    if (i >= 0) this.garage.prompts.splice(i, 1);
    this.remotes.delete(id);
    if (!quiet) this.updateBounds();
  }
  setCar(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    if (r.car) { r.plot.remove(r.car); disposeGroup(r.car); }
    r.car = carGroup(r.p.build);
    r.car.position.y = LIFT;
    r.plot.add(r.car);
    const ox = this.offsetOf(r.p.slot);
    r.carCols = validBuild(r.p.build).map((q) => ({ minX: ox + q.x - 0.5, maxX: ox + q.x + 0.5, minY: LIFT + q.y, maxY: LIFT + q.y + 1, minZ: q.z - 0.5, maxZ: q.z + 0.5 }));
    let hp = 0;
    try { hp = computeSpec(validBuild(r.p.build)).hp; } catch {}
    r.prompt.text = `${r.p.name}'s car · ${Math.round(hp)} hp`;
    this.updateBounds();
  }
  bubble(id, text) {
    const r = id === (net.me && net.me.id) ? null : this.remotes.get(id);
    if (!r) return;
    if (r.bubble) { this.scene.remove(r.bubble); disposeSprite(r.bubble); }
    r.bubble = labelSprite(text, { bg: 'rgba(255,255,255,0.95)', fg: '#1b1f2a', size: 30, h: 0.7, maxW: 620 });
    r.bubbleT = 7;
    this.scene.add(r.bubble);
  }

  updateBounds() {
    const g = this.garage;
    const cols = [];
    let minX = 0, maxX = 0;
    for (const r of this.remotes.values()) {
      cols.push(...r.colliders, ...r.carCols);
      const ox = this.offsetOf(r.p.slot);
      minX = Math.min(minX, ox); maxX = Math.max(maxX, ox);
    }
    g.extraColliders = cols;
    if (this.root.visible) g.bounds = { minX: minX - 60, maxX: maxX + 60, minZ: -42, maxZ: STREET_Z + 9 };
    else {
      g.bounds = { minX: -37, maxX: 37, minZ: -34, maxZ: 30 };
      const pp = g.player.pos;
      if (Math.abs(pp.x) > 37.5 || pp.z > 30.5 || pp.z < -34.5) { pp.set(0, 0, 16); g.player.vel.set(0, 0, 0); }
    }
  }

  // walk over to someone's garage gate
  visit(id) {
    const pl = this.garage.player;
    if (id == null) { pl.pos.set(0, 0, 16); pl.yaw = Math.PI; }
    else {
      const r = this.remotes.get(id);
      if (!r) return;
      pl.pos.set(this.offsetOf(r.p.slot), 0, 30);
      pl.yaw = Math.PI;
    }
    pl.vel.set(0, 0, 0);
    this.garage.cam.yaw = 0;
    this.garage.cam.smooth.copy(pl.pos).y += 1.7;
  }

  update(dt) {
    if (!this.root.visible) return;
    for (const r of this.remotes.values()) {
      const s = r.p.s;
      const driving = r.p.mode === 'drive';
      r.avatar.visible = r.tag.visible = !!s && !driving;
      if (r.bubble) {
        r.bubbleT -= dt;
        r.bubble.visible = r.avatar.visible;
        if (r.bubbleT <= 0) { this.scene.remove(r.bubble); disposeSprite(r.bubble); r.bubble = null; }
      }
      if (!s || driving) continue;
      const tx = s[0] + this.offsetOf(r.p.slot), ty = s[1], tz = s[2];
      if (!r.cur) r.cur = { x: tx, y: ty, z: tz, yaw: s[3] };
      const k = 1 - Math.exp(-dt * 12);
      r.cur.x += (tx - r.cur.x) * k; r.cur.y += (ty - r.cur.y) * k; r.cur.z += (tz - r.cur.z) * k;
      let dy = s[3] - r.cur.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      r.cur.yaw += dy * k;
      if (Math.hypot(tx - r.cur.x, tz - r.cur.z) > 25) { r.cur.x = tx; r.cur.z = tz; }
      r.avatar.position.set(r.cur.x, r.cur.y, r.cur.z);
      r.avatar.rotation.y = r.cur.yaw;
      r.avatar.userData.animate(dt, { speed: s[4] || 0, grounded: !!s[5], vy: s[6] || 0, height: s[7] || 0 });
      r.tag.position.set(r.cur.x, r.cur.y + 2.8, r.cur.z);
      if (r.bubble) r.bubble.position.set(r.cur.x, r.cur.y + 3.55, r.cur.z);
    }
    // share where I am: 10 times a second while moving, every 2 s when still
    this.sendT -= dt;
    if (this.sendT <= 0 && net.online && this.garage.active) {
      const pl = this.garage.player;
      const d = [pl.pos.x, pl.pos.y, pl.pos.z, pl.yaw, Math.hypot(pl.vel.x, pl.vel.z), pl.grounded ? 1 : 0, pl.vel.y, pl.height].map((v) => Math.round(v * 100) / 100);
      const key = d.join(',');
      const moving = key !== this.lastSent;
      this.sendT = 0.1;
      if (moving || (this.idleT = (this.idleT || 0) + 0.1) > 2) { this.idleT = 0; this.lastSent = key; net.send({ t: 's', d }); }
    }
  }
}
