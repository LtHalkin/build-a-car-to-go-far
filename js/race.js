// One online race from the driver's seat: countdown, other racers' ghost cars, live standings.
import * as THREE from 'three';
import { net } from './net.js';
import { carGroup, labelSprite } from './street.js';
import { sfx } from './audio.js';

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
  control(input) {
    if (!this.frozen) return;
    input.throttle = 0; input.brake = true; input.handbrake = true; input.boost = false;
  }

  update(dt) {
    const d = this.drive;
    const left = this.goAt - Date.now();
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
    if (!this.finished && !this.done && !this.frozen && d.distance >= this.len) {
      this.finished = true;
      this.time = Date.now() - this.goAt;
      net.send({ t: 'rd', dist: d.distance });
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
    for (const f of this.offs) f();
    $('race-hud').hidden = true;
  }
}
