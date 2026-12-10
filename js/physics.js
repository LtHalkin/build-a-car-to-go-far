import * as THREE from 'three';
import { heightAt, groundAt, normalAt, rocksNear, onRoad } from './world.js';

const G = 9.81;
const V = () => new THREE.Vector3();
const tmp = { a: V(), b: V(), c: V(), d: V(), e: V(), n: V(), up: V(), fwd: V(), side: V(), r: V(), vp: V(), f: V(), t: V() };
const qTmp = new THREE.Quaternion();
const m3 = new THREE.Matrix3();
const m3t = new THREE.Matrix3();
const mat4 = new THREE.Matrix4();
const rocks = [];

// Simple rigid-body vehicle: raycast wheels with spring suspension and a friction circle,
// sphere-per-cell hull contacts against terrain and rocks.
export class Vehicle {
  constructor(spec, startPos) {
    this.spec = spec;
    this.m = spec.mass;
    this.p = startPos.clone();
    this.v = V();
    this.w = V();
    this.q = new THREE.Quaternion();
    this.F = V();
    this.T = V();
    this.fuel = spec.fuelCap;
    this.health = spec.health;
    this.boostLeft = spec.boostImpulse; // N*s
    this.boosting = false;
    this.wheels = spec.wheels.map((w) => ({ ...w, comp: 0, contact: false, spin: 0, steerAngle: 0, curHang: w.hang }));
    const n = Math.max(1, this.wheels.length);
    this.k = (this.m * G) / n / 0.2;
    this.c = 2 * 0.55 * Math.sqrt(this.k * (this.m / n));
    this.dragK = 0.5 * 1.2 * 0.9 * spec.frontalArea + 0.06 * spec.wingArea;
    this.P = spec.hp * 746 * 0.7;
    this.hitCooldown = 0;
    this.impact = 0; // strongest impact this frame, for camera shake / sounds
    this.grounded = false;
    this.airTime = 0;
    let br = 1;
    for (const c of spec.cells) br = Math.max(br, Math.hypot(c.x, c.y, c.z) + 0.6);
    for (const w of spec.wheels) br = Math.max(br, Math.hypot(w.x, w.y, w.z) + w.r + 0.6);
    this.radius = br;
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
    this.F.set(0, -this.m * G, 0);
    this.T.set(0, 0, 0);
    const up = this.upVec(tmp.up);
    const fwdBody = this.forward(tmp.fwd);
    rocksNear(this.p.x, this.p.z, this.radius + 4, rocks);

    // ----- engine -----
    const hasFuel = this.fuel > 0;
    let throttle = hasFuel ? Math.max(0, input.throttle) : 0;
    const brake = input.brake;
    const vFwd = this.v.dot(fwdBody);
    if (hasFuel) this.fuel = Math.max(0, this.fuel - spec.fuelUse * (0.08 + 0.92 * Math.max(throttle, brake && vFwd < 0.5 ? 0.6 : 0)) * dt);
    const engineForce = this.P > 0 ? Math.min(this.P / Math.max(Math.abs(vFwd), 2.5), this.P / 1.2) : 0;

    // ----- wheels -----
    let contacts = 0;
    for (const w of this.wheels) w.contact = false;
    const surfaceRoad = onRoad(this.p.x, this.p.z);
    const steerMax = 0.6 / (1 + Math.abs(vFwd) / 14);
    for (const w of this.wheels) {
      w.steerAngle += ((w.steer ? input.steer * steerMax : 0) - w.steerAngle) * Math.min(1, dt * 10);
      const mount = tmp.a.set(w.x, w.y, w.z).applyQuaternion(this.q).add(this.p);
      const maxLen = w.hang + w.travel;
      if (up.y < 0.25) { w.curHang = maxLen; continue; }
      const gh = groundAt(mount.x, mount.z, rocks);
      const dist = (mount.y - gh) / up.y; // distance along -up to ground
      const reach = maxLen + w.r;
      if (dist > reach) { w.curHang = maxLen; continue; }
      if (dist < -0.6) { w.curHang = 0; continue; } // mount is underground: let the hull handle it
      const comp = Math.min(reach - dist, maxLen + 0.4);
      w.curHang = Math.max(0, dist - w.r);
      w.contact = true;
      contacts++;
      const vp = this.velAt(mount, tmp.vp);
      const compRate = -vp.y / up.y;
      let Fs = this.k * comp + this.c * compRate;
      if (comp > maxLen) Fs += this.k * 6 * (comp - maxLen); // bump stop
      Fs = Math.max(0, Fs);
      w.load = Fs;
      tmp.f.copy(up).multiplyScalar(Fs);
      this.addForceAt(tmp.f, mount);
    }
    this.grounded = contacts > 0;

    for (const w of this.wheels) {
      if (!w.contact) { w.spin += (w.spinRate || 0) * dt; w.spinRate = (w.spinRate || 0) * 0.99; continue; }
      const mount = tmp.a.set(w.x, w.y, w.z).applyQuaternion(this.q).add(this.p);
      const cp = tmp.b.copy(up).multiplyScalar(-(w.curHang + w.r)).add(mount);
      const n = normalAt(cp.x, cp.z, tmp.n, rocks);
      // wheel heading: body forward rotated by steer around up
      qTmp.setFromAxisAngle(up, w.steerAngle);
      const f = tmp.c.copy(fwdBody).applyQuaternion(qTmp);
      f.addScaledVector(n, -f.dot(n)).normalize();
      const s = tmp.d.crossVectors(n, f).normalize();
      const vp = this.velAt(cp, tmp.vp);
      const vf = vp.dot(f), vs = vp.dot(s);
      const road = surfaceRoad && onRoad(cp.x, cp.z);
      const mu = w.grip * (road ? 1 : w.offroad) * 1.1;
      const N = w.load;
      const mEff = this.m / Math.max(1, contacts);
      let Fx = 0;
      if (throttle > 0) Fx += (engineForce * throttle) / contacts;
      if (brake) {
        if (vf > 0.6) Fx -= Math.min(mEff * 14, N * mu);
        else if (hasFuel) Fx -= (engineForce * 0.5) / contacts;
      }
      if (!throttle && !brake) Fx -= vf * mEff * 0.15;
      Fx -= 0.02 * N * Math.max(-1, Math.min(1, vf * 2));
      let Fy = -vs * mEff * 22;
      const lim = mu * N;
      const mag = Math.hypot(Fx, Fy);
      if (mag > lim && mag > 0) { Fx *= lim / mag; Fy *= lim / mag; }
      tmp.e.copy(f).multiplyScalar(Fx).addScaledVector(s, Fy);
      // apply a little above the contact patch to reduce roll-overs
      const h = tmp.r.subVectors(this.p, cp).dot(up);
      cp.addScaledVector(up, h * 0.55);
      this.addForceAt(tmp.e, cp);
      w.spinRate = vf / w.r;
      w.spin += w.spinRate * dt;
    }

    // ----- hull vs terrain and rocks -----
    this.impact = 0;
    const cells = spec.cells;
    const nearGround = this.p.y - heightAt(this.p.x, this.p.z) < this.radius + 1.5;
    let hits = 0;
    const hitList = this._hits || (this._hits = []);
    hitList.length = 0;
    if (nearGround || rocks.length) {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const wp = tmp.a.set(c.x, c.y, c.z).applyQuaternion(this.q).add(this.p);
        const h = heightAt(wp.x, wp.z);
        const depth = h + c.rad - wp.y;
        if (depth > 0) hitList.push(wp.x, wp.y, wp.z, depth, -1);
        for (let r = 0; r < rocks.length; r++) {
          const rk = rocks[r];
          const dx = wp.x - rk.x, dy = (wp.y - rk.y) / rk.sy, dz = wp.z - rk.z;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          const pen = rk.R * rk.sx * 0.95 + c.rad - d;
          if (pen > 0 && d > 1e-4) hitList.push(wp.x, wp.y, wp.z, Math.min(pen, 0.8), r);
        }
      }
      hits = hitList.length / 5;
    }
    if (hits) {
      const kEach = (this.m * 700) / hits;
      const cEach = (this.m * 28) / hits;
      for (let i = 0; i < hitList.length; i += 5) {
        const wp = tmp.a.set(hitList[i], hitList[i + 1], hitList[i + 2]);
        const depth = hitList[i + 3], ri = hitList[i + 4];
        let n;
        if (ri < 0) n = normalAt(wp.x, wp.z, tmp.n);
        else {
          const rk = rocks[ri];
          n = tmp.n.set(wp.x - rk.x, (wp.y - rk.y) / rk.sy, wp.z - rk.z).normalize();
        }
        const vp = this.velAt(wp, tmp.vp);
        const vn = vp.dot(n);
        if (-vn > this.impact) this.impact = -vn;
        const Fn = Math.max(0, kEach * depth - cEach * vn);
        tmp.f.copy(n).multiplyScalar(Fn);
        // friction
        tmp.e.copy(vp).addScaledVector(n, -vn);
        const vt = tmp.e.length();
        if (vt > 1e-3) {
          const ff = Math.min(vt * (this.m / hits) * 15, 0.55 * Fn);
          tmp.f.addScaledVector(tmp.e, -ff / vt);
        }
        this.addForceAt(tmp.f, wp);
        if (ri >= 0 && -vn > 2.5 && this.hitCooldown <= 0) this.damage((-vn - 2.5) * 14 * Math.pow(this.m / 400, 0.35), 'rock');
      }
      if (this.impact > 9 && this.hitCooldown <= 0) this.damage((this.impact - 9) * 10 * Math.pow(this.m / 400, 0.35), 'ground');
    }
    if (this.hitCooldown > 0) this.hitCooldown -= dt;

    // ----- aero, boost, wings -----
    const sp = this.v.length();
    if (sp > 0.01) this.F.addScaledVector(this.v, -this.dragK * sp);
    this.boosting = false;
    if (input.boost && this.boostLeft > 0 && spec.thrust > 0) {
      this.boosting = true;
      this.F.addScaledVector(fwdBody, spec.thrust);
      this.boostLeft = Math.max(0, this.boostLeft - spec.thrust * dt);
    }
    if (spec.wingArea > 0) {
      const vf = Math.max(0, this.v.dot(fwdBody));
      const lift = Math.min(0.5 * 1.2 * vf * vf * spec.wingArea * 0.55, this.m * G * 0.85);
      this.F.addScaledVector(up, lift);
    }
    // air control: gentle pitch/roll steering while airborne
    if (!this.grounded) {
      this.airTime += dt;
      const right = tmp.r.set(1, 0, 0).applyQuaternion(this.q);
      const ctl = this.m * 2.2;
      this.T.addScaledVector(right, (input.throttle - (input.brake ? 1 : 0)) * ctl * 0.6);
      this.T.addScaledVector(fwdBody, -input.steer * ctl * 0.6);
    } else this.airTime = 0;

    // ----- integrate -----
    this.v.addScaledVector(this.F, dt / this.m);
    this.p.addScaledVector(this.v, dt);
    // angular: world inverse inertia = R I^-1 R^T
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
    // safety: never sink through the terrain completely
    const floor = heightAt(this.p.x, this.p.z) - 0.2;
    if (this.p.y < floor) { this.p.y = floor; if (this.v.y < 0) this.v.y *= -0.2; }
  }

  damage(amount, kind) {
    if (amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.hitCooldown = 0.35;
    this.lastHit = { amount, kind };
  }

  // Put the car back on its wheels where it stands.
  rightUp() {
    const fwd = this.forward(tmp.a);
    const yaw = Math.atan2(fwd.x, fwd.z);
    this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.p.y = heightAt(this.p.x, this.p.z) + this.radius * 0.6 + 1;
    this.v.set(0, 0, 0);
    this.w.set(0, 0, 0);
  }
}
