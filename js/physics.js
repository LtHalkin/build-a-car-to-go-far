import * as THREE from 'three';
import { heightAt, normalAt, surfaceAt, collidersNear, WATER } from './terrain.js';

const G = 9.81;
const V = () => new THREE.Vector3();
const tmp = { a: V(), b: V(), c: V(), d: V(), e: V(), n: V(), up: V(), fwd: V(), side: V(), r: V(), vp: V(), f: V(), t: V(), w: V(), Y: new THREE.Vector3(0, 1, 0) };
const qTmp = new THREE.Quaternion();
const m3 = new THREE.Matrix3();
const m3t = new THREE.Matrix3();
const mat4 = new THREE.Matrix4();
const near = { spheres: [], cyls: [], boxes: [] };
// grip multipliers per surface: [road grip weight, offroad grip weight]
const SURF = { asphalt: [1, 0, 1], dirt: [0.45, 0.55, 0.92], sand: [0, 1, 1], grass: [0.35, 0.65, 0.95], snow: [0, 0.75, 0.85] };
const GEARS = [0.18, 0.34, 0.52, 0.72, 1.0];

// Rigid-body car: raycast wheels with spring suspension and a friction circle,
// sphere-per-cell hull contacts against terrain and the world's obstacles.
export class Vehicle {
  constructor(spec, startPos, yaw = 0) {
    this.spec = spec;
    this.m = spec.mass;
    this.p = startPos.clone();
    this.v = V();
    this.w = V();
    this.q = new THREE.Quaternion().setFromAxisAngle(tmp.Y, yaw);
    this.F = V();
    this.T = V();
    this.fuel = spec.fuelCap;
    this.health = spec.health;
    this.boostLeft = spec.boostImpulse; // N*s
    this.boosting = false;
    this.wheels = spec.wheels.map((w) => ({ ...w, comp: 0, contact: false, spin: 0, steerAngle: 0, curHang: w.hang, slip: 0, cp: V(), surface: 'sand', rear: false }));
    let minZ = Infinity, maxZ = -Infinity;
    for (const w of this.wheels) { minZ = Math.min(minZ, w.z); maxZ = Math.max(maxZ, w.z); }
    for (const w of this.wheels) w.rear = w.z < (minZ + maxZ) / 2 - 0.1 || (!w.steer && maxZ - minZ < 0.2);
    const n = Math.max(1, this.wheels.length);
    this.k = (this.m * G) / n / 0.2;
    this.c = 2 * 0.55 * Math.sqrt(this.k * (this.m / n));
    this.dragK = 0.5 * 1.2 * 0.9 * spec.frontalArea + 0.06 * spec.wingArea;
    this.P = spec.hp * 746 * 0.7;
    this.hitCooldown = 0;
    this.impact = 0; this.knocked = [];
    this.grounded = false;
    this.airTime = 0;
    this.gear = 1; this.rpm = 900;
    this.scrape = 0; this.scrapePos = V();
    this.submerged = 0;
    this.grav = 1; // admin moon gravity lowers this
    this.hitTraffic = false;
    let br = 1;
    for (const c of spec.cells) br = Math.max(br, Math.hypot(c.x, c.y, c.z) + 0.6);
    for (const w of spec.wheels) br = Math.max(br, Math.hypot(w.x, w.y, w.z) + w.r + 0.6);
    this.radius = br;
    this.Iavg = (spec.inertia.x + spec.inertia.z) / 2;
  }

  speed() { return this.v.length(); }
  forward(out) { return out.set(0, 0, 1).applyQuaternion(this.q); }
  upVec(out) { return out.set(0, 1, 0).applyQuaternion(this.q); }

  addForceAt(F, point) {
    this.F.add(F);
    tmp.t.subVectors(point, this.p).cross(F);
    this.T.add(tmp.t);
  }
  velAt(point, out) {
    return out.subVectors(point, this.p).crossVectors(this.w, out).add(this.v);
  }

  step(dt, input) {
    const { spec } = this;
    this.F.set(0, -this.m * G * this.grav, 0);
    this.T.set(0, 0, 0);
    const up = this.upVec(tmp.up);
    const fwdBody = this.forward(tmp.fwd);
    if (!this._nearT || this._nearT <= 0) { collidersNear(this.p.x, this.p.z, this.radius + 6, near); this._nearT = 0.05; }
    this._nearT -= dt;

    // ----- engine & gears -----
    const hasFuel = this.fuel > 0;
    const throttle = hasFuel ? Math.max(0, input.throttle) : 0;
    const brake = input.brake;
    const vFwd = this.v.dot(fwdBody);
    if (hasFuel && !this.infFuel) this.fuel = Math.max(0, this.fuel - spec.fuelUse * (0.08 + 0.92 * Math.max(throttle, brake && vFwd < 0.5 ? 0.6 : 0)) * dt);
    const engineForce = this.P > 0 ? Math.min(this.P / Math.max(Math.abs(vFwd), 2.5), this.P / 1.2) : 0;
    const top = Math.max(8, spec.topSpeed || 10);
    const frac = Math.abs(vFwd) / top;
    let g = 0; while (g < GEARS.length - 1 && frac > GEARS[g] * 0.92) g++;
    this.gear = g + 1;
    const lo = g ? GEARS[g - 1] * 0.92 : 0;
    const want = 900 + Math.min(1, (frac - lo) / (GEARS[g] - lo * 0.6)) * 5200 + throttle * 300;
    this.rpm += (want - this.rpm) * Math.min(1, dt * 8);

    // ----- wheels: suspension -----
    let contacts = 0;
    for (const w of this.wheels) w.contact = false;
    const steerMax = 0.6 / (1 + Math.abs(vFwd) / 16);
    for (const w of this.wheels) {
      w.steerAngle += ((w.steer ? input.steer * steerMax : 0) - w.steerAngle) * Math.min(1, dt * 10);
      const mount = tmp.a.set(w.x, w.y, w.z).applyQuaternion(this.q).add(this.p);
      const maxLen = w.hang + w.travel;
      if (up.y < 0.25) { w.curHang = maxLen; continue; }
      const gh = heightAt(mount.x, mount.z);
      const dist = (mount.y - gh) / up.y;
      const reach = maxLen + w.r;
      if (dist > reach) { w.curHang = maxLen; continue; }
      if (dist < -0.6) { w.curHang = 0; continue; }
      const comp = Math.min(reach - dist, maxLen + 0.4);
      w.curHang = Math.max(0, dist - w.r);
      w.contact = true;
      contacts++;
      const vp = this.velAt(mount, tmp.vp);
      const compRate = -vp.y / up.y;
      let Fs = this.k * comp + this.c * compRate;
      if (comp > maxLen) Fs += this.k * 6 * (comp - maxLen);
      Fs = Math.max(0, Fs);
      w.load = Fs;
      tmp.f.copy(up).multiplyScalar(Fs);
      this.addForceAt(tmp.f, mount);
    }
    this.grounded = contacts > 0;

    // ----- wheels: traction -----
    let slipSum = 0;
    for (const w of this.wheels) {
      w.slip = 0;
      if (!w.contact) { w.spin += (w.spinRate || 0) * dt; w.spinRate = (w.spinRate || 0) * 0.99; continue; }
      const mount = tmp.a.set(w.x, w.y, w.z).applyQuaternion(this.q).add(this.p);
      const cp = tmp.b.copy(up).multiplyScalar(-(w.curHang + w.r)).add(mount);
      w.cp.copy(cp);
      const n = normalAt(cp.x, cp.z, tmp.n);
      qTmp.setFromAxisAngle(up, w.steerAngle);
      const f = tmp.c.copy(fwdBody).applyQuaternion(qTmp);
      f.addScaledVector(n, -f.dot(n)).normalize();
      const s = tmp.d.crossVectors(n, f).normalize();
      const vp = this.velAt(cp, tmp.vp);
      const vf = vp.dot(f), vs = vp.dot(s);
      if (!this._surfT || this._surfT <= 0) w.surface = surfaceAt(cp.x, cp.z);
      const sf = SURF[w.surface] || SURF.sand;
      const mu = (w.grip * sf[0] + w.offroad * sf[1]) * sf[2] * 1.12;
      const N = w.load;
      const mEff = this.m / Math.max(1, contacts);
      let Fx = 0;
      if (throttle > 0) Fx += (engineForce * throttle) / contacts;
      if (brake) {
        if (vf > 0.6) Fx -= Math.min(mEff * 14, N * mu);
        else if (hasFuel) Fx -= (engineForce * 0.5) / contacts;
      }
      const hand = input.handbrake && w.rear;
      if (hand) Fx -= Math.sign(vf) * Math.min(Math.abs(vf) * mEff * 6, N * mu * 0.8);
      if (!throttle && !brake) Fx -= vf * mEff * 0.15;
      Fx -= 0.02 * N * Math.max(-1, Math.min(1, vf * 2));
      let Fy = -vs * mEff * 22;
      const lim = mu * N * (hand ? 0.38 : 1);
      const mag = Math.hypot(Fx, Fy);
      if (mag > lim && mag > 0) { Fx *= lim / mag; Fy *= lim / mag; w.slip = Math.min(1, (mag - lim) / (lim + 1) + Math.abs(vs) * 0.05); }
      if (hand && Math.abs(vf) > 3) w.slip = Math.max(w.slip, 0.6);
      if (brake && vf > 8 && w.slip < 0.3 && N * mu < mEff * 14) w.slip = 0.4;
      slipSum += w.slip;
      tmp.e.copy(f).multiplyScalar(Fx).addScaledVector(s, Fy);
      const h = tmp.r.subVectors(this.p, cp).dot(up);
      cp.addScaledVector(up, h * 0.55);
      this.addForceAt(tmp.e, cp);
      w.spinRate = hand ? 0 : vf / w.r;
      w.spin += w.spinRate * dt;
    }
    if (!this._surfT || this._surfT <= 0) this._surfT = 0.1;
    this._surfT -= dt;
    this.slip = contacts ? slipSum / contacts : 0;

    // ----- hull vs terrain and obstacles -----
    this.impact = 0;
    this.scrape = 0;
    const cells = spec.cells;
    const hitList = this._hits || (this._hits = []);
    hitList.length = 0;
    const nearGround = this.p.y - heightAt(this.p.x, this.p.z) < this.radius + 1.5;
    const obstacles = near.spheres.length + near.cyls.length + near.boxes.length;
    if (nearGround || obstacles) {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const wp = tmp.a.set(c.x, c.y, c.z).applyQuaternion(this.q).add(this.p);
        const h = heightAt(wp.x, wp.z);
        const depth = h + c.rad - wp.y;
        if (depth > 0) { const n = normalAt(wp.x, wp.z, tmp.n); hitList.push(wp.x, wp.y, wp.z, depth, n.x, n.y, n.z, 0, null); }
        for (const rk of near.spheres) {
          const dx = wp.x - rk.x, dy = (wp.y - rk.y) / rk.sy, dz = wp.z - rk.z;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          const pen = rk.R * 0.95 + c.rad - d;
          if (pen > 0 && d > 1e-4) hitList.push(wp.x, wp.y, wp.z, Math.min(pen, 0.8), dx / d, dy / d, dz / d, 1, null);
        }
        for (const cy of near.cyls) {
          if (cy.down || wp.y < cy.y0 - c.rad || wp.y > cy.y0 + cy.h + c.rad) continue;
          const dx = wp.x - cy.x, dz = wp.z - cy.z;
          const d = Math.hypot(dx, dz);
          const pen = cy.r + c.rad - d;
          if (pen > 0 && d > 1e-4 && cy.lamp) {
            // street lamps snap off when hit with any real speed
            const vp = this.velAt(wp, tmp.vp);
            if (-(vp.x * dx + vp.z * dz) / d > 2) {
              cy.down = true;
              const l = Math.hypot(vp.x, vp.z) || 1;
              cy.lamp.fx = vp.x / l; cy.lamp.fz = vp.z / l;
              this.knocked.push(cy);
              this.v.multiplyScalar(this.m / (this.m + 120));
              continue;
            }
          }
          if (pen > 0 && d > 1e-4) hitList.push(wp.x, wp.y, wp.z, Math.min(pen, 0.8), dx / d, 0, dz / d, 2, null);
        }
        for (const b of near.boxes) {
          const dx = wp.x - b.x, dz = wp.z - b.z;
          const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
          const cx = Math.max(-b.hx, Math.min(b.hx, lx)), cz = Math.max(-b.hz, Math.min(b.hz, lz));
          const cy = Math.max(b.y0, Math.min(b.y0 + b.h, wp.y));
          let nx = lx - cx, ny = wp.y - cy, nz = lz - cz;
          let d = Math.sqrt(nx * nx + ny * ny + nz * nz);
          let pen;
          if (d < 1e-4) {
            // centre inside the box: push out through the nearest face
            const ex = b.hx - Math.abs(lx), ez = b.hz - Math.abs(lz), ey = b.y0 + b.h - wp.y;
            if (ey < ex && ey < ez) { nx = 0; ny = 1; nz = 0; pen = ey + c.rad; }
            else if (ex < ez) { nx = Math.sign(lx) || 1; ny = 0; nz = 0; pen = ex + c.rad; }
            else { nx = 0; ny = 0; nz = Math.sign(lz) || 1; pen = ez + c.rad; }
            d = 1;
          } else pen = c.rad - d;
          if (pen > 0) {
            nx /= d; ny /= d; nz /= d;
            const wx = nx * b.c + nz * b.s, wz = -nx * b.s + nz * b.c;
            hitList.push(wp.x, wp.y, wp.z, Math.min(pen, 0.8), wx, ny, wz, 3, b);
          }
        }
      }
    }
    const hits = hitList.length / 9;
    if (hits) {
      // ground and obstacle contacts share stiffness within their own group, so a
      // post or wall is not softened by however many cells are resting on the ground
      let nG = 0;
      for (let i = 7; i < hitList.length; i += 9) if (hitList[i] === 0) nG++;
      const nO = hits - nG;
      for (let i = 0; i < hitList.length; i += 9) {
        const wp = tmp.a.set(hitList[i], hitList[i + 1], hitList[i + 2]);
        const depth = hitList[i + 3], kind = hitList[i + 7], box = hitList[i + 8];
        const nk = kind === 0 ? nG : nO;
        const kEach = (this.m * 700) / nk, cEach = (this.m * 28) / nk;
        const n = tmp.n.set(hitList[i + 4], hitList[i + 5], hitList[i + 6]);
        const vp = this.velAt(wp, tmp.vp);
        if (box && box.vx !== undefined) { vp.x -= box.vx; vp.z -= box.vz; }
        const vn = vp.dot(n);
        if (-vn > this.impact) this.impact = -vn;
        const Fn = Math.max(0, kEach * depth - cEach * vn);
        tmp.f.copy(n).multiplyScalar(Fn);
        tmp.e.copy(vp).addScaledVector(n, -vn);
        const vt = tmp.e.length();
        if (vt > 1e-3) {
          const ff = Math.min(vt * (this.m / nk) * 15, (kind === 0 ? 0.55 : 0.35) * Fn);
          tmp.f.addScaledVector(tmp.e, -ff / vt);
          if (kind === 0 && vt > 5 && this.scrape < vt) { this.scrape = vt; this.scrapePos.copy(wp); }
        }
        this.addForceAt(tmp.f, wp);
        if (kind > 0 && -vn > 2.5 && this.hitCooldown <= 0) {
          this.damage((-vn - 2.5) * 14 * Math.pow(this.m / 400, 0.35), kind === 3 && box.traffic ? 'traffic' : kind === 3 ? 'wall' : kind === 2 ? 'tree' : 'rock');
          if (box && box.traffic) box.hit = true;
        }
        if (box && box.traffic && -vn > 1) box.hit = true;
      }
      if (this.impact > 9 && this.hitCooldown <= 0) this.damage((this.impact - 9) * 10 * Math.pow(this.m / 400, 0.35), 'ground');
    }
    if (this.hitCooldown > 0) this.hitCooldown -= dt;

    // ----- aero, boost, wings, downforce -----
    const sp = this.v.length();
    if (sp > 0.01) this.F.addScaledVector(this.v, -this.dragK * sp);
    if (this.grounded) this.F.addScaledVector(up, -Math.min(this.m * G * 0.45, 0.35 * sp * sp * (1 + spec.frontalArea * 0.2)));
    this.boosting = false;
    if (input.boost && this.boostLeft > 0 && spec.thrust > 0) {
      this.boosting = true;
      this.F.addScaledVector(fwdBody, spec.thrust);
      if (!this.infFuel) this.boostLeft = Math.max(0, this.boostLeft - spec.thrust * dt);
    }
    if (spec.wingArea > 0) {
      const vf = Math.max(0, this.v.dot(fwdBody));
      const lift = Math.min(0.5 * 1.2 * vf * vf * spec.wingArea * 0.55, this.m * G * 0.85);
      this.F.addScaledVector(up, lift);
    }
    // ----- stability assist: keeps the car on its wheels unless something big happens
    if (this.grounded && up.y > 0.35) {
      const axis = tmp.w.crossVectors(up, tmp.Y);
      this.T.addScaledVector(axis, this.Iavg * 9);
      const wu = this.w.dot(up);
      tmp.e.copy(this.w).addScaledVector(up, -wu);
      this.T.addScaledVector(tmp.e, -this.Iavg * 2.5);
      if (Math.abs(input.steer) < 0.1 && !input.handbrake && sp > 6) this.T.addScaledVector(up, -wu * spec.inertia.y * 1.8);
    }
    // air control
    if (!this.grounded) {
      this.airTime += dt;
      const right = tmp.r.set(1, 0, 0).applyQuaternion(this.q);
      const ctl = this.m * 2.2;
      this.T.addScaledVector(right, (input.throttle - (input.brake ? 1 : 0)) * ctl * 0.6);
      this.T.addScaledVector(fwdBody, -input.steer * ctl * 0.6);
    } else this.airTime = 0;
    // water: drag and a little buoyancy
    const sub = WATER - (this.p.y - 0.3);
    if (sub > 0) {
      const k = Math.min(1, sub / 1.5);
      this.F.y += this.m * G * 0.55 * k;
      this.F.addScaledVector(this.v, -this.m * 1.6 * k);
      this.w.multiplyScalar(1 - Math.min(0.5, 2 * dt * k));
      this.submerged = k;
    } else this.submerged = 0;

    // ----- integrate -----
    this.v.addScaledVector(this.F, dt / this.m);
    this.p.addScaledVector(this.v, dt);
    mat4.makeRotationFromQuaternion(this.q);
    const R = m3.setFromMatrix4(mat4);
    const RT = m3t.copy(R).transpose();
    const tb = tmp.e.copy(this.T).applyMatrix3(RT);
    tb.x /= spec.inertia.x; tb.y /= spec.inertia.y; tb.z /= spec.inertia.z;
    tb.applyMatrix3(R);
    this.w.addScaledVector(tb, dt);
    this.w.multiplyScalar(1 - Math.min(0.5, (this.grounded ? 0.8 : 0.4) * dt));
    const wl = this.w.length();
    if (wl > 14) this.w.multiplyScalar(14 / wl);
    qTmp.set(this.w.x * dt * 0.5, this.w.y * dt * 0.5, this.w.z * dt * 0.5, 0).multiply(this.q);
    this.q.x += qTmp.x; this.q.y += qTmp.y; this.q.z += qTmp.z; this.q.w += qTmp.w;
    this.q.normalize();
    const floor = heightAt(this.p.x, this.p.z) - 0.2;
    if (this.p.y < floor) { this.p.y = floor; if (this.v.y < 0) this.v.y *= -0.2; }
  }

  damage(amount, kind) {
    if (amount <= 0 || this.god) return;
    this.health = Math.max(0, this.health - amount);
    this.hitCooldown = 0.35;
    this.lastHit = { amount, kind };
  }

  refuel(litres) { this.fuel = Math.min(this.spec.fuelCap, this.fuel + litres); }

  // Put the car back on its wheels where it stands.
  rightUp() {
    const fwd = this.forward(tmp.a);
    const yaw = Math.atan2(fwd.x, fwd.z);
    this.q.setFromAxisAngle(tmp.Y, yaw);
    this.p.y = Math.max(heightAt(this.p.x, this.p.z), WATER) + this.radius * 0.6 + 1;
    this.v.set(0, 0, 0);
    this.w.set(0, 0, 0);
  }
}
