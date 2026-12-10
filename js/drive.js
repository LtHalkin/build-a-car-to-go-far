import * as THREE from 'three';
import { ITEMS } from './data.js';
import { makePart } from './models.js';
import { World, heightAt, roadX, START_Z } from './world.js';
import { Vehicle } from './physics.js';
import { engineStart, engineUpdate, engineStop, sfx } from './audio.js';
import { earningsFor } from './data.js';

const DT = 1 / 240;
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

function skyDome() {
  const g = new THREE.SphereGeometry(900, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x3d8fd6) }, mid: { value: new THREE.Color(0xa9d2ef) }, bot: { value: new THREE.Color(0xf6cf9a) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP; void main(){ float h = vP.y; vec3 c = h > 0.08 ? mix(mid, top, smoothstep(0.08, 0.6, h)) : mix(bot, mid, smoothstep(-0.05, 0.08, h)); gl_FragColor = vec4(c,1.0); }',
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = -1;
  return mesh;
}

export class DriveMode {
  constructor(renderer, hooks) {
    this.renderer = renderer;
    this.hooks = hooks; // { onRunEnd(result) }
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xf2d3a6, 120, 650);
    this.sky = skyDome();
    this.scene.add(this.sky);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.2, 1500);
    this.scene.add(new THREE.HemisphereLight(0xdcecff, 0xb98a5c, 1.25));
    this.sun = new THREE.DirectionalLight(0xfff0d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 200 });
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);
    this.world = new World(this.scene);
    this.input = { throttle: 0, brake: false, steer: 0, boost: false };
    this.keys = new Set();
    this.touch = {};
    this.active = false;
    this.bindInput();
    this.dust = this.makeDust();
  }

  makeDust() {
    const n = 120;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const g2 = cv.getContext('2d');
    const gr = g2.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, 32, 32);
    const m = new THREE.PointsMaterial({ color: 0xe8c79a, size: 1.1, map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.6, depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    this.scene.add(pts);
    return { pts, n, i: 0, life: new Float32Array(n), vel: new Float32Array(n * 3) };
  }
  emitDust(p) {
    const d = this.dust, k = d.i++ % d.n;
    const pos = d.pts.geometry.attributes.position.array;
    pos[k * 3] = p.x + (Math.random() - 0.5); pos[k * 3 + 1] = p.y + 0.1; pos[k * 3 + 2] = p.z + (Math.random() - 0.5);
    d.vel[k * 3] = (Math.random() - 0.5) * 2; d.vel[k * 3 + 1] = 1 + Math.random() * 1.5; d.vel[k * 3 + 2] = (Math.random() - 0.5) * 2;
    d.life[k] = 1;
  }
  updateDust(dt) {
    const d = this.dust, pos = d.pts.geometry.attributes.position.array;
    for (let k = 0; k < d.n; k++) {
      if (d.life[k] <= 0) { pos[k * 3 + 1] = -1000; continue; }
      d.life[k] -= dt * 1.2;
      pos[k * 3] += d.vel[k * 3] * dt; pos[k * 3 + 1] += d.vel[k * 3 + 1] * dt; pos[k * 3 + 2] += d.vel[k * 3 + 2] * dt;
    }
    d.pts.geometry.attributes.position.needsUpdate = true;
  }

  bindInput() {
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      this.keys.add(e.code);
      if (e.code === 'KeyR') this.tryRightUp();
      if (e.code === 'Escape') this.finish('Returned to garage');
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.querySelectorAll('[data-touch]').forEach((b) => {
      const k = b.dataset.touch;
      const on = (e) => { e.preventDefault(); this.touch[k] = true; b.classList.add('on'); if (k === 'flip') this.tryRightUp(); };
      const off = (e) => { e.preventDefault(); this.touch[k] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointerleave', off);
      b.addEventListener('pointercancel', off);
    });
  }

  readInput() {
    const k = this.keys, t = this.touch;
    const gas = k.has('KeyW') || k.has('ArrowUp') || k.has('Space') || t.gas;
    const brake = k.has('KeyS') || k.has('ArrowDown') || k.has('ControlLeft') || t.brake;
    const left = k.has('KeyA') || k.has('ArrowLeft') || t.left;
    const right = k.has('KeyD') || k.has('ArrowRight') || t.right;
    this.input.throttle = gas ? 1 : 0;
    this.input.brake = !!brake;
    this.input.steer = (left ? 1 : 0) - (right ? 1 : 0);
    this.input.boost = !!(k.has('ShiftLeft') || k.has('ShiftRight') || t.boost);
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
    return car;
  }

  start(spec) {
    this.spec = spec;
    if (this.car) this.scene.remove(this.car);
    this.car = this.buildCarMesh(spec);
    this.scene.add(this.car);
    let minY = 0;
    for (const c of spec.cells) minY = Math.min(minY, c.y - c.rad);
    for (const w of spec.wheels) minY = Math.min(minY, w.y - w.hang - w.r);
    const x0 = roadX(START_Z);
    const start = new THREE.Vector3(x0, heightAt(x0, START_Z) - minY + 0.15, START_Z);
    this.vehicle = new Vehicle(spec, start);
    this.world.update(START_Z);
    this.distance = 0;
    this.time = 0;
    this.acc = 0;
    this.stillTime = 0;
    this.flipTime = 0;
    this.flipsLeft = 3;
    this.ended = false;
    this.maxSpeed = 0;
    this.bestAir = 0;
    this.camPos = null;
    this.shake = 0;
    this.active = true;
    this.keys.clear();
    this.touch = {};
    document.querySelectorAll('[data-touch]').forEach((b) => b.classList.remove('on'));
    $('hud-boost-wrap').hidden = !(spec.thrust > 0);
    $('hud-flip').textContent = `R  flip (${this.flipsLeft})`;
    this.message('GO!', 1.2);
    engineStart();
  }

  tryRightUp() {
    if (!this.vehicle || this.ended) return;
    const up = this.vehicle.upVec(new THREE.Vector3());
    if (up.y > 0.6 && this.vehicle.grounded) return;
    if (this.flipsLeft <= 0) { this.message('No flips left', 1); return; }
    this.flipsLeft--;
    $('hud-flip').textContent = `R  flip (${this.flipsLeft})`;
    this.vehicle.rightUp();
    this.flipTime = 0;
  }

  message(text, secs = 1.5, cls = '') {
    const el = $('hud-msg');
    el.textContent = text;
    el.className = `hud-msg show ${cls}`;
    clearTimeout(this._msgT);
    this._msgT = setTimeout(() => (el.className = 'hud-msg'), secs * 1000);
  }

  finish(reason) {
    if (this.ended) return;
    this.ended = true;
    this.active = false;
    engineStop();
    const distance = Math.max(0, Math.floor(this.distance));
    this.hooks.onRunEnd({ distance, earned: earningsFor(distance), reason, maxSpeed: this.maxSpeed, bestAir: this.bestAir });
  }

  update(dt) {
    if (!this.vehicle) return;
    if (this.active) this.readInput();
    const veh = this.vehicle;
    if (!this.ended) {
      this.acc += Math.min(dt, 0.1);
      let steps = 0;
      const prevHealth = veh.health;
      while (this.acc >= DT && steps < 40) {
        veh.step(DT, this.input);
        this.acc -= DT;
        steps++;
      }
      this.time += dt;
      this.distance = Math.max(this.distance, veh.p.z - START_Z);
      const sp = veh.speed();
      this.maxSpeed = Math.max(this.maxSpeed, sp);
      if (!veh.grounded) this.bestAir = Math.max(this.bestAir, veh.airTime);
      if (veh.health < prevHealth) {
        sfx('crash');
        this.shake = Math.min(1, (prevHealth - veh.health) / 60);
        this.hooks.onHit && this.hooks.onHit();
      }
      // end conditions
      if (veh.health <= 0) { this.message('WRECKED!', 2, 'bad'); this.finish('Wrecked'); }
      const up = veh.upVec(new THREE.Vector3());
      if (up.y < 0.3 && sp < 3) this.flipTime += dt; else this.flipTime = 0;
      if (this.flipTime > 1.2 && this.flipsLeft > 0 && this.flipTime < 1.3) this.message('Press R to flip back', 2);
      if (this.flipTime > 5) { this.message('FLIPPED!', 2, 'bad'); this.finish('Flipped over'); }
      if (veh.fuel <= 0) {
        if (!this._outMsg) { this._outMsg = true; this.message('OUT OF FUEL', 2.5, 'bad'); }
        if (sp < 0.6 && veh.grounded) this.stillTime += dt; else this.stillTime = 0;
        if (this.stillTime > 1.5) this.finish('Out of fuel');
      } else {
        this._outMsg = false;
        if (sp < 0.3 && this.time > 6 && this.input.throttle === 0) this.stillTime = 0;
      }
      // stuck with fuel but not moving for a long time
      if (veh.fuel > 0 && sp < 0.4 && this.time > 4) { this.stuckTime = (this.stuckTime || 0) + dt; if (this.stuckTime > 12) this.finish('Stuck'); }
      else this.stuckTime = 0;
      if (veh.p.y < -200) this.finish('Fell off the world');
      engineUpdate(sp, this.input.throttle && veh.fuel > 0 ? 1 : 0, veh.boosting, veh.fuel > 0);
      // dust from wheels
      if (veh.grounded && sp > 4) {
        const n = Math.min(3, Math.floor(sp / 8) + 1);
        for (let i = 0; i < n; i++) {
          const w = veh.wheels[(Math.random() * veh.wheels.length) | 0];
          if (w && w.contact) {
            const wp = new THREE.Vector3(w.x, w.y - w.curHang - w.r, w.z).applyQuaternion(veh.q).add(veh.p);
            this.emitDust(wp);
          }
        }
      }
    }
    this.updateDust(dt);
    this.world.update(veh.p.z);

    // sync visuals
    this.car.position.copy(veh.p);
    this.car.quaternion.copy(veh.q);
    veh.wheels.forEach((w, i) => {
      const m = this.wheelMeshes[i];
      if (!m) return;
      m.g.position.y += (-w.curHang - m.g.position.y) * 0.5;
      m.g.rotation.y = w.steerAngle;
      m.spin.rotation.x = w.spin;
    });
    for (const f of this.flames) {
      f.visible = veh.boosting;
      if (f.visible) f.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    }

    // camera
    const fwd = veh.forward(new THREE.Vector3());
    const flat = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (flat.lengthSq() < 0.01) flat.set(0, 0, 1);
    flat.normalize();
    const vflat = new THREE.Vector3(veh.v.x, 0, veh.v.z);
    if (vflat.length() > 3 && vflat.dot(flat) > 0) flat.lerp(vflat.normalize(), 0.35).normalize();
    const R = veh.radius;
    const dist = 5 + R * 1.7, hgt = 2.2 + R * 0.7;
    const want = veh.p.clone().addScaledVector(flat, -dist);
    want.y = Math.max(veh.p.y + hgt, heightAt(want.x, want.z) + 1.5);
    if (!this.camPos) this.camPos = want.clone();
    this.camPos.lerp(want, 1 - Math.exp(-dt * 5));
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.6;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.6;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(veh.p.x + flat.x * 4, veh.p.y + 1, veh.p.z + flat.z * 4);
    const fov = 62 + Math.min(14, veh.speed() * 0.18);
    if (Math.abs(this.camera.fov - fov) > 0.1) { this.camera.fov += (fov - this.camera.fov) * 0.1; this.camera.updateProjectionMatrix(); }
    this.sky.position.copy(this.camera.position);
    this.sun.position.set(veh.p.x - 40, veh.p.y + 80, veh.p.z - 30);
    this.sun.target.position.copy(veh.p);

    this.updateHud();
  }

  updateHud() {
    const veh = this.vehicle;
    const spec = this.spec;
    $('hud-dist').textContent = `${fmt(this.distance)} m`;
    $('hud-earn').textContent = `+${fmt(earningsFor(this.distance))}`;
    const kmh = veh.speed() * 3.6;
    $('hud-speed').textContent = fmt(kmh);
    $('hud-needle').style.transform = `rotate(${-120 + Math.min(240, (kmh / 300) * 240)}deg)`;
    const fuelPct = spec.fuelCap ? (veh.fuel / spec.fuelCap) * 100 : 0;
    $('hud-fuel').style.setProperty('--p', fuelPct.toFixed(1));
    $('hud-fuel-txt').textContent = `${veh.fuel.toFixed(1)} / ${spec.fuelCap} L`;
    $('hud-fuel').classList.toggle('low', fuelPct < 20);
    const hpPct = (veh.health / spec.health) * 100;
    $('hud-health-bar').style.width = `${hpPct}%`;
    $('hud-health-bar').classList.toggle('low', hpPct < 30);
    if (spec.thrust > 0) $('hud-boost-bar').style.width = `${(veh.boostLeft / spec.boostImpulse) * 100}%`;
    const airEl = $('hud-air');
    if (!veh.grounded && veh.airTime > 0.6) { airEl.textContent = `AIR ${veh.airTime.toFixed(1)}s`; airEl.classList.add('show'); }
    else airEl.classList.remove('show');
  }

  exit() {
    this.active = false;
    engineStop();
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
