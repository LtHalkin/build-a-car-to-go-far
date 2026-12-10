import * as THREE from 'three';
import { mat } from './models.js';

// ---------- deterministic noise ----------
function hash2(i, j) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const fade = (t) => t * t * (3 - 2 * t);
function noise2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = fade(xf), v = fade(zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
function fbm(x, z, oct = 4) {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += noise2(x * f + i * 17.3, z * f - i * 9.1) * a; n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- terrain shape ----------
export const ROAD_HALF = 5;
export const START_Z = 6;
const RAMP_FIRST = 380, RAMP_GAP = 560, RAMP_LEN = 32;

export const difficulty = (z) => Math.min(1, Math.max(0, z) / 7000);
export function roadX(z) {
  const k = smooth(60, 260, z);
  return k * (30 * Math.sin((z - 60) / 260) + 11 * Math.sin((z - 60) / 93 + 1.3));
}
function roadH(z) {
  const k = smooth(30, 160, z);
  const d = difficulty(z);
  return k * (noise2(3.7, z / 150) * (2.5 + 14 * d) + noise2(9.1, z / 55) * (0.6 + 2.5 * d));
}
export function rampInfo(z) {
  if (z < RAMP_FIRST - RAMP_LEN) return null;
  const k = Math.round((z - RAMP_FIRST) / RAMP_GAP);
  const z0 = RAMP_FIRST + k * RAMP_GAP; // lip of the ramp
  if (z > z0 || z < z0 - RAMP_LEN) return null;
  const s = (z - (z0 - RAMP_LEN)) / RAMP_LEN;
  const H = 2.6 + Math.min(k, 12) * 0.45;
  return { s, add: H * s * s, k };
}

// Terrain height without rocks.
export function heightAt(x, z) {
  const rx = roadX(z);
  const dx = Math.abs(x - rx);
  const d = difficulty(z);
  const rh = roadH(z);
  const t = smooth(ROAD_HALF + 1, ROAD_HALF + 24, dx);
  const hills = fbm(x / 75, z / 75) * (4 + 26 * d) + fbm(x / 22, z / 22, 2) * (0.8 + 2.5 * d);
  let h = rh + t * (hills + 1.5 * smooth(ROAD_HALF, ROAD_HALF + 40, dx));
  h += t * noise2(x / 3.5, z / 3.5) * (0.12 + 0.35 * d);
  if (dx > 115) h += (dx - 115) * (dx - 115) * 0.09;
  if (z < -18) h += (-18 - z) * (-18 - z) * 0.12;
  const r = rampInfo(z);
  if (r) h += r.add * (1 - smooth(ROAD_HALF - 0.5, ROAD_HALF + 1.5, dx));
  return h;
}
export function onRoad(x, z) {
  return Math.abs(x - roadX(z)) < ROAD_HALF + 0.5;
}

// ---------- rocks (collision data, deterministic per chunk) ----------
export const CHUNK = 80;
const rockCache = new Map();
export function chunkRocks(ci) {
  if (rockCache.has(ci)) return rockCache.get(ci);
  const rocks = [];
  if (ci >= 0) {
    const rnd = mulberry(ci * 7919 + 13);
    const z0 = ci * CHUNK;
    const d = difficulty(z0);
    const n = Math.round(10 + 26 * d);
    for (let i = 0; i < n; i++) {
      const z = z0 + rnd() * CHUNK;
      if (z < 40) continue;
      const side = rnd() < 0.5 ? -1 : 1;
      const off = ROAD_HALF + 3 + Math.pow(rnd(), 1.5) * 100;
      const x = roadX(z) + side * off;
      const R = 0.6 + rnd() * rnd() * 3.5;
      rocks.push({ x, z, R, y: heightAt(x, z) + R * 0.25, sx: 1 + rnd() * 0.4, sy: 0.7 + rnd() * 0.5, rot: rnd() * 6 });
    }
    // occasional small rocks and boulders on the road itself
    const nr = Math.floor(rnd() * (1.5 + 4 * d));
    for (let i = 0; i < nr; i++) {
      const z = z0 + rnd() * CHUNK;
      if (z < 120 || rampInfo(z) || rampInfo(z + 25)) continue;
      const x = roadX(z) + (rnd() * 2 - 1) * (ROAD_HALF - 1);
      const R = 0.35 + rnd() * (0.5 + 1.2 * d);
      rocks.push({ x, z, R, y: heightAt(x, z) + R * 0.1, sx: 1.2, sy: 0.6, rot: rnd() * 6 });
    }
  }
  rockCache.set(ci, rocks);
  if (rockCache.size > 60) rockCache.delete(rockCache.keys().next().value);
  return rocks;
}
export function rocksNear(x, z, rad, out) {
  out.length = 0;
  const c0 = Math.floor((z - rad - 4) / CHUNK), c1 = Math.floor((z + rad + 4) / CHUNK);
  for (let c = c0; c <= c1; c++) {
    for (const r of chunkRocks(c)) {
      const dx = r.x - x, dz = r.z - z, lim = rad + r.R * 1.4;
      if (dx * dx + dz * dz < lim * lim) out.push(r);
    }
  }
  return out;
}
// Ground height including rock tops (used by wheels so small rocks are bumps).
export function groundAt(x, z, rocks) {
  let h = heightAt(x, z);
  for (const r of rocks) {
    const dx = (x - r.x) / r.sx, dz = (z - r.z) / r.sx;
    const d2 = dx * dx + dz * dz;
    if (d2 < r.R * r.R) {
      const top = r.y + Math.sqrt(r.R * r.R - d2) * r.sy;
      if (top > h) h = top;
    }
  }
  return h;
}
export function normalAt(x, z, out, rocks) {
  const e = 0.35;
  const f = rocks ? (a, b) => groundAt(a, b, rocks) : heightAt;
  const hx = f(x + e, z) - f(x - e, z);
  const hz = f(x, z + e) - f(x, z - e);
  return out.set(-hx, 2 * e, -hz).normalize();
}

// ---------- rendering ----------
const COL = {
  road: new THREE.Color(0x6a5446), roadEdge: new THREE.Color(0xf1e2c2), sand: new THREE.Color(0xe7bd7f),
  sand2: new THREE.Color(0xd99f62), rock: new THREE.Color(0xb05e3a), wall: new THREE.Color(0x9c4a2c),
  rampA: new THREE.Color(0xff7a1a), rampB: new THREE.Color(0x2a2d33),
};
const X_MIN = -175, X_MAX = 175, RES = 2.5;
// terrain columns relative to the road centre: fine near the road, coarse far away
const COLS = (() => {
  const s = new Set();
  for (let x = X_MIN; x <= X_MAX + 1e-6; x += RES) if (Math.abs(x) >= 12) s.add(+x.toFixed(2));
  for (let x = -12; x <= 12; x += 1) s.add(x);
  for (const e of [ROAD_HALF + 0.45, ROAD_HALF + 0.9]) { s.add(e); s.add(-e); }
  return [...s].sort((a, b) => a - b);
})();

function buildChunkMesh(ci) {
  const z0 = ci * CHUNK;
  const nx = COLS.length;
  const nz = Math.round(CHUNK / 1.0) + 1; // 1m along z so ramp lips stay sharp
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const c = new THREE.Color();
  let i = 0;
  for (let iz = 0; iz < nz; iz++) {
    const z = z0 + iz;
    const rx = roadX(z);
    const ramp = rampInfo(z);
    for (let ix = 0; ix < nx; ix++) {
      // bend the grid so columns follow the road (keeps road edges crisp)
      const x = COLS[ix] + rx;
      const h = heightAt(x, z);
      pos[i] = x; pos[i + 1] = h; pos[i + 2] = z;
      const dx = Math.abs(x - rx);
      if (dx < ROAD_HALF + 0.05) {
        if (ramp) c.copy(Math.floor(x - rx + 10) % 2 === 0 ? COL.rampA : COL.rampB);
        else c.copy(COL.road).multiplyScalar(0.92 + 0.08 * noise2(x * 0.7, z * 0.7));
      } else if (dx < ROAD_HALF + 0.5) c.copy(COL.roadEdge);
      else {
        const hx = heightAt(x + 1, z) - h, hz = heightAt(x, z + 1) - h;
        const slope = Math.sqrt(hx * hx + hz * hz);
        c.copy(COL.sand).lerp(COL.sand2, 0.5 + 0.5 * noise2(x / 18, z / 18));
        c.lerp(COL.rock, smooth(0.35, 0.9, slope));
        if (dx > 118) c.lerp(COL.wall, smooth(118, 135, dx));
        c.multiplyScalar(0.94 + 0.06 * noise2(x * 0.5, z * 0.5));
      }
      col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
      i += 3;
    }
  }
  const idx = [];
  for (let iz = 0; iz < nz - 1; iz++) for (let ix = 0; ix < nx - 1; ix++) {
    const a = iz * nx + ix, b = a + 1, cc = a + nx, d = cc + 1;
    idx.push(a, cc, b, b, cc, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, terrainMat);
  m.receiveShadow = true;
  return m;
}
let terrainMat;

function signTexture(text, sub) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = '#f4efe6'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#ff7a1a'; g.fillRect(0, 0, 256, 18); g.fillRect(0, 110, 256, 18);
  g.fillStyle = '#1b1f2a'; g.font = 'bold 64px Bungee, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 62);
  if (sub) { g.font = 'bold 16px sans-serif'; g.fillText(sub, 128, 100); }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.chunks = new Map();
    terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
    this.rockGeo = new THREE.IcosahedronGeometry(1, 1);
    this.rockMat = new THREE.MeshStandardMaterial({ color: 0x9c6a52, roughness: 0.9, flatShading: true });
    this.cactusMat = mat(0x5f9a4a, { rough: 0.8, flat: true });
    this.postMat = mat(0x4a3a2e, { rough: 0.9 });
    this.cactusGeo = new THREE.CylinderGeometry(0.35, 0.4, 1, 7);
    this.buildBackdrop();
  }

  buildBackdrop() {
    // distant mesas ring that follows the camera on z
    this.backdrop = new THREE.Group();
    const m = mat(0xc0683f, { rough: 1, flat: true });
    const m2 = mat(0xa85434, { rough: 1, flat: true });
    const rnd = mulberry(99);
    for (let i = 0; i < 26; i++) {
      const side = i % 2 ? 1 : -1;
      const w = 40 + rnd() * 90, h = 30 + rnd() * 70;
      const g = new THREE.CylinderGeometry(w * 0.45, w * 0.55, h, 7);
      const mesa = new THREE.Mesh(g, rnd() < 0.5 ? m : m2);
      mesa.position.set(side * (230 + rnd() * 160), h / 2 - 8, (i / 26) * 1600 - 500);
      mesa.rotation.y = rnd() * 3;
      this.backdrop.add(mesa);
    }
    this.scene.add(this.backdrop);
  }

  update(focusZ) {
    const c0 = Math.floor(focusZ / CHUNK) - 1, c1 = Math.floor(focusZ / CHUNK) + 9;
    for (let ci = c0; ci <= c1; ci++) if (!this.chunks.has(ci)) this.chunks.set(ci, this.makeChunk(ci));
    for (const [ci, obj] of this.chunks) {
      if (ci < c0 - 1 || ci > c1 + 1) {
        this.scene.remove(obj);
        obj.traverse((o) => { if (o.geometry && o.geometry !== this.rockGeo && o.geometry !== this.cactusGeo) o.geometry.dispose(); if (o.material && o.material.map && o.userData.ownMap) o.material.map.dispose(); });
        this.chunks.delete(ci);
      }
    }
    // backdrop wraps along z
    for (const m of this.backdrop.children) {
      if (m.position.z < focusZ - 600) m.position.z += 1600;
      if (m.position.z > focusZ + 1000) m.position.z -= 1600;
    }
  }

  makeChunk(ci) {
    const g = new THREE.Group();
    g.add(buildChunkMesh(ci));
    const rocks = chunkRocks(ci);
    if (rocks.length) {
      const inst = new THREE.InstancedMesh(this.rockGeo, this.rockMat, rocks.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
      rocks.forEach((r, i) => {
        q.setFromEuler(new THREE.Euler(0, r.rot, 0));
        s.set(r.R * r.sx, r.R * r.sy, r.R * r.sx);
        p.set(r.x, r.y, r.z);
        m4.compose(p, q, s);
        inst.setMatrixAt(i, m4);
      });
      inst.castShadow = true; inst.receiveShadow = true;
      g.add(inst);
    }
    // cacti (decoration only)
    const rnd = mulberry(ci * 31 + 5);
    const nc = ci < 0 ? 0 : 14;
    for (let i = 0; i < nc; i++) {
      const z = ci * CHUNK + rnd() * CHUNK;
      const side = rnd() < 0.5 ? -1 : 1;
      const x = roadX(z) + side * (ROAD_HALF + 8 + rnd() * 95);
      const y = heightAt(x, z);
      const h = 2 + rnd() * 3;
      const cac = new THREE.Group();
      const trunk = new THREE.Mesh(this.cactusGeo, this.cactusMat); trunk.scale.set(1, h, 1); trunk.position.y = h / 2; cac.add(trunk);
      if (rnd() < 0.7) {
        const arm = new THREE.Mesh(this.cactusGeo, this.cactusMat); arm.scale.set(0.7, h * 0.4, 0.7);
        arm.position.set(0.6, h * 0.55, 0); cac.add(arm);
        const elbow = new THREE.Mesh(this.cactusGeo, this.cactusMat); elbow.scale.set(0.7, 0.6, 0.7); elbow.rotation.z = Math.PI / 2; elbow.position.set(0.35, h * 0.38, 0); cac.add(elbow);
      }
      cac.position.set(x, y - 0.2, z);
      cac.rotation.y = rnd() * 6;
      cac.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      g.add(cac);
    }
    // distance markers every 100 m
    for (let z = Math.ceil((ci * CHUNK) / 100) * 100; z < (ci + 1) * CHUNK; z += 100) {
      if (z <= 0) continue;
      const big = z % 1000 === 0;
      const dist = z - START_Z;
      const label = big ? `${z / 1000} KM` : `${z}`;
      const tex = signTexture(label, big ? 'KEEP GOING' : 'METRES');
      const x = roadX(z) + ROAD_HALF + 2.5;
      const y = heightAt(x, z);
      const sign = new THREE.Group();
      const board = new THREE.Mesh(new THREE.PlaneGeometry(big ? 6 : 3, big ? 3 : 1.5), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 }));
      board.userData.ownMap = true;
      board.position.y = big ? 4.5 : 2.6;
      board.rotation.y = Math.PI;
      sign.add(board);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, board.position.y, 0.2), this.postMat);
      post.position.y = board.position.y / 2; sign.add(post);
      sign.position.set(x, y, z);
      sign.rotation.y = -0.4;
      void dist;
      g.add(sign);
      if (big) {
        // banner arch across the road
        const rx = roadX(z), hy = heightAt(rx, z);
        const archMat = mat(0xff7a1a, { rough: 0.6 });
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8, 0.5), archMat);
          p.position.set(rx + s * (ROAD_HALF + 1), hy + 4, z); g.add(p);
        }
        const ban = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF * 2 + 2.5, 1.4, 0.3), mat(0x1b1f2a));
        ban.position.set(rx, hy + 8, z); g.add(ban);
        const face = new THREE.Mesh(new THREE.PlaneGeometry(6, 2), new THREE.MeshBasicMaterial({ map: tex }));
        face.userData.ownMap = true;
        face.position.set(rx, hy + 8, z - 0.2); face.rotation.y = Math.PI; g.add(face);
      }
    }
    this.scene.add(g);
    return g;
  }

  dispose() {
    for (const [, obj] of this.chunks) this.scene.remove(obj);
    this.chunks.clear();
  }
}
