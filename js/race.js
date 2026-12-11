// One online race from the driver's seat: countdown, other racers' ghost cars, live standings.
import * as THREE from 'three';
import { net } from './net.js';
import { carGroup, labelSprite } from './street.js';
import { sfx } from './audio.js';
import { roadNear, heightAt } from './terrain.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class RaceSession {
  constructor(drive, race) {
    this.drive = drive;
    this.id = race.id;
    this.len = race.length;
    this.goAt = race.goAt - net.timeOffset; // local clock
    this.myId = net.me ? net.me.id : -1;
    this.race = race;
    this.ghosts = new Map();
    this.dists = new Map();
    this.names = new Map(race.racers.map((r) => [r.id, r.name]));
    for (const r of race.racers) if (r.id !== this.myId) this.addGhost(r);
    this.offs = [
      net.on('rp', (m) => this.onPos(m)),
      net.on('race', (r) => { if (r && r.id === this.id) this.race = r; }),
    ];
    this.sendT = 0;
    this.hudT = 0;
    this.count = null;
    this.went = false;
    this.finished = false;
    this.done = false;
    $('race-hud').hidden = false;
    this.arch = finishArch(drive.vehicle.p.x, drive.startZ + this.len);
    drive.scene.add(this.arch);
    this.renderHud();
  }

  addGhost(r) {
    const g = carGroup(r.build, { centred: true });
    g.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    const tag = labelSprite(r.name, { h: 0.7 });
    g.visible = tag.visible = false;
    this.drive.scene.add(g, tag);
    this.ghosts.set(r.id, { g, tag, tgt: null, q: new THREE.Quaternion() });
  }
  onPos(m) {
    this.dists.set(m.id, m.d[7] || 0);
    const gh = this.ghosts.get(m.id);
    if (!gh) return;
    if (!gh.tgt) { gh.g.position.set(m.d[0], m.d[1], m.d[2]); gh.g.quaternion.set(m.d[3], m.d[4], m.d[5], m.d[6]).normalize(); }
    gh.tgt = m.d;
    gh.g.visible = gh.tag.visible = true;
  }

  get frozen() { return Date.now() < this.goAt; }
  // During the countdown the car is parked: no pedals (the brake pedal reverses a stopped car,
  // which used to roll racers backwards off the grid), and it is pinned to its grid spot.
  control(input) {
    if (!this.frozen) return;
    input.throttle = 0; input.brake = false; input.handbrake = true; input.boost = false;
  }
  hold() {
    const v = this.drive.vehicle;
    if (!this.spot) this.spot = { x: v.p.x, z: v.p.z, q: v.q.clone() };
    v.p.x = this.spot.x; v.p.z = this.spot.z; v.q.copy(this.spot.q);
    v.v.x = 0; v.v.z = 0; if (v.v.y > 0) v.v.y = 0; v.w.set(0, 0, 0);
  }

  update(dt) {
    const d = this.drive;
    const left = this.goAt - Date.now();
    if (left > 0) this.hold();
    if (left > 0) {
      const n = Math.ceil(left / 1000);
      if (n !== this.count) {
        this.count = n;
        if (n <= 3) { d.message(String(n), 0.9, 'count'); sfx('click'); }
        else d.message('GET READY', 1.1);
      }
    } else if (!this.went) { this.went = true; d.message('GO!', 1.2, 'count'); sfx('discover'); }
    // tell the others where I am
    this.sendT -= dt;
    if (this.sendT <= 0 && !this.done) {
      this.sendT = 0.1;
      const v = d.vehicle;
      net.send({ t: 'rp', d: [v.p.x, v.p.y, v.p.z, v.q.x, v.q.y, v.q.z, v.q.w, d.distance].map((x) => Math.round(x * 1000) / 1000) });
    }
    // other racers, smoothed
    const k = 1 - Math.exp(-dt * 10);
    for (const gh of this.ghosts.values()) {
      if (!gh.tgt) continue;
      const t = gh.tgt;
      gh.g.position.x += (t[0] - gh.g.position.x) * k;
      gh.g.position.y += (t[1] - gh.g.position.y) * k;
      gh.g.position.z += (t[2] - gh.g.position.z) * k;
      gh.g.quaternion.slerp(gh.q.set(t[3], t[4], t[5], t[6]).normalize(), k);
      gh.tag.position.set(gh.g.position.x, gh.g.position.y + 2.6, gh.g.position.z);
    }
    // over the line: the distance, or driving through the FINISH arch itself
    const a = this.arch, p = d.vehicle.p;
    const pastArch = a && a.children.length && d.distance > this.len - 40 &&
      (p.x - a.position.x) * Math.sin(a.rotation.y) + (p.z - a.position.z) * Math.cos(a.rotation.y) > 0;
    if (!this.finished && !this.done && !this.frozen && (d.distance >= this.len || pastArch)) {
      this.finished = true;
      this.time = Date.now() - this.goAt;
      net.send({ t: 'rd', dist: Math.max(d.distance, this.len) });
      sfx('legendary');
      d.finish('Crossed the finish line!');
    }
    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.25; this.renderHud(); }
  }

  standings() {
    const list = [{ id: this.myId, name: 'You', dist: this.drive.distance, me: true }];
    for (const [id, name] of this.names) if (id !== this.myId) {
      const x = this.race.racers.find((r) => r.id === id);
      list.push({ id, name, dist: Math.max(this.dists.get(id) || 0, x ? x.dist : 0), out: x && x.dnf, fin: x && x.done && !x.dnf });
    }
    return list.sort((a, b) => (b.fin - a.fin) || b.dist - a.dist);
  }
  renderHud() {
    const el = $('race-hud');
    const rows = this.standings().map((x, i) => `<div class="hr ${x.me ? 'me' : ''} ${x.out ? 'out' : ''}"><b>${i + 1}</b><span>${esc(x.name)}</span><span>${x.fin ? '🏁' : Math.min(this.len, Math.floor(x.dist)) + ' m'}</span></div>`).join('');
    const pct = Math.min(100, (this.drive.distance / this.len) * 100);
    el.innerHTML = `<div class="rh-title">🏁 RACE · ${this.len} m</div><div class="rh-bar"><i style="width:${pct}%"></i></div>${rows}`;
  }

  // the run is over for me (finished, wrecked, out of fuel, quit…)
  end() {
    if (this.done) return;
    this.done = true;
    if (!this.finished) net.send({ t: 'rd', dnf: true, dist: this.drive.distance });
    this.renderHud();
  }
  dispose() {
    this.end();
    for (const gh of this.ghosts.values()) {
      this.drive.scene.remove(gh.g, gh.tag);
      gh.g.traverse((o) => { if (o.isMesh && o.geometry.userData.merged) o.geometry.dispose(); });
      gh.tag.material.map.dispose(); gh.tag.material.dispose();
    }
    this.ghosts.clear();
    if (this.arch) {
      this.drive.scene.remove(this.arch);
      this.arch.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); if (o.material.map) o.material.map.dispose(); } });
      this.arch = null;
    }
    for (const f of this.offs) f();
    $('race-hud').hidden = true;
  }
}

// a chequered FINISH arch across the road where the race ends (finish = this far north of the start)
function finishArch(x0, z) {
  let q = roadNear(x0, z, 200);
  for (let i = 0; i < 3 && q.edge; i++) q = roadNear(q.edge.xs[q.k], z, 60);
  const g = new THREE.Group();
  if (!q.edge) return g;
  const e = q.edge, k = q.k, k2 = Math.min(e.n - 1, k + 1), k1 = Math.max(0, k2 - 1);
  const x = e.xs[k], zz = e.zs[k], y = e.ys ? e.ys[k] : heightAt(x, zz), yaw = Math.atan2(e.xs[k2] - e.xs[k1], e.zs[k2] - e.zs[k1]);
  const w = e.hw * 2 + 4;
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const t = c.getContext('2d');
  for (let i = 0; i < 32; i++) for (let j = 0; j < 6; j++) { t.fillStyle = (i + j) % 2 ? '#111' : '#fff'; t.fillRect(i * 16, j * 16, 16, 16); }
  t.fillStyle = '#1b1f2a'; t.fillRect(150, 14, 212, 68);
  t.fillStyle = '#ffc23a'; t.font = 'bold 54px Rubik, sans-serif'; t.textAlign = 'center'; t.textBaseline = 'middle'; t.fillText('FINISH', 256, 50);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const red = new THREE.MeshLambertMaterial({ color: 0xd8352a });
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 7.5, 12), red); p.position.set(s * w / 2, 3.75, 0); p.castShadow = true; g.add(p); }
  const ban = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 96 / 512 * 1.4), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  ban.position.y = 7.2; ban.rotation.y = Math.PI; g.add(ban); // faces the oncoming racers
  // chequered line on the road
  const lc = document.createElement('canvas'); lc.width = 256; lc.height = 16;
  const lt = lc.getContext('2d');
  for (let i = 0; i < 32; i++) for (let j = 0; j < 2; j++) { lt.fillStyle = (i + j) % 2 ? '#111' : '#fff'; lt.fillRect(i * 8, j * 8, 8, 8); }
  const ltex = new THREE.CanvasTexture(lc); ltex.colorSpace = THREE.SRGBColorSpace;
  const line = new THREE.Mesh(new THREE.PlaneGeometry(e.hw * 2, 1.2), new THREE.MeshLambertMaterial({ map: ltex, polygonOffset: true, polygonOffsetFactor: -4 }));
  line.rotation.x = -Math.PI / 2; line.position.y = 0.06; g.add(line);
  g.position.set(x, y, zz);
  g.rotation.y = yaw;
  return g;
}
