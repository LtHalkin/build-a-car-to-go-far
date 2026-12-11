// Things that happen on the road: timed events ahead of the car, stunt bonuses,
// and the scenery that gives each zone its own character (welcome arches, turbines,
// balloons, rock arches, dust devils, lookout towers, lighthouses, ice spires).
import * as THREE from 'three';
import { ITEMS } from './data.js';
import { addItem, adminNum } from './state.js';
import { liveEvent, magnetOn } from './liveevent.js';
import { roadNear, heightAt, zoneAt, WATER, sceneryCyls, nodeInfo, CELL, dirtyHeight } from './terrain.js';
import { boltGeometry, boltMaterial, makeTrafficCar } from './props.js';
import { sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const _v = new THREE.Vector3(), _f = new THREE.Vector3();

// ---------------------------------------------------------------- road helpers
// The road point nearest to `z` (the road runs north, wiggling east/west).
export function roadAt(xGuess, z) {
  let q = roadNear(xGuess, z, 400);
  for (let i = 0; i < 3 && q.edge; i++) q = roadNear(q.edge.xs[q.k], z, 80);
  if (!q.edge) return null;
  const e = q.edge, k = Math.min(q.k, e.n - 2);
  let yaw = Math.atan2(e.xs[k + 1] - e.xs[k], e.zs[k + 1] - e.zs[k]);
  if (Math.cos(yaw) < 0) yaw += Math.PI; // facing north, up the course
  const bridge = e.bridges.some(([a, b]) => q.k >= a && q.k <= b);
  return { x: e.xs[q.k], y: e.ys[q.k], z: e.zs[q.k], yaw, hw: e.hw, bridge, edge: e, s: q.s, north: e.zs[k + 1] > e.zs[k] };
}
// a point on the road `ahead` metres north of z, `side` metres to the right of the centre line
function spot(xGuess, z, side = 0) {
  const r = roadAt(xGuess, z);
  if (!r) return null;
  const rx = Math.cos(r.yaw), rz = -Math.sin(r.yaw); // right-hand side, facing north
  const x = r.x + rx * side, zz = r.z + rz * side;
  return { ...r, x, z: zz, y: Math.abs(side) <= r.hw ? r.y : heightAt(x, zz), rx, rz };
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const LM = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
const once = (() => { const m = new Map(); return (k, f) => (m.has(k) ? m.get(k) : (m.set(k, f()), m.get(k))); })();

// ---------------------------------------------------------------- events
export const EVENTS = {
  rush: { icon: '💰', name: 'BOLT RUSH', note: 'Grab the bolts on the road ahead!' },
  boost: { icon: '⚡', name: 'BOOST STRIP', note: 'Hit the glowing pads!' },
  drop: { icon: '📦', name: 'SUPPLY DROP', note: 'A crate is landing ahead: drive through it' },
  rocks: { icon: '🪨', name: 'ROCKSLIDE', note: 'Boulders on the road: dodge them!' },
  avalanche: { icon: '❄️', name: 'AVALANCHE', note: 'Snowballs rolling across: dodge them!' },
  logs: { icon: '🪵', name: 'LOG JAM', note: 'Logs rolling across: dodge them!' },
  gate: { icon: '⏱️', name: 'CHECKPOINT DASH', note: 'Reach the gate before time runs out' },
  sandstorm: { icon: '🌪️', name: 'SANDSTORM', note: 'Keep going through the dust!' },
  blizzard: { icon: '🌨️', name: 'BLIZZARD', note: 'Keep going through the snow!' },
  fog: { icon: '🌫️', name: 'THICK FOG', note: 'Keep going through the fog!' },
  ramp: { icon: '🛫', name: 'MEGA RAMP', note: 'A giant ramp ahead: hit it fast!' },
  meteors: { icon: '☄️', name: 'METEOR SHOWER', note: 'Watch the red circles!' },
  ghost: { icon: '👻', name: 'GHOST RACE', note: 'Beat the ghost car to the flag' },
  golden: { icon: '🌟', name: 'GOLDEN BOLT', note: 'One huge bolt ahead: grab it!' },
};
const ALL = ['rush', 'boost', 'drop', 'gate', 'ramp', 'ghost', 'golden', 'meteors'];
const BY_ZONE = {
  desert: [...ALL, 'sandstorm'],
  mesa: [...ALL, 'rocks', 'rocks'],
  grass: [...ALL],
  forest: [...ALL, 'logs'],
  lakes: [...ALL, 'fog'],
  snow: [...ALL, 'avalanche', 'blizzard'],
};

export class RoadEvents {
  constructor(drive) {
    this.d = drive;
    this.scene = drive.scene;
    this.g = new THREE.Group();
    this.scene.add(this.g);
    this.scenery = new Scenery(drive.scene);
    this.el = $('hud-event');
    this.reset(false);
  }

  reset(on = true) {
    this.end(true);
    this.on = on;
    this.next = rnd(9, 14);
    this.air = 0;
    this.lastHit = -9;
    this.nm = new WeakMap();
    this.total = 0;
    this.count = 0;
    this.scenery.reset();
    this.hide();
  }

  // pay a bonus with a pop-up
  award(n, label) {
    n = Math.round(n);
    if (n <= 0) return;
    this.d.bonus += n;
    this.total += n;
    this.d.popText(`+${fmt(n)} ${label}`, 'gold');
  }

  show(ev, status = '') {
    const E = EVENTS[ev];
    this.el.innerHTML = `<i>${E.icon}</i><div><b>${E.name}</b><span>${status || E.note}</span></div>`;
    this.el.className = 'hud-event show';
  }
  status(text) { const s = this.el.querySelector('span'); if (s && s.textContent !== text) s.textContent = text; }
  hide() { this.el.className = 'hud-event'; }

  update(dt) {
    const d = this.d, veh = d.vehicle;
    this.scenery.update(dt, veh.p.x, veh.p.z, d.world.time);
    if (!this.on || d.ended) return;
    this.stunts(dt);
    if (this.ev) { this.ev.update(dt); if (this.ev.done) this.end(); return; }
    if (d.time < 6 && !this.force) return;
    const live = liveEvent();
    this.next = Math.min(this.next, this.gap()[1]); // an admin event can speed things up mid-wait
    this.next -= dt;
    if (this.next > 0 && !this.force) return;
    const Z = zoneAt(veh.p.z);
    const list = live === 'rain' ? ['rush', 'drop'] : live === 'crates' ? ['drop'] : BY_ZONE[Z.type] || BY_ZONE.desert;
    let type = pick(list);
    if (type === this.lastType && list.length > 1) type = pick(list);
    const forced = !!this.force;
    if (this.force) { type = this.force; this.force = null; }
    const make = { rush: Rush, boost: Boost, drop: Drop, rocks: Rolling, avalanche: Rolling, logs: Rolling, gate: Gate, sandstorm: Storm, blizzard: Storm, fog: Storm, ramp: Ramp, meteors: Meteors, ghost: Ghost, golden: Golden }[type];
    const ev = new make(this, type, Z);
    if (!ev.ok) { this.next = 3; return; } // nowhere to put it right now (bridge, no road): try again soon
    this.ev = ev;
    this.lastType = type;
    this.count++;
    this.show(type);
    sfx(forced ? 'zap' : 'reveal');
  }
  // seconds between events: admins can turn the rate up, and admin events crank it further
  gap() {
    const live = liveEvent();
    if (live === 'rain' || live === 'chaos') return [4, 7];
    if (live === 'crates') return [6, 9];
    const r = Math.max(1, adminNum('evRate'));
    return [18 / r, 30 / r];
  }
  // start a given event now (admin panel and tests)
  trigger(type) { if (!EVENTS[type]) return false; this.end(true); this.force = type; return true; }
  end(silent) {
    if (!this.ev) return;
    this.ev.dispose();
    this.ev = null;
    const [a, b] = this.gap();
    this.next = rnd(a, b);
    if (!silent) setTimeout(() => { if (!this.ev) this.hide(); }, 2200);
  }

  // big air and near misses with traffic
  stunts(dt) {
    const d = this.d, veh = d.vehicle;
    if (!veh.grounded) this.air += dt;
    else {
      if (this.air >= 1) { this.award(this.air * 35 + (this.air > 2.5 ? 100 : 0), `BIG AIR ${this.air.toFixed(1)}s`); sfx('coin'); }
      this.air = 0;
    }
    if (veh.lastHit && veh.lastHit.kind === 'traffic' && veh.hitCooldown > 0) this.lastHit = d.time;
    const sp = veh.speed();
    if (sp < 12) return;
    for (const c of d.world.traffic.cars) {
      const p = c.mesh.position;
      const dist = Math.hypot(p.x - veh.p.x, p.z - veh.p.z);
      const near = veh.radius * 0.6 + c.box.hx + 2.4;
      let s = this.nm.get(c);
      if (!s) { s = { armed: false, paid: false }; this.nm.set(c, s); }
      if (dist < near && !s.paid) { s.armed = true; s.at = d.time; }
      else if (s.armed && dist > near + 3) {
        s.armed = false;
        if (this.lastHit < s.at - 0.5 && d.time - s.at < 3) { s.paid = true; this.award(liveEvent() === 'rushhour' ? 90 : 30, 'NEAR MISS'); sfx('pickup'); }
      }
    }
  }

  dispose() { this.end(true); this.scene.remove(this.g); this.scenery.dispose(); }
}

// ---- 💰 a weaving trail of bolts
class Rush {
  constructor(host) {
    this.h = host; const veh = host.d.vehicle;
    this.items = [];
    const z0 = veh.p.z + 70, n = 24, ph = Math.random() * 6;
    for (let i = 0; i < n; i++) {
      const s = spot(veh.p.x, z0 + i * 6, 0);
      if (!s) continue;
      const side = Math.sin(ph + i * 0.35) * (s.hw - 1.4);
      this.items.push({ x: s.x + s.rx * side, y: s.y + 1.1, z: s.z + s.rz * side, got: false });
    }
    this.ok = this.items.length > 10;
    if (!this.ok) return;
    this.mesh = new THREE.InstancedMesh(boltGeometry(), boltMaterial(), this.items.length);
    this.mesh.frustumCulled = false;
    host.g.add(this.mesh);
    this.got = 0; this.t = 0; this.lastZ = this.items[this.items.length - 1].z;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle, r = magnetOn() ? 10 : Math.max(1.8, veh.radius * 0.9);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(_v.set(0, 1, 0), this.t * 3);
    this.items.forEach((it, i) => {
      if (!it.got && (it.x - veh.p.x) ** 2 + (it.y - veh.p.y) ** 2 + (it.z - veh.p.z) ** 2 < r * r) {
        it.got = true; this.got++; this.h.award(25, ''); sfx('pickup');
      }
      m.compose(_f.set(it.x, it.y + Math.sin(this.t * 3 + i) * 0.15, it.z), q, it.got ? _v.set(0, 0, 0) : _v.set(1.4, 1.4, 1.4));
      this.mesh.setMatrixAt(i, m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.h.status(`${this.got} / ${this.items.length} bolts`);
    if (veh.p.z > this.lastZ + 12 || this.t > 30 || this.got === this.items.length) {
      this.done = true;
      if (this.got === this.items.length) { this.h.award(200, 'PERFECT RUSH'); sfx('legendary'); }
      this.h.status(this.got === this.items.length ? 'Perfect! +200' : `Got ${this.got} of ${this.items.length}`);
    }
  }
  dispose() { if (this.mesh) { this.h.g.remove(this.mesh); this.mesh.dispose(); } }
}

// ---- ⚡ pads that shove the car forward
const padTex = () => once('padtex', () => canvasTex(128, 128, (c, w, h) => {
  c.fillStyle = 'rgba(0,0,0,0)'; c.clearRect(0, 0, w, h);
  c.strokeStyle = '#7ff6ee'; c.lineWidth = 14; c.lineJoin = 'round';
  for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(18, 100 - i * 34); c.lineTo(64, 66 - i * 34); c.lineTo(110, 100 - i * 34); c.stroke(); }
}));
class Boost {
  constructor(host) {
    this.h = host; const veh = host.d.vehicle;
    this.pads = [];
    const mat = new THREE.MeshBasicMaterial({ map: padTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: 0x7ff6ee, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mat = mat;
    for (let i = 0; i < 4; i++) {
      const s = spot(veh.p.x, veh.p.z + 80 + i * 28, (i % 2 ? 1 : -1) * 1.2);
      if (!s || s.bridge) continue;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(s.hw * 1.5, 5), mat);
      m.rotation.set(-Math.PI / 2, s.yaw + Math.PI, 0, 'YXZ'); // flat, chevrons pointing up the road
      m.position.set(s.x, s.y + 0.08, s.z);
      host.g.add(m);
      this.pads.push({ m, s, hit: false });
    }
    this.ok = this.pads.length >= 2;
    this.t = 0; this.hits = 0;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle;
    this.mat.opacity = 0.65 + Math.sin(this.t * 10) * 0.3;
    for (const p of this.pads) {
      if (p.hit) continue;
      const dx = veh.p.x - p.s.x, dz = veh.p.z - p.s.z;
      const along = dx * Math.sin(p.s.yaw) + dz * Math.cos(p.s.yaw), across = dx * p.s.rx + dz * p.s.rz;
      if (Math.abs(along) < 3 && Math.abs(across) < p.s.hw * 0.8 + 0.5 && veh.p.y - p.s.y < 3) {
        p.hit = true; this.hits++;
        veh.forward(_f); veh.v.addScaledVector(_f, Math.max(0, Math.min(14, 60 - veh.speed())));
        this.h.d.shake = Math.max(this.h.d.shake || 0, 0.3);
        this.h.award(20, 'BOOST'); sfx('whoosh');
        p.m.visible = false;
      }
    }
    this.h.status(`${this.hits} / ${this.pads.length} pads`);
    const last = this.pads[this.pads.length - 1].s;
    if (veh.p.z > last.z + 15 || this.t > 30) {
      this.done = true;
      if (this.hits === this.pads.length) { this.h.award(100, 'ALL PADS'); sfx('legendary'); }
    }
  }
  dispose() { for (const p of this.pads) { this.h.g.remove(p.m); p.m.geometry.dispose(); } this.mat.dispose(); }
}

// ---- 📦 a crate on a parachute: bolts or a free part inside
class Drop {
  constructor(host, type, Z) {
    this.h = host; const veh = host.d.vehicle;
    const s = spot(veh.p.x, veh.p.z + 150, rnd(-1.5, 1.5));
    this.ok = !!s;
    if (!s) return;
    this.s = s; this.zone = Z.index;
    const g = new THREE.Group();
    const wood = LM(0xb0703a), band = LM(0x2a2d33);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), wood); box.castShadow = true; g.add(box);
    for (const y of [-0.55, 0.55]) { const b = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.18, 1.66), band); b.position.y = y; g.add(b); }
    const glow = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 1.7), new THREE.MeshBasicMaterial({ color: 0xffc23a })); g.add(glow);
    const chute = new THREE.Mesh(new THREE.SphereGeometry(2.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), LM(0xff7a1a, { side: THREE.DoubleSide }));
    chute.position.y = 4.2; chute.scale.y = 0.55; g.add(chute);
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [new THREE.Vector3(x * 0.8, 0.8, z * 0.8), new THREE.Vector3(x * 2.2, 4.1, z * 2.2)]))), new THREE.LineBasicMaterial({ color: 0x333333 }));
    g.add(lines);
    this.chute = chute; this.lines = lines;
    // a light beam marks it from afar
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 60, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    beam.position.set(s.x, s.y + 30, s.z);
    host.g.add(beam); this.beam = beam;
    g.position.set(s.x, s.y + 55, s.z);
    host.g.add(g); this.g = g;
    this.t = 0;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle, g = this.g;
    const ground = this.s.y + 0.8;
    if (g.position.y > ground) { g.position.y = Math.max(ground, g.position.y - dt * 7); g.rotation.y += dt * 0.6; }
    else if (this.chute.visible) { this.chute.visible = this.lines.visible = false; sfx('land'); }
    if (_v.set(g.position.x - veh.p.x, g.position.y - veh.p.y, g.position.z - veh.p.z).length() < Math.max(2.4, veh.radius + 0.8)) {
      this.done = true;
      this.open();
      return;
    }
    const dist = g.position.z - veh.p.z;
    this.h.status(dist > 0 ? `${Math.ceil(dist)} m ahead` : 'Missed it!');
    if (dist < -25 || this.t > 40) this.done = true;
  }
  open() {
    sfx('legendary');
    if (Math.random() < 0.35 || liveEvent() === 'crates') {
      // a free part: wheels, frames, boosters, wings, fuel... rarer and pricier further up the road
      const pool = Object.values(ITEMS).filter((d) => d.cat !== 'engine' && d.price <= 150 + this.zone * 220);
      const d = pick(pool.length ? pool : Object.values(ITEMS));
      addItem(d.id, 1);
      this.h.d.loot.push(d.name);
      this.h.status(`Inside: ${d.name}!`);
      this.h.d.popText(`📦 ${d.name}`, 'gold');
    } else {
      const n = Math.round((120 + this.zone * 60) * rnd(0.8, 1.6) / 10) * 10;
      this.h.award(n, 'SUPPLY DROP');
      this.h.status(`Inside: ${fmt(n)} bolts!`);
    }
  }
  dispose() {
    if (!this.g) return;
    this.h.g.remove(this.g, this.beam);
    this.g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.beam.geometry.dispose(); this.beam.material.dispose();
  }
}

// ---- 🪨 boulders / snowballs / logs rolling across the road
class Rolling {
  constructor(host, type) {
    this.h = host; this.type = type; const veh = host.d.vehicle;
    this.objs = [];
    const mat = type === 'avalanche' ? LM(0xf2f6fb) : type === 'logs' ? LM(0x7a4a28) : LM(0x9a5a3a, { flatShading: true });
    this.mat = mat;
    const dir = Math.random() < 0.5 ? 1 : -1, sp = Math.max(10, veh.speed());
    for (let i = 0; i < 6; i++) {
      const ahead = 90 + i * 22 + rnd(-5, 5);
      const s = spot(veh.p.x, veh.p.z + ahead, 0);
      if (!s || s.bridge) continue;
      const r = type === 'logs' ? 0.55 : rnd(0.9, 1.5);
      const geo = type === 'logs' ? new THREE.CylinderGeometry(r, r, 4.5, 10).rotateX(Math.PI / 2) : type === 'avalanche' ? new THREE.SphereGeometry(r, 14, 10) : new THREE.DodecahedronGeometry(r, 0);
      const m = new THREE.Mesh(geo, mat); m.castShadow = true;
      const v = rnd(5, 8);
      // timed to be crossing the road roughly when the car arrives
      const start = -dir * Math.max(s.hw + 3, Math.min(70, v * ahead / sp + rnd(-4, 4)));
      m.position.set(s.x + s.rx * start, s.y + r, s.z + s.rz * start);
      if (type === 'logs') m.rotation.y = s.yaw;
      host.g.add(m);
      this.objs.push({ m, s, r, along: start, v: dir * v, hit: false });
    }
    this.ok = this.objs.length >= 3;
    this.t = 0; this.hits = 0;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle;
    for (const o of this.objs) {
      o.along += o.v * dt;
      const s = o.s;
      const x = s.x + s.rx * o.along, z = s.z + s.rz * o.along;
      const onRoad = Math.abs(o.along) <= s.hw;
      const y = (onRoad ? s.y : heightAt(x, z)) + o.r;
      o.m.position.set(x, y, z);
      // roll: spin about the axis along the road
      if (this.type === 'logs') o.m.rotateOnAxis(_v.set(0, 0, 1), -o.v * dt / o.r);
      else o.m.rotateOnWorldAxis(_v.set(Math.sin(s.yaw), 0, Math.cos(s.yaw)), o.v * dt / o.r);
      if (!o.hit && Math.abs(o.along) < s.hw + 6) {
        const dx = veh.p.x - x, dz = veh.p.z - z;
        const along = Math.abs(dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)), across = Math.abs(dx * s.rx + dz * s.rz);
        // a log lies along the road (2.25 m each way) and rolls sideways
        const hit = this.type === 'logs' ? along < 2.25 + veh.radius * 0.5 && across < o.r + veh.radius * 0.6 : Math.hypot(dx, dz) < o.r + veh.radius * 0.6;
        if (hit && Math.abs(veh.p.y - y) < o.r + 2) {
          o.hit = true; this.hits++;
          veh.v.x += s.rx * o.v * 0.9; veh.v.z += s.rz * o.v * 0.9; veh.v.y += 3;
          veh.damage(18 + o.r * 10, 'rock');
          this.h.d.shake = Math.max(this.h.d.shake || 0, 0.6);
        }
      }
    }
    const last = this.objs[this.objs.length - 1].s;
    this.h.status(this.hits ? `Hit ${this.hits}!` : 'Dodge them!');
    if (veh.p.z > last.z + 20 || this.t > 35) {
      this.done = true;
      if (!this.hits) { this.h.award(120, 'DODGED'); sfx('legendary'); this.h.status('Clean dodge! +120'); }
    }
  }
  dispose() { for (const o of this.objs) { this.h.g.remove(o.m); o.m.geometry.dispose(); } this.mat.dispose(); }
}

// ---- ⏱️ reach a gate before the clock runs out
class Gate {
  constructor(host, type, Z) {
    this.h = host; const veh = host.d.vehicle;
    const dist = 320;
    const s = spot(veh.p.x, veh.p.z + dist, 0);
    this.ok = !!s;
    if (!s) return;
    this.s = s; this.zone = Z.index;
    // fair for the car you have: based on the best speed you've reached this run
    const top = Math.min(45, Math.max(14, host.d.maxSpeed || 14));
    this.left = dist / (top * 0.8) + 5;
    const g = new THREE.Group();
    const post = LM(0x2ec4b6, { emissive: 0x2ec4b6, emissiveIntensity: 0.35 });
    for (const x of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), post); p.position.set(x * (s.hw + 1.5), 3.5, 0); p.castShadow = true; g.add(p); }
    const tex = canvasTex(512, 96, (c, w, h) => { c.fillStyle = '#1b1f2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#2ec4b6'; c.fillRect(0, 0, w, 10); c.fillRect(0, h - 10, w, 10); c.fillStyle = '#fff'; c.font = 'bold 54px Rubik, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('CHECKPOINT', w / 2, h / 2 + 2); });
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(s.hw * 2 + 3.6, (s.hw * 2 + 3.6) * 96 / 512), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    ban.position.y = 7; ban.rotation.y = Math.PI; g.add(ban);
    g.position.set(s.x, s.y, s.z); g.rotation.y = s.yaw;
    host.g.add(g); this.g = g; this.tex = tex;
  }
  update(dt) {
    const veh = this.h.d.vehicle, s = this.s;
    this.left -= dt;
    const past = (veh.p.x - s.x) * Math.sin(s.yaw) + (veh.p.z - s.z) * Math.cos(s.yaw);
    if (past > 0) {
      this.done = true;
      if (this.left >= 0) { const n = 150 + this.zone * 25 + Math.round(this.left * 15); this.h.award(n, 'CHECKPOINT'); sfx('legendary'); this.h.status(`Made it with ${this.left.toFixed(1)} s to spare!`); }
      else this.h.status('Too slow!');
      return;
    }
    this.h.status(this.left > 0 ? `${this.left.toFixed(1)} s · ${Math.ceil(-past)} m` : 'Out of time!');
    if (this.left < -6) this.done = true;
  }
  dispose() { if (!this.g) return; this.h.g.remove(this.g); this.g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); this.tex.dispose(); }
}

// ---- 🌪️ weather that closes in for a while
class Storm {
  constructor(host, type) {
    this.h = host; this.type = type;
    this.ok = true;
    const f = host.d.scene.fog;
    this.fog = f; this.near0 = f.near; this.far0 = f.far;
    this.dur = 18; this.t = 0;
    this.col = new THREE.Color(type === 'sandstorm' ? 0xd9b07a : type === 'blizzard' ? 0xe8eef6 : 0xc9d3da);
    const n = 700, pos = new Float32Array(n * 3);
    const veh = host.d.vehicle;
    for (let i = 0; i < n; i++) { pos[i * 3] = veh.p.x + rnd(-40, 40); pos[i * 3 + 1] = veh.p.y + rnd(-2, 18); pos[i * 3 + 2] = veh.p.z + rnd(-40, 40); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ color: type === 'blizzard' ? 0xffffff : this.col, size: type === 'blizzard' ? 0.35 : 0.25, transparent: true, opacity: type === 'fog' ? 0 : 0.85, depthWrite: false }));
    this.pts.frustumCulled = false;
    host.g.add(this.pts);
    this.n = n;
  }
  update(dt) {
    this.t += dt;
    const k = Math.min(1, this.t / 2.5) * Math.min(1, Math.max(0, (this.dur - this.t) / 2.5));
    const f = this.fog;
    f.near = THREE.MathUtils.lerp(this.near0, 8, k);
    f.far = THREE.MathUtils.lerp(this.far0, this.type === 'fog' ? 90 : 120, k);
    this.h.d.fogCol.lerp(this.col, k * 0.08);
    const veh = this.h.d.vehicle, p = this.pts.geometry.attributes.position.array;
    const wind = this.type === 'sandstorm' ? 18 : 6;
    for (let i = 0; i < this.n; i++) {
      p[i * 3] += wind * dt; p[i * 3 + 1] -= (this.type === 'blizzard' ? 4 : 0.5) * dt;
      // keep the flakes in a box around the car
      if (p[i * 3] - veh.p.x > 40) p[i * 3] -= 80;
      if (p[i * 3 + 2] - veh.p.z > 40) p[i * 3 + 2] -= 80; else if (p[i * 3 + 2] - veh.p.z < -40) p[i * 3 + 2] += 80;
      if (p[i * 3 + 1] < veh.p.y - 3) p[i * 3 + 1] += 20;
    }
    this.pts.geometry.attributes.position.needsUpdate = true;
    this.pts.material.opacity = (this.type === 'fog' ? 0 : 0.85) * k;
    this.h.status(`${Math.ceil(this.dur - this.t)} s left`);
    if (this.t >= this.dur) { this.done = true; this.h.award(100, 'WEATHERED IT'); this.h.status('Made it through! +100'); }
  }
  dispose() {
    this.fog.near = this.near0; this.fog.far = this.far0;
    this.h.g.remove(this.pts); this.pts.geometry.dispose(); this.pts.material.dispose();
  }
}

// ---- 🛫 a huge ramp across the road
class Ramp {
  constructor(host) {
    this.h = host; const veh = host.d.vehicle;
    const s = spot(veh.p.x, veh.p.z + 170, 0);
    this.ok = !!s && !s.bridge && s.north && s.edge.L > 90;
    if (!this.ok) return;
    const e = s.edge, s0 = Math.max(10, Math.min(e.L - 50, s.s));
    if (e.ramps.some((r) => Math.abs(r.s0 - s0) < 70)) { this.ok = false; return; }
    this.e = e; this.r = { s0, len: 34, H: 5.5 };
    e.ramps.push(this.r);
    this.zone = [s.x, s.z];
    dirtyHeight(s.x - 60, s.z - 60, s.x + 60, s.z + 60);
    this.mesh = host.d.world.buildRamp(e, this.r);
    host.g.add(this.mesh);
    this.topZ = s.z + 30; this.t = 0; this.fly = false; this.airT = 0;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle;
    if (!this.fly && !veh.grounded && Math.abs(veh.p.z - this.topZ) < 14 && Math.abs(veh.p.x - this.zone[0]) < 25) { this.fly = true; sfx('whoosh'); }
    if (this.fly) {
      this.airT += dt;
      this.h.status(`Air ${this.airT.toFixed(1)} s!`);
      if (veh.grounded && this.airT > 0.15) {
        this.done = true;
        const n = 120 + this.airT * 80;
        this.h.award(n, 'MEGA RAMP'); sfx('legendary');
        this.h.status(`Flew ${this.airT.toFixed(1)} s! +${fmt(n)}`);
      }
      return;
    }
    const dist = this.topZ - 30 - veh.p.z;
    this.h.status(dist > 0 ? `${Math.ceil(dist)} m ahead · go fast!` : 'Missed it!');
    if (dist < -50 || this.t > 40) this.done = true;
  }
  dispose() {
    if (!this.mesh) return;
    const i = this.e.ramps.indexOf(this.r);
    if (i >= 0) this.e.ramps.splice(i, 1);
    dirtyHeight(this.zone[0] - 60, this.zone[1] - 60, this.zone[0] + 60, this.zone[1] + 60);
    this.h.g.remove(this.mesh);
    this.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

// ---- ☄️ meteors crash onto the road ahead: red circles show where
class Meteors {
  constructor(host) {
    this.h = host; this.ok = true;
    this.list = []; this.t = 0; this.spawnT = 0.4; this.hits = 0;
    this.geo = new THREE.DodecahedronGeometry(1.2, 0);
    this.tailGeo = new THREE.ConeGeometry(1.1, 9, 10, 1, true).translate(0, 4.5, 0);
    this.ringGeo = new THREE.RingGeometry(2.6, 3.4, 28).rotateX(-Math.PI / 2);
    this.rockM = new THREE.MeshBasicMaterial({ color: 0xffb04a });
    this.tailM = new THREE.MeshBasicMaterial({ color: 0xff5a1a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    this.ringM = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.col = new THREE.Color(0xffa040);
  }
  update(dt) {
    this.t += dt;
    const d = this.h.d, veh = d.vehicle;
    this.spawnT -= dt;
    if (this.t < 14 && this.spawnT <= 0) {
      this.spawnT = rnd(0.6, 1.1);
      const ahead = Math.max(25, veh.speed() * 2.3) + rnd(-10, 30);
      const s = spot(veh.p.x, veh.p.z + ahead, 0);
      if (s) {
        const side = rnd(-s.hw, s.hw), x = s.x + s.rx * side, z = s.z + s.rz * side, y = Math.max(s.y, heightAt(x, z));
        const m = new THREE.Group();
        m.add(new THREE.Mesh(this.geo, this.rockM), new THREE.Mesh(this.tailGeo, this.tailM));
        m.position.set(x + rnd(-12, 12), y + 75, z + rnd(-6, 6));
        const ring = new THREE.Mesh(this.ringGeo, this.ringM); ring.position.set(x, y + 0.15, z);
        this.h.g.add(m, ring);
        this.list.push({ m, ring, x, y, z, t: 0, fall: 2.3, sx: m.position.x, sz: m.position.z, hit: false });
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const o = this.list[i];
      o.t += dt;
      const u = Math.min(1, o.t / o.fall);
      o.m.position.set(o.sx + (o.x - o.sx) * u, o.y + 75 * (1 - u * u) + 0.8, o.sz + (o.z - o.sz) * u);
      o.ring.scale.setScalar(1.2 - u * 0.4);
      o.m.rotation.x += dt * 4;
      if (u >= 1 && !o.hit) {
        o.hit = true; o.m.visible = false;
        const dd = Math.hypot(veh.p.x - o.x, veh.p.z - o.z);
        for (let k = 0; k < 24; k++) d.sparks.emit(o.x, o.y + 0.5, o.z, rnd(-9, 9), rnd(4, 12), rnd(-9, 9), this.col);
        if (dd < 90) sfx('boom');
        if (dd < 22) d.shake = Math.max(d.shake || 0, 0.7 * (1 - dd / 22));
        if (dd < 4.5 && Math.abs(veh.p.y - o.y) < 5) {
          this.hits++;
          veh.v.y += 7; veh.v.x += (veh.p.x - o.x) * 2; veh.v.z += (veh.p.z - o.z) * 2;
          veh.damage(30, 'rock');
        }
      }
      if (o.hit) o.ring.scale.setScalar(1 + (o.t - o.fall) * 3);
      if (o.t > o.fall + 0.5) { this.h.g.remove(o.m, o.ring); this.list.splice(i, 1); }
    }
    this.h.status(this.hits ? `Hit by ${this.hits}!` : `${Math.max(0, Math.ceil(14 - this.t))} s · dodge them!`);
    if (this.t > 14 && !this.list.length) {
      this.done = true;
      if (!this.hits) { this.h.award(150, 'METEOR DODGE'); sfx('legendary'); this.h.status('Not a scratch! +150'); }
    }
  }
  dispose() {
    for (const o of this.list) this.h.g.remove(o.m, o.ring);
    this.geo.dispose(); this.tailGeo.dispose(); this.ringGeo.dispose();
    this.rockM.dispose(); this.tailM.dispose(); this.ringM.dispose();
  }
}

// ---- 👻 race a ghost car to a flag 600 m up the road
class Ghost {
  constructor(host, type, Z) {
    this.h = host; const d = host.d, veh = d.vehicle;
    const s = spot(veh.p.x, veh.p.z + 600, 0);
    this.ok = !!s;
    if (!s) return;
    this.zone = Z.index; this.finZ = s.z; this.t = 0;
    this.mat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.45, depthWrite: false });
    const car = makeTrafficCar(7);
    car.traverse((o) => { if (o.isMesh) { o.material = this.mat; o.castShadow = false; } });
    host.g.add(car); this.car = car;
    // fair for your car: a bit slower than the best speed you've managed this run
    this.v = Math.min(45, Math.max(14, d.maxSpeed * 0.82));
    this.gz = veh.p.z + 6; this.gx = veh.p.x;
    // the flag
    const g = new THREE.Group();
    const post = LM(0x8a5cf6, { emissive: 0x8a5cf6, emissiveIntensity: 0.4 });
    for (const x of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), post); p.position.set(x * (s.hw + 1.5), 3.5, 0); g.add(p); }
    const tex = canvasTex(512, 96, (c, w, h) => { c.fillStyle = '#2a1f45'; c.fillRect(0, 0, w, h); c.fillStyle = '#9fe8ff'; c.font = 'bold 54px Rubik, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('👻 GHOST FLAG', w / 2, h / 2 + 2); });
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(s.hw * 2 + 3.6, (s.hw * 2 + 3.6) * 96 / 512), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    ban.position.y = 7; ban.rotation.y = Math.PI; g.add(ban);
    g.position.set(s.x, s.y, s.z); g.rotation.y = s.yaw;
    host.g.add(g); this.flag = g; this.tex = tex;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle;
    this.gz += this.v * dt;
    const q = roadNear(this.gx, this.gz, 60);
    if (q.edge) {
      let tx = q.tx, tz = q.tz; if (tz < 0) { tx = -tx; tz = -tz; }
      const lane = -(q.hw * 0.45); // left lane
      this.gx = q.edge.xs[q.k] + (q.edge.xs[q.k + 1] - q.edge.xs[q.k]) * q.f;
      this.car.position.set(this.gx + tz * lane, q.y, this.gz - tx * lane);
      this.car.rotation.y = Math.atan2(tx, tz);
    }
    const gap = veh.p.z - this.gz;
    if (veh.p.z >= this.finZ) {
      this.done = true;
      const n = 250 + this.zone * 30;
      this.h.award(n, 'BEAT THE GHOST'); sfx('legendary'); this.h.status(`You won by ${Math.round(gap)} m!`);
      return;
    }
    if (this.gz >= this.finZ) { this.done = true; this.h.status('The ghost got there first'); sfx('error'); return; }
    this.h.status(`${gap >= 0 ? 'Ahead' : 'Behind'} by ${Math.abs(Math.round(gap))} m · flag in ${Math.ceil(this.finZ - veh.p.z)} m`);
    if (this.t > 90) this.done = true;
  }
  dispose() {
    if (!this.car) return;
    this.h.g.remove(this.car, this.flag);
    this.flag.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== this.mat) o.material.dispose(); });
    this.mat.dispose(); this.tex.dispose();
  }
}

// ---- 🌟 one big golden bolt, off to one side
class Golden {
  constructor(host, type, Z) {
    this.h = host; const veh = host.d.vehicle;
    const side = (Math.random() < 0.5 ? -1 : 1);
    const s = spot(veh.p.x, veh.p.z + 160, 0);
    this.ok = !!s;
    if (!s) return;
    const off = side * (s.hw - 1.5);
    this.p = new THREE.Vector3(s.x + s.rx * off, s.y + 2.2, s.z + s.rz * off);
    this.m = new THREE.Mesh(boltGeometry(), boltMaterial());
    this.m.scale.setScalar(4.5);
    this.m.position.copy(this.p);
    host.g.add(this.m);
    this.value = 500 + Z.index * 60; this.t = 0;
  }
  update(dt) {
    this.t += dt;
    const veh = this.h.d.vehicle;
    this.m.rotation.y += dt * 2.5;
    this.m.position.y = this.p.y + Math.sin(this.t * 2) * 0.4;
    const r = magnetOn() ? 10 : Math.max(3.2, veh.radius);
    if (veh.p.distanceTo(this.m.position) < r) {
      this.done = true; this.h.award(this.value, 'GOLDEN BOLT'); sfx('legendary'); this.h.status(`Got it! +${fmt(this.value)}`);
      return;
    }
    const dist = this.p.z - veh.p.z;
    this.h.status(dist > 0 ? `${Math.ceil(dist)} m ahead · worth ${fmt(this.value)}` : 'Missed it!');
    if (dist < -25 || this.t > 40) this.done = true;
  }
  dispose() { if (this.m) this.h.g.remove(this.m); }
}

// ---------------------------------------------------------------- scenery
// Every 120 m of road gets (maybe) one set piece, chosen by the zone; zone starts get a welcome arch.
// Placement is seeded by the slot, so the same stretch of road always looks the same.
const SLOT = 120;
const seeded = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
class Scenery {
  constructor(scene) {
    this.scene = scene;
    this.g = new THREE.Group();
    scene.add(this.g);
    this.items = new Map(); // slot -> { obj, anim }
  }
  reset() { for (const [k] of this.items) this.drop(k); }
  drop(k) {
    const it = this.items.get(k);
    if (!it) return;
    this.g.remove(it.obj);
    if (it.solid) for (const c of it.solid) { const i = sceneryCyls.indexOf(c); if (i >= 0) sceneryCyls.splice(i, 1); }
    it.obj.traverse((o) => { if (o.geometry && !o.geometry.userData.keep) o.geometry.dispose(); });
    this.items.delete(k);
  }
  update(dt, px, pz, t) {
    const s0 = Math.floor((pz - 150) / SLOT), s1 = Math.floor((pz + 520) / SLOT);
    for (let s = s0; s <= s1; s++) if (!this.items.has(s)) this.items.set(s, this.build(s, px) || { obj: new THREE.Group() });
    const far = (this.scene.fog ? this.scene.fog.far : 1e9) + 40;
    for (const [k, it] of this.items) {
      if (k < s0 - 1 || k > s1 + 2) { this.drop(k); continue; }
      // built early so nothing pops in, but not drawn while it's lost in the fog
      it.obj.visible = k * SLOT - pz < far;
      if (it.anim && it.obj.visible) it.anim(t, dt);
    }
  }
  build(slot, px) {
    const z = slot * SLOT + 40;
    if (z < 120) return null;
    const Z = zoneAt(z), r = seeded(slot);
    const g = new THREE.Group();
    let anim = null;
    const solid = [];
    // welcome arch where a zone begins
    const Zn = zoneAt((slot + 1) * SLOT - 1);
    if (Zn.index > 0 && Zn.start >= slot * SLOT) {
      const s = spot(px, Zn.start + 8, 0);
      if (s && !s.bridge) {
        g.add(welcomeArch(s, Zn.name));
        const w = s.hw + 2.5;
        for (const k of [-1, 1]) solid.push({ x: s.x + s.rx * w * k, z: s.z + s.rz * w * k, r: 0.8, y0: s.y - 1, h: 10 });
        return this.keep(g, null, solid);
      }
    }
    if (r < 0.35 || nearTown(px, z)) return this.keep(g, null, solid); // some stretches stay quiet, and towns have enough going on
    const side = seeded(slot + 0.5) < 0.5 ? -1 : 1;
    const piece = SETS[Z.type] ? SETS[Z.type](slot, z, px, side, g, solid) : null;
    if (piece) anim = piece;
    return this.keep(g, anim, solid);
  }
  keep(g, anim, solid) {
    this.g.add(g);
    for (const c of solid) sceneryCyls.push(c);
    return { obj: g, anim, solid };
  }
  dispose() { this.reset(); this.scene.remove(this.g); }
}

function nearTown(x, z) {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const N = nodeInfo(i, j);
    if (N.kind === 'town' && Math.hypot(N.x - x, N.z - z) < 200) return true;
  }
  return false;
}

function welcomeArch(s, name) {
  const g = new THREE.Group();
  const w = s.hw * 2 + 5;
  const stone = LM(0x2a2d33);
  for (const x of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(1.2, 9, 1.2), stone); p.position.set(x * w / 2, 4.5, 0); p.castShadow = true; g.add(p); }
  const tex = canvasTex(1024, 160, (c, W, H) => {
    c.fillStyle = '#1b1f2a'; c.fillRect(0, 0, W, H); c.fillStyle = '#ff7a1a'; c.fillRect(0, 0, W, 12); c.fillRect(0, H - 12, W, 12);
    c.fillStyle = '#ffc23a'; c.font = 'bold 34px Rubik, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('WELCOME TO', W / 2, 48);
    c.fillStyle = '#fff'; c.font = 'bold 64px Rubik, sans-serif'; c.fillText(name.toUpperCase(), W / 2, 106);
  });
  const ban = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, w * 160 / 1024 + 0.6, 0.4), [stone, stone, stone, stone, new THREE.MeshBasicMaterial({ map: tex }), new THREE.MeshBasicMaterial({ map: tex })]);
  ban.position.y = 9.2; ban.castShadow = true; g.add(ban);
  g.position.set(s.x, s.y, s.z); g.rotation.y = s.yaw + Math.PI;
  return g;
}

// shared bits of the set pieces
const GEO = () => once('scenegeo', () => {
  const k = (g) => { g.userData.keep = true; return g; };
  return {
    tower: k(new THREE.CylinderGeometry(0.5, 0.9, 30, 10).translate(0, 15, 0)),
    nacelle: k(new THREE.BoxGeometry(1.4, 1.4, 3)),
    blade: k(new THREE.BoxGeometry(0.5, 13, 0.18).translate(0, 6.5, 0)),
    balloon: k(new THREE.SphereGeometry(5, 18, 14)),
    basket: k(new THREE.BoxGeometry(1.6, 1.2, 1.6)),
    pillar: k(new THREE.DodecahedronGeometry(1, 0)),
    devil: k(new THREE.CylinderGeometry(4, 0.6, 22, 16, 1, true).translate(0, 11, 0)),
    leg: k(new THREE.CylinderGeometry(0.18, 0.25, 14, 6).translate(0, 7, 0)),
    cabin: k(new THREE.BoxGeometry(3.6, 2.6, 3.6)),
    roof: k(new THREE.ConeGeometry(3.2, 1.8, 4).rotateY(Math.PI / 4)),
    lightTower: k(new THREE.CylinderGeometry(1.4, 2.2, 16, 14).translate(0, 8, 0)),
    lamp: k(new THREE.CylinderGeometry(1.3, 1.3, 2, 12)),
    beam: k(new THREE.ConeGeometry(4, 40, 16, 1, true).rotateZ(Math.PI / 2).translate(20, 0, 0)),
    spire: k(new THREE.ConeGeometry(1.4, 10, 6).translate(0, 5, 0)),
  };
});
const MAT = () => once('scenemat', () => ({
  white: LM(0xf4f4f0), grey: LM(0x8a8f99), red: LM(0xd8352a), wood: LM(0x8a5a32), dark: LM(0x2a2d33),
  rock: LM(0xb5643c, { flatShading: true }), rock2: LM(0xa04e30, { flatShading: true }),
  devil: new THREE.MeshBasicMaterial({ color: 0xd9b07a, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
  balloons: [0xff7a1a, 0x2e6be0, 0xffc23a, 0xd8352a, 0x2ec4b6].map((c) => LM(c)),
  glass: new THREE.MeshBasicMaterial({ color: 0xfff1b0 }),
  beam: new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  ice: LM(0x9fe8ff, { emissive: 0x3aa8d8, emissiveIntensity: 0.45, transparent: true, opacity: 0.88 }),
}));
const mesh = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

const SETS = {
  // wind turbines and hot-air balloons
  grass(slot, z, px, side, g, solid) {
    const G = GEO(), M = MAT();
    if (seeded(slot + 3) < 0.5) {
      const s = spot(px, z, side * rnd(22, 34)); if (!s) return null;
      const t = new THREE.Group(); t.position.set(s.x, s.y - 0.5, s.z);
      const tw = mesh(G.tower, M.white, 0, 0, 0); tw.castShadow = true; t.add(tw);
      const hub = new THREE.Group(); hub.position.set(0, 30, 1.6); t.add(mesh(G.nacelle, M.white, 0, 30, 0)); t.add(hub);
      for (let i = 0; i < 3; i++) { const b = mesh(G.blade, M.white, 0, 0, 0); b.rotation.z = (i / 3) * Math.PI * 2; hub.add(b); }
      t.rotation.y = rnd(0, 6); g.add(t);
      solid.push({ x: s.x, z: s.z, r: 0.9, y0: s.y - 1, h: 31 });
      const sp = rnd(0.8, 1.4);
      return (time) => { hub.rotation.z = time * sp; };
    }
    const s = spot(px, z, side * rnd(10, 40)); if (!s) return null;
    const b = new THREE.Group(); const h0 = s.y + rnd(28, 55);
    b.add(mesh(G.balloon, pick(M.balloons), 0, 6, 0)); b.add(mesh(G.basket, M.wood, 0, -0.6, 0));
    b.children[0].scale.set(1, 1.2, 1);
    b.position.set(s.x, h0, s.z); g.add(b);
    const ph = rnd(0, 6);
    return (time) => { b.position.y = h0 + Math.sin(time * 0.4 + ph) * 3; b.position.x = s.x + Math.sin(time * 0.05 + ph) * 12; };
  },
  // natural rock arches over the road
  mesa(slot, z, px, side, g, solid) {
    const G = GEO(), M = MAT();
    if (seeded(slot + 7) < 0.55) {
      const s = spot(px, z, 0); if (!s || s.bridge) return null;
      const w = s.hw + 4, a = new THREE.Group();
      for (const x of [-1, 1]) for (let i = 0; i < 5; i++) { const r = mesh(G.pillar, i % 2 ? M.rock : M.rock2, x * (w + rnd(-0.4, 0.4)), 1.5 + i * 2.6, rnd(-0.5, 0.5)); r.scale.set(2.4, 1.8, 2.4); r.rotation.set(rnd(0, 3), rnd(0, 3), 0); r.castShadow = true; a.add(r); }
      for (let i = 0; i <= 8; i++) { const u = i / 8, x = (u * 2 - 1) * w, y = 13.5 + Math.sin(u * Math.PI) * 2.5; const r = mesh(G.pillar, i % 2 ? M.rock : M.rock2, x, y, 0); r.scale.set(2.2, 1.7, 2.6); r.rotation.set(rnd(0, 3), rnd(0, 3), 0); r.castShadow = true; a.add(r); }
      a.position.set(s.x, s.y, s.z); a.rotation.y = s.yaw; g.add(a);
      for (const k of [-1, 1]) solid.push({ x: s.x + s.rx * w * k, z: s.z + s.rz * w * k, r: 2.2, y0: s.y - 1, h: 13 });
      return null;
    }
    const s = spot(px, z, side * rnd(16, 28)); if (!s) return null;
    const h = rnd(8, 16);
    for (let i = 0; i < 4; i++) { const r = mesh(G.pillar, i % 2 ? M.rock : M.rock2, s.x + rnd(-1, 1), s.y + i * h / 4 + 1, s.z + rnd(-1, 1)); r.scale.set(3 - i * 0.4, h / 4, 3 - i * 0.4); r.castShadow = true; g.add(r); }
    solid.push({ x: s.x, z: s.z, r: 2.6, y0: s.y - 1, h });
    return null;
  },
  // dust devils wandering across the flats
  desert(slot, z, px, side, g) {
    const G = GEO(), M = MAT();
    const s = spot(px, z, side * rnd(18, 45)); if (!s) return null;
    const d = new THREE.Group();
    for (let i = 0; i < 3; i++) { const c = mesh(G.devil, M.devil, 0, 0, 0); c.scale.setScalar(1 - i * 0.22); d.add(c); }
    d.position.set(s.x, s.y, s.z); g.add(d);
    const ph = rnd(0, 6);
    return (time) => {
      d.children.forEach((c, i) => { c.rotation.y = time * (3 + i); });
      d.position.x = s.x + Math.sin(time * 0.15 + ph) * 14; d.position.z = s.z + Math.cos(time * 0.11 + ph) * 10;
      d.position.y = heightAt(d.position.x, d.position.z);
    };
  },
  // fire lookout towers on stilts
  forest(slot, z, px, side, g, solid) {
    if (seeded(slot + 11) < 0.4) return null;
    const G = GEO(), M = MAT();
    const s = spot(px, z, side * rnd(14, 22)); if (!s) return null;
    const t = new THREE.Group(); t.position.set(s.x, s.y - 0.3, s.z);
    for (const [x, zz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) { const l = mesh(G.leg, M.wood, x, 0, zz); l.castShadow = true; t.add(l); }
    const c = mesh(G.cabin, M.wood, 0, 15.3, 0); c.castShadow = true; t.add(c);
    t.add(mesh(G.roof, M.red, 0, 17.5, 0));
    g.add(t);
    solid.push({ x: s.x, z: s.z, r: 2.2, y0: s.y - 1, h: 18 });
    return null;
  },
  // lighthouses with sweeping beams near the water
  lakes(slot, z, px, side, g, solid) {
    if (seeded(slot + 13) < 0.45) return null;
    const G = GEO(), M = MAT();
    const s = spot(px, z, side * rnd(18, 30)); if (!s) return null;
    const t = new THREE.Group(); t.position.set(s.x, Math.max(s.y, WATER) - 0.3, s.z);
    const body = mesh(G.lightTower, M.white, 0, 0, 0); body.castShadow = true; t.add(body);
    for (const y of [4, 10]) { const b = mesh(G.lamp, M.red, 0, y, 0); b.scale.set(1.25 - y * 0.03, 1, 1.25 - y * 0.03); t.add(b); }
    t.add(mesh(G.lamp, M.glass, 0, 17, 0));
    t.add(mesh(G.roof, M.red, 0, 18.8, 0));
    const beam = mesh(G.beam, M.beam, 0, 17, 0); t.add(beam);
    g.add(t);
    solid.push({ x: s.x, z: s.z, r: 2.2, y0: t.position.y - 1, h: 20 });
    return (time) => { beam.rotation.y = time * 1.2; };
  },
  // glowing ice spires
  snow(slot, z, px, side, g, solid) {
    const G = GEO(), M = MAT();
    const s = spot(px, z, side * rnd(12, 24)); if (!s) return null;
    for (let i = 0; i < 5; i++) { const c = mesh(G.spire, M.ice, s.x + rnd(-4, 4), s.y - 0.5, s.z + rnd(-4, 4)); c.scale.set(rnd(0.6, 1.2), rnd(0.6, 1.6), rnd(0.6, 1.2)); c.rotation.set(rnd(-0.2, 0.2), rnd(0, 3), rnd(-0.2, 0.2)); g.add(c); solid.push({ x: c.position.x, z: c.position.z, r: 1.1 * c.scale.x, y0: s.y - 1, h: 9 * c.scale.y }); }
    return null;
  },
};
