// World data: biomes, terrain height, an infinite procedural road network, towns,
// landmarks, props and colliders. Pure data (no three.js) so physics can query it.
import { hash3, noise2, fbm, smooth, mulberry } from './noise.js';

export const CELL = 420;        // road-graph cell size (one junction per cell)
export const WATER = -1.5;      // lake surface height
export const CHUNK = 128;       // prop / terrain chunk size
const JIT = 55;                 // sideways drift of the road at each node
const STEP = 4;                 // road sample spacing
const SH = 9;                   // road shoulder blend width
const BUCKET = 32;
export const ROAD_TYPES = {
  highway: { hw: 6.5, name: 'Highway' },
  road: { hw: 4.8, name: 'Road' },
  dirt: { hw: 3.7, name: 'Dirt track' },
};
const mod = (a, n) => ((a % n) + n) % n;

// ------------------------------------------------------------------ zones
// The course is one long road heading north (+z). It passes through a sequence of
// zones, each with its own landscape; the area around the start is desert.
const ZONE_TYPES = ['desert', 'mesa', 'grass', 'forest', 'lakes', 'snow'];
const ZONE_NAMES = {
  desert: ['Dust Flats', 'Scorched Plains', 'Sunbaked Basin', 'Bone Dry Barrens'],
  mesa: ['Red Mesas', 'Canyon Run', 'Rust Buttes', 'Sandstone Pass'],
  grass: ['Green Meadows', 'Golden Fields', 'Rolling Hills', 'Clover Valley'],
  forest: ['Pine Forest', 'Deepwood', 'Timber Trail', 'Shadow Pines'],
  lakes: ['Lake Country', 'Misty Lakes', 'Bluewater Bend', 'Reed Marsh'],
  snow: ['Frost Peaks', 'Glacier Pass', 'Whiteout Ridge', 'Icecap Summit'],
};
const FIRST_LENGTHS = [650, 800, 1000, 1100, 1200, 1300];
const ZONE_ROAD = { desert: 'highway', mesa: 'road', grass: 'highway', forest: 'road', lakes: 'road', snow: 'dirt' };
export const ZONES = [];
function growZones(z) {
  while (!ZONES.length || ZONES[ZONES.length - 1].end < z) {
    const k = ZONES.length;
    const type = ZONE_TYPES[k % ZONE_TYPES.length];
    const cycle = Math.floor(k / ZONE_TYPES.length);
    const len = k < FIRST_LENGTHS.length ? FIRST_LENGTHS[k] : 1500 + Math.min(cycle, 6) * 100;
    const start = k ? ZONES[k - 1].end : -1e9;
    const end = (k ? start : 0) + len;
    ZONES.push({ index: k, type, name: ZONE_NAMES[type][cycle % ZONE_NAMES[type].length], start: k ? start : 0, end, road: ZONE_ROAD[type] });
  }
}
export function zoneAt(z) {
  growZones(z);
  if (z < ZONES[0].end) return ZONES[0];
  let lo = 0, hi = ZONES.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ZONES[m].start <= z) lo = m; else hi = m - 1; }
  return ZONES[lo];
}
const BLEND = 140;
const TW = {
  desert: { desert: 1, grass: 0, forest: 0, snow: 0, mesa: 0.12, lake: 0 },
  mesa: { desert: 1, grass: 0, forest: 0, snow: 0, mesa: 1, lake: 0 },
  grass: { desert: 0, grass: 1, forest: 0, snow: 0, mesa: 0, lake: 0 },
  forest: { desert: 0, grass: 0, forest: 1, snow: 0, mesa: 0, lake: 0 },
  lakes: { desert: 0, grass: 0.55, forest: 0.45, snow: 0, mesa: 0, lake: 1 },
  snow: { desert: 0, grass: 0, forest: 0, snow: 1, mesa: 0, lake: 0 },
};
// ------------------------------------------------------------------ biomes
export function biomeAt(x, z, out = {}) {
  // wobble the boundaries a little so they are not ruler-straight
  const zz = z + (fbm(x / 300 + 5.3, z / 300, 2)) * 90;
  const Z = zoneAt(zz);
  let A = TW[Z.type], B = null, t = 0;
  if (Z.index > 0 && zz < Z.start + BLEND) { B = A; A = TW[ZONES[Z.index - 1].type]; t = smooth(Z.start - BLEND, Z.start + BLEND, zz); }
  else if (zz > Z.end - BLEND) { growZones(Z.end + 1); B = TW[ZONES[Z.index + 1].type]; t = smooth(Z.end - BLEND, Z.end + BLEND, zz); }
  for (const k of ['desert', 'grass', 'forest', 'snow', 'mesa', 'lake']) out[k] = B ? A[k] + (B[k] - A[k]) * t : A[k];
  out.b = out.desert - out.snow;
  out.zone = Z;
  return out;
}
const BW = {};
function bigShape(x, z) { return 0.5 + 0.5 * fbm(x / 480, z / 480, 3); }
function lakeDepth(x, z, w) {
  const L = fbm(x / 720 + 40, z / 720 - 20, 2);
  const lw = w.lake, f = (w.grass + w.forest) * 0.35 * (1 - lw) + lw;
  if (f <= 0) return 0;
  const thr = 0.2 - 0.15 * lw;
  return smooth(thr, thr + 0.18, L) * 11 * f * smooth(250, 600, Math.hypot(x, z));
}
// Natural ground height (no roads)
export function baseHeight(x, z) {
  const w = biomeAt(x, z, BW);
  const amp = w.desert * 9 + w.grass * 7 + w.forest * 13 + w.snow * 30;
  let h = 1.5 + bigShape(x, z) * amp;
  h += fbm(x / 110, z / 110, 2) * Math.min(amp, 12) * 0.22;
  h += noise2(x / 7, z / 7) * 0.18;
  if (w.desert > 0) {
    h += w.desert * (fbm(x / 45, z / 28, 2) * 1.3);
  }
  if (w.mesa > 0) h += w.mesa * 18 * smooth(0.3 - 0.1 * w.mesa, 0.36 - 0.1 * w.mesa, fbm(x / 170 + 11, z / 170 - 4, 3));
  h -= lakeDepth(x, z, w);
  return h;
}
function roadBase(x, z) {
  const w = biomeAt(x, z, BW);
  const amp = w.desert * 9 + w.grass * 7 + w.forest * 13 + w.snow * 30;
  let h = 1.5 + bigShape(x, z) * amp + fbm(x / 110, z / 110, 2) * Math.min(amp, 12) * 0.12;
  h -= lakeDepth(x, z, w);
  return Math.max(WATER + 1.6, h);
}

// ------------------------------------------------------------------ road graph
// The road runs north from the start: nodes (0, j) for j >= 0, joined by edges n:0:j.
export function nodePos(i, j) {
  if (i === 0 && j === 0) return { x: 0, z: 0 };
  if (i === 0 && j === 1) return { x: 0, z: CELL };
  return { x: i * CELL + (hash3(i, j, 1) - 0.5) * 2 * JIT, z: j * CELL + (hash3(i, j, 2) - 0.5) * 2 * 30 };
}
const hasN = (i, j) => i === 0 && j >= 0;
const hasE = () => false;
export function nodeEdgeKeys(i, j) {
  const k = [];
  if (hasN(i, j)) k.push(`n:${i}:${j}`);
  if (hasN(i, j - 1)) k.push(`n:${i}:${j - 1}`);
  if (hasE(i, j)) k.push(`e:${i}:${j}`);
  if (hasE(i - 1, j)) k.push(`e:${i - 1}:${j}`);
  return k;
}

const edges = new Map();
const buckets = new Map();
const bkey = (bx, bz) => (bx + 50000) * 100000 + (bz + 50000);
export const loadedEdges = edges;

function bezier(A, P1, P2, B, t) {
  const u = 1 - t;
  return [u * u * u * A[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * B[0],
    u * u * u * A[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * B[1]];
}

export function getEdge(key) {
  let e = edges.get(key);
  if (e) return e;
  const [dir, si, sj] = key.split(':');
  const i = +si, j = +sj;
  const i2 = dir === 'e' ? i + 1 : i, j2 = dir === 'n' ? j + 1 : j;
  const hk = dir === 'n' ? 7 : 8;
  const type = zoneAt((j + 0.5) * CELL).road;
  const hw = ROAD_TYPES[type].hw;
  const a = nodePos(i, j), b = nodePos(i2, j2);
  const A = [a.x, a.z], B = [b.x, b.z];
  const dx = B[0] - A[0], dz = B[1] - A[1];
  const L0 = Math.hypot(dx, dz);
  const px = -dz / L0, pz = dx / L0;
  const k = type === 'highway' ? 0.08 : type === 'road' ? 0.11 : 0.13;
  let o1 = (hash3(i, j, hk + 10) - 0.5) * 2 * k * L0, o2 = (hash3(i, j, hk + 20) - 0.5) * 2 * k * L0;
  if (key === 'n:0:0') { o1 = 0; o2 = 0.06 * L0; }
  const P1 = [A[0] + dx / 3 + px * o1, A[1] + dz / 3 + pz * o1];
  const P2 = [A[0] + (2 * dx) / 3 + px * o2, A[1] + (2 * dz) / 3 + pz * o2];
  const wig = type === 'dirt' ? (hash3(i, j, hk + 30) - 0.5) * 10 : 0;
  // dense polyline, then resample by arc length
  const N = Math.ceil(L0 / 1.5);
  const dense = [];
  for (let n = 0; n <= N; n++) {
    const t = n / N;
    const p = bezier(A, P1, P2, B, t);
    if (wig) { const w = Math.sin(t * Math.PI * 3) * wig * Math.sin(t * Math.PI); p[0] += px * w; p[1] += pz * w; }
    dense.push(p);
  }
  const cum = [0];
  for (let n = 1; n < dense.length; n++) cum.push(cum[n - 1] + Math.hypot(dense[n][0] - dense[n - 1][0], dense[n][1] - dense[n - 1][1]));
  const L = cum[cum.length - 1];
  const cnt = Math.max(2, Math.round(L / STEP) + 1);
  const xs = new Float32Array(cnt), zs = new Float32Array(cnt), ys = new Float32Array(cnt), ss = new Float32Array(cnt);
  let m = 0;
  for (let n = 0; n < cnt; n++) {
    const s = (n / (cnt - 1)) * L;
    while (m < cum.length - 2 && cum[m + 1] < s) m++;
    const f = (s - cum[m]) / Math.max(1e-6, cum[m + 1] - cum[m]);
    xs[n] = dense[m][0] + (dense[m + 1][0] - dense[m][0]) * f;
    zs[n] = dense[m][1] + (dense[m + 1][1] - dense[m][1]) * f;
    ss[n] = s;
    ys[n] = roadBase(xs[n], zs[n]);
  }
  // smooth the grade, then pin the ends to the junction heights
  for (let pass = 0; pass < 3; pass++) {
    const c = ys.slice();
    for (let n = 1; n < cnt - 1; n++) {
      let sum = 0, w = 0;
      for (let d = -4; d <= 4; d++) { const q = n + d; if (q >= 0 && q < cnt) { sum += c[q]; w++; } }
      ys[n] = sum / w;
    }
  }
  const ya = nodeY(i, j), yb = nodeY(i2, j2);
  const da = ya - ys[0], db = yb - ys[cnt - 1];
  for (let n = 0; n < cnt; n++) {
    const s = ss[n];
    ys[n] += da * (1 - smooth(0, 45, s)) + db * (1 - smooth(0, 45, L - s));
    ys[n] = Math.max(WATER + 1.6, ys[n]);
  }
  e = { key, i, j, i2, j2, type, hw, n: cnt, L, xs, zs, ys, ss, ramps: [], pickups: [], bridges: [] };
  // ramps on quieter roads, away from junctions and water
  const rr = mulberry(Math.floor(hash3(i, j, hk + 40) * 1e9));
  const nRamps = type === 'highway' ? (rr() < 0.25 ? 1 : 0) : type === 'road' ? (rr() < 0.55 ? 1 : 0) + (rr() < 0.2 ? 1 : 0) : (rr() < 0.7 ? 1 : 0) + (rr() < 0.35 ? 1 : 0);
  for (let r = 0; r < nRamps; r++) {
    const s0 = L * (0.25 + 0.5 * rr());
    const len = 22 + rr() * 10;
    const H = 1.8 + rr() * (type === 'dirt' ? 3.2 : 2.4);
    if (s0 + len > L - 70 || s0 < 70) continue;
    if (e.ramps.some((q) => Math.abs(q.s0 - s0) < 90)) continue;
    const k0 = Math.floor(s0 / (L / (cnt - 1)));
    if (baseHeight(xs[k0], zs[k0]) < WATER + 1) continue;
    e.ramps.push({ s0, len, H });
  }
  if (key === 'n:0:0') e.ramps = [{ s0: 240, len: 26, H: 2.2 }];
  // pickups: lines of bolts
  let id = 0;
  for (let s = 55; s < L - 55; s += 95) {
    const roll = rr();
    const lane = (rr() * 2 - 1) * hw * 0.45;
    if (e.ramps.some((q) => s > q.s0 - 20 && s < q.s0 + q.len + 40)) continue;
    if (roll < (type === 'highway' ? 0.35 : 0.5)) {
      for (let c = 0; c < 5; c++) e.pickups.push({ id: `${key}:${id++}`, kind: 'bolt', s: s + c * 3.2, lane });
    }
  }
  // a line of bolts flying off every ramp
  for (const q of e.ramps) for (let c = 0; c < 4; c++) e.pickups.push({ id: `${key}:${id++}`, kind: 'bolt', s: q.s0 + q.len + 8 + c * 5, lane: 0, air: q.H + 1.5 + Math.sin((c / 3) * Math.PI) * 1.5 });
  for (const p of e.pickups) {
    const k0 = Math.min(cnt - 2, Math.floor((p.s / L) * (cnt - 1)));
    const f = (p.s - ss[k0]) / (ss[k0 + 1] - ss[k0]);
    const tx = xs[k0 + 1] - xs[k0], tz = zs[k0 + 1] - zs[k0], tl = Math.hypot(tx, tz) || 1;
    p.x = xs[k0] + tx * f + (-tz / tl) * p.lane;
    p.z = zs[k0] + tz * f + (tx / tl) * p.lane;
    p.y = ys[k0] + (ys[k0 + 1] - ys[k0]) * f + 1.1 + (p.air || 0);
  }
  // bridge runs over water
  let run = -1;
  for (let n = 0; n < cnt; n++) {
    const wet = baseHeight(xs[n], zs[n]) < WATER + 0.3;
    if (wet && run < 0) run = Math.max(0, n - 1);
    if ((!wet || n === cnt - 1) && run >= 0) { e.bridges.push([run, Math.min(cnt - 1, n + 1)]); run = -1; }
  }
  edges.set(key, e);
  // spatial hash
  for (let n = 0; n < cnt - 1; n++) {
    const x0 = Math.min(xs[n], xs[n + 1]), x1 = Math.max(xs[n], xs[n + 1]);
    const z0 = Math.min(zs[n], zs[n + 1]), z1 = Math.max(zs[n], zs[n + 1]);
    for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx++) {
      for (let bz = Math.floor(z0 / BUCKET); bz <= Math.floor(z1 / BUCKET); bz++) {
        const kk = bkey(bx, bz);
        let list = buckets.get(kk);
        if (!list) buckets.set(kk, (list = []));
        list.push(e, n);
      }
    }
  }
  return e;
}
const nodeYCache = new Map();
export function nodeY(i, j) {
  const k = `${i},${j}`;
  let y = nodeYCache.get(k);
  if (y === undefined) { const p = nodePos(i, j); y = roadBase(p.x, p.z); nodeYCache.set(k, y); }
  return y;
}

const doneCells = new Set();
let lastCell = '';
export function ensureAround(x, z) {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  const k = `${ci},${cj}`;
  if (k === lastCell) return;
  lastCell = k;
  if (doneCells.has(k)) return;
  doneCells.add(k);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    if (hasN(i, j)) getEdge(`n:${i}:${j}`);
    if (hasE(i, j)) getEdge(`e:${i}:${j}`);
  }
}

// Nearest road to a point. Returns a shared object: copy what you need.
const RQ = { d: 1e9, edge: null, k: 0, f: 0, y: 0, s: 0, hw: 0, tx: 0, tz: 1, side: 0 };
export function roadNear(x, z, R = 22) {
  ensureAround(x, z);
  RQ.d = 1e9; RQ.edge = null;
  const bx0 = Math.floor((x - R) / BUCKET), bx1 = Math.floor((x + R) / BUCKET);
  const bz0 = Math.floor((z - R) / BUCKET), bz1 = Math.floor((z + R) / BUCKET);
  for (let bx = bx0; bx <= bx1; bx++) for (let bz = bz0; bz <= bz1; bz++) {
    const list = buckets.get(bkey(bx, bz));
    if (!list) continue;
    for (let q = 0; q < list.length; q += 2) {
      const e = list[q], n = list[q + 1];
      const ax = e.xs[n], az = e.zs[n];
      const sx = e.xs[n + 1] - ax, sz = e.zs[n + 1] - az;
      const l2 = sx * sx + sz * sz || 1;
      let t = ((x - ax) * sx + (z - az) * sz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + sx * t - x, pz = az + sz * t - z;
      const d2 = px * px + pz * pz;
      // prefer wide roads at junction overlaps by comparing distance relative to width
      const dd = Math.sqrt(d2) - e.hw;
      if (dd < RQ.d - RQ.hw || RQ.edge === null) {
        RQ.d = Math.sqrt(d2); RQ.edge = e; RQ.k = n; RQ.f = t; RQ.hw = e.hw;
        const il = 1 / Math.sqrt(l2);
        RQ.tx = sx * il; RQ.tz = sz * il;
        RQ.side = Math.sign(-px * -RQ.tz + -pz * RQ.tx);
      }
    }
  }
  if (RQ.edge) {
    const e = RQ.edge, n = RQ.k, t = RQ.f;
    RQ.y = e.ys[n] + (e.ys[n + 1] - e.ys[n]) * t;
    RQ.s = e.ss[n] + (e.ss[n + 1] - e.ss[n]) * t;
  }
  return RQ;
}
export function rampAt(e, s) {
  for (const r of e.ramps) if (s >= r.s0 && s <= r.s0 + r.len) { const u = (s - r.s0) / r.len; return r.H * u * u; }
  return 0;
}

// Height of what you'd drive on: road surface (with ramps and bridge decks) or terrain.
export function heightRaw(x, z, visual = false) {
  const base = baseHeight(x, z);
  const r = roadNear(x, z);
  if (!r.edge || r.d > r.hw + SH) return base;
  const hw = r.hw, ry = r.y;
  const wet = base < WATER + 0.3;
  if (r.d < hw) {
    if (visual) return wet ? base : ry - 0.06;
    return ry + rampAt(r.edge, r.s) * (1 - smooth(hw - 1.2, hw - 0.2, r.d));
  }
  if (wet) return base;
  const t = smooth(hw, hw + SH, r.d);
  return ry + (base - ry) * t - (visual ? 0.06 * (1 - t) : 0);
}

// ---- cached heightfield (1 m bilinear) for fast physics queries
const TILE = 32;
const tiles = new Map();
function tile(tx, tz) {
  const k = (tx + 50000) * 100000 + (tz + 50000);
  let t = tiles.get(k);
  if (t) return t;
  t = new Float32Array((TILE + 1) * (TILE + 1));
  const x0 = tx * TILE, z0 = tz * TILE;
  for (let v = 0; v <= TILE; v++) for (let u = 0; u <= TILE; u++) t[v * (TILE + 1) + u] = heightRaw(x0 + u, z0 + v);
  tiles.set(k, t);
  if (tiles.size > 2500) tiles.delete(tiles.keys().next().value);
  return t;
}
// forget cached heights around a spot (an event added or removed a ramp there)
export function dirtyHeight(x0, z0, x1, z1) {
  for (let tx = Math.floor(Math.min(x0, x1) / TILE) - 1; tx <= Math.floor(Math.max(x0, x1) / TILE) + 1; tx++)
    for (let tz = Math.floor(Math.min(z0, z1) / TILE) - 1; tz <= Math.floor(Math.max(z0, z1) / TILE) + 1; tz++) tiles.delete((tx + 50000) * 100000 + (tz + 50000));
}
export function heightAt(x, z) {
  const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
  const t = tile(tx, tz);
  const lx = x - tx * TILE, lz = z - tz * TILE;
  const u = Math.min(TILE - 1, Math.floor(lx)), v = Math.min(TILE - 1, Math.floor(lz));
  const fu = lx - u, fv = lz - v;
  const i = v * (TILE + 1) + u;
  const a = t[i], b = t[i + 1], c = t[i + TILE + 1], d = t[i + TILE + 2];
  return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
}
export function normalAt(x, z, out) {
  const e = 0.5;
  const hx = heightAt(x + e, z) - heightAt(x - e, z);
  const hz = heightAt(x, z + e) - heightAt(x, z - e);
  out.set(-hx, 2 * e, -hz).normalize();
  return out;
}
// What the tyres are on
export function surfaceAt(x, z) {
  const r = roadNear(x, z);
  if (r.edge && r.d < r.hw + 0.3) return r.edge.type === 'dirt' ? 'dirt' : 'asphalt';
  const w = biomeAt(x, z, BW);
  if (w.snow > 0.5) return 'snow';
  if (w.desert > 0.5) return 'sand';
  return 'grass';
}

// ------------------------------------------------------------------ nodes: towns & landmarks
const SYL_A = {
  desert: ['Dry', 'Dust', 'Sun', 'Coyote', 'Gravel', 'Cactus'],
  mesa: ['Red', 'Copper', 'Eagle', 'Iron', 'Rust', 'Canyon'],
  grass: ['Clover', 'Maple', 'Meadow', 'Willow', 'Barley', 'Honey'],
  forest: ['Pine', 'Cedar', 'Oak', 'Timber', 'Fern', 'Moss'],
  lakes: ['Reed', 'Heron', 'Willow', 'Silver', 'Mill', 'Brook'],
  snow: ['Frost', 'Ice', 'Snow', 'Silver', 'Winter', 'Stone'],
};
const SYL_B = ['ville', 'ton', ' Springs', ' Gulch', ' Crossing', ' Flats', ' Ridge', ' Hollow', ' Junction', ' Falls', ' Creek', ' Bend'];
export const LANDMARKS = {
  tower: { name: 'Signal Peak Tower', icon: '📡' },
  rocket: { name: 'Rocket Ranch', icon: '🚀' },
  saucer: { name: 'The Crashed Saucer', icon: '🛸' },
  arch: { name: 'Sunset Arch', icon: '🌄' },
  wrench: { name: 'The Big Wrench', icon: '🔧' },
  ferris: { name: 'Old Fair Wheel', icon: '🎡' },
  windfarm: { name: 'Windy Ridge Farm', icon: '🌀' },
  dino: { name: 'Dino Bones', icon: '🦴' },
};
const LM_TYPES = Object.keys(LANDMARKS);

const nodes = new Map();
function addBox(list, x, y0, z, w, h, d, yaw) {
  list.push({ x, y0, z, hx: w / 2, hz: d / 2, h, c: Math.cos(yaw), s: Math.sin(yaw), r: Math.hypot(w, d) / 2 });
}
export function nodeInfo(i, j) {
  const k = `${i},${j}`;
  let N = nodes.get(k);
  if (N) return N;
  const p = nodePos(i, j);
  const keys = nodeEdgeKeys(i, j);
  const base = baseHeight(p.x, p.z);
  N = { i, j, key: k, x: p.x, z: p.z, y: nodeY(i, j), edges: keys, kind: 'none', name: '', buildings: [], lamps: [], gas: null, landmark: null, boxes: [], camBoxes: [], cyls: [], spheres: [], hw: 0 };
  nodes.set(k, N);
  for (const ek of keys) N.hw = Math.max(N.hw, getEdge(ek).hw);
  // along the road: town, open road, landmark, open road, town, ...
  const slot = j <= 2 ? -1 : (j - 3) % 4;
  if (i === 0 && j === 0) N.kind = 'start';
  else if (base < WATER + 0.8) N.kind = 'none';
  else if (!keys.length) N.kind = 'none';
  else if (j === 1 || slot === 1) N.kind = 'town';
  else if (j === 2 || slot === 3) N.kind = 'landmark';
  if (N.kind === 'town') buildTown(N);
  if (N.kind === 'landmark') buildLandmark(N);
  return N;
}

function edgeWalk(e, fromStart, s) {
  // point + tangent at distance s from this node along edge e
  const S = fromStart ? s : e.L - s;
  const n = Math.min(e.n - 2, Math.max(0, Math.floor((S / e.L) * (e.n - 1))));
  const f = (S - e.ss[n]) / (e.ss[n + 1] - e.ss[n]);
  let tx = e.xs[n + 1] - e.xs[n], tz = e.zs[n + 1] - e.zs[n];
  const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
  if (!fromStart) { tx = -tx; tz = -tz; }
  return { x: e.xs[n] + (e.xs[n + 1] - e.xs[n]) * f, z: e.zs[n] + (e.zs[n + 1] - e.zs[n]) * f, y: e.ys[n] + (e.ys[n + 1] - e.ys[n]) * f, tx, tz };
}

const BTYPES = [
  { t: 'house', w: 9, d: 8, h: 4.2 }, { t: 'house', w: 10, d: 9, h: 4.6 }, { t: 'shop', w: 12, d: 10, h: 5.2 },
  { t: 'office', w: 11, d: 11, h: 13 }, { t: 'office', w: 10, d: 10, h: 19 }, { t: 'diner', w: 15, d: 9, h: 4.6 },
  { t: 'garage', w: 12, d: 10, h: 6 }, { t: 'tower', w: 6, d: 6, h: 14 },
];
function buildTown(N) {
  const rnd = mulberry(Math.floor(hash3(N.i, N.j, 9) * 1e9));
  N.name = N.i === 0 && N.j === 1 ? 'Bolt Junction' : ((A) => A[Math.floor(rnd() * A.length)])(SYL_A[zoneAt(N.z).type]) + SYL_B[Math.floor(rnd() * SYL_B.length)];
  rnd(); const wantGas = false; // no refuelling on the road: the tank is all you get
  const placed = [];
  const fits = (x, z, w, d, yaw, own) => {
    const r = Math.hypot(w, d) / 2;
    for (const q of placed) if (Math.hypot(q.x - x, q.z - z) < (q.r + r) * 0.92) return false;
    if (baseHeight(x, z) < WATER + 0.6) return false;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pts = [[0, 0]];
    const nw = Math.ceil(w / 3), nd = Math.ceil(d / 3);
    for (let a = 0; a <= nw; a++) { const lx = -w / 2 + (w * a) / nw; pts.push([lx, d / 2], [lx, -d / 2]); }
    for (let a = 1; a < nd; a++) { const lz = -d / 2 + (d * a) / nd; pts.push([w / 2, lz], [-w / 2, lz]); }
    for (const [lx, lz] of pts) {
      const px = x + lx * c + lz * s, pz = z - lx * s + lz * c;
      const rq = roadNear(px, pz);
      if (rq.edge && rq.d < rq.hw + (rq.edge === own ? 1.2 : 2.5)) return false;
    }
    return true;
  };
  let first = true;
  for (const ek of N.edges) {
    const e = getEdge(ek);
    const fromStart = e.i === N.i && e.j === N.j;
    const lim = Math.min(e.L * 0.38, 140);
    for (const side of [1, -1]) {
      let s = 24 + rnd() * 6;
      while (s < lim) {
        const gas = wantGas && first && side === 1 && !N.gas;
        const bt = gas ? { t: 'gas', w: 18, d: 15, h: 5.5 } : BTYPES[Math.floor(rnd() * BTYPES.length)];
        const P = edgeWalk(e, fromStart, s + bt.w / 2);
        const px = -P.tz * side, pz = P.tx * side; // outward normal
        const off = e.hw + 3.5 + bt.d / 2;
        const x = P.x + px * off, z = P.z + pz * off;
        const yaw = Math.atan2(-px, -pz); // local +z faces the road
        if (fits(x, z, bt.w, bt.d, yaw, e)) {
          const y = Math.min(baseHeight(x, z), heightRaw(x, z));
          const b = { ...bt, x, z, y, yaw, color: Math.floor(rnd() * 6), seed: rnd() };
          placed.push({ x, z, r: Math.hypot(bt.w, bt.d) / 2 });
          N.buildings.push(b);
          if (bt.t === 'gas') {
            N.gas = { x: x - Math.sin(yaw) * -1.5, z: z - Math.cos(yaw) * -1.5, r: 8, y };
            // kiosk at the back, canopy pillars and pumps
            const c = Math.cos(yaw), sn = Math.sin(yaw);
            const at = (lx, lz) => [x + lx * c + lz * sn, z - lx * sn + lz * c];
            const [kx, kz] = at(0, -5); addBox(N.boxes, kx, y - 2, kz, 9, 6.5, 5, yaw);
            { const [ax, az] = at(0, 2); addBox(N.camBoxes, ax, y + 4.75, az, 15.4, 1.4, 10.4, yaw); }
            for (const lx of [-6, 6]) { const [cx, cz] = at(lx, 2); N.cyls.push({ x: cx, z: cz, r: 0.35, y0: y - 1, h: 7 }); }
            for (const lx of [-2.6, 2.6]) { const [cx, cz] = at(lx, 2); addBox(N.boxes, cx, y - 1, cz, 0.9, 2.8, 0.6, yaw); }
          } else addBox(N.boxes, x, y - 4, z, bt.w, bt.h + 4 + (bt.t === 'house' ? 2.5 : 0), bt.d, yaw);
          first = false;
          s += bt.w + 3 + rnd() * 6;
        } else s += 6;
      }
    }
    // street lamps
    for (let s = 16; s < lim; s += 26) for (const side of [1, -1]) {
      const P = edgeWalk(e, fromStart, s + (side > 0 ? 0 : 13));
      const x = P.x - P.tz * side * (e.hw + 1.4), z = P.z + P.tx * side * (e.hw + 1.4);
      const rq = roadNear(x, z);
      if (rq.d < rq.hw + 0.8) continue;
      const y = heightRaw(x, z);
      const lamp = { x, z, y, yaw: Math.atan2(P.tz * side, -P.tx * side), idx: N.lamps.length, fall: 0, fx: 0, fz: 1 };
      N.lamps.push(lamp);
      N.cyls.push({ x, z, r: 0.18, y0: y - 1, h: 7, lamp, down: false });
    }
  }
}

function buildLandmark(N) {
  // landmarks sit at j = 2, 6, 10, ... and work through every type in turn
  const order = ['wrench', ...LM_TYPES.filter((t) => t !== 'wrench')];
  const type = order[Math.max(0, Math.round((N.j - 2) / 4)) % order.length];
  // place it in the most open direction from the junction
  let best = null, bs = -1;
  for (let a = 0; a < 12; a++) {
    const ang = (a / 12) * Math.PI * 2;
    const dist = type === 'windfarm' ? 75 : 58;
    const x = N.x + Math.cos(ang) * dist, z = N.z + Math.sin(ang) * dist;
    const rq = roadNear(x, z, 40);
    const sc = (rq.edge ? rq.d : 60) - (baseHeight(x, z) < WATER + 1 ? 100 : 0);
    if (sc > bs) { bs = sc; best = { x, z, ang }; }
  }
  if (bs < 20) { N.kind = 'none'; return; }
  const y = baseHeight(best.x, best.z);
  const yaw = -best.ang + Math.PI / 2;
  const L = { type, name: LANDMARKS[type].name, key: `lm:${N.i},${N.j}`, x: best.x, z: best.z, y, yaw };
  N.landmark = L;
  N.name = L.name;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const at = (lx, lz) => [best.x + lx * c + lz * s, best.z - lx * s + lz * c];
  if (type === 'tower') N.cyls.push({ x: best.x, z: best.z, r: 3.2, y0: y - 2, h: 70 });
  else if (type === 'rocket') { addBox(N.boxes, best.x, y - 3, best.z, 18, 5, 18, yaw); N.cyls.push({ x: best.x, z: best.z, r: 3.6, y0: y, h: 44 }); }
  else if (type === 'saucer') N.cyls.push({ x: best.x, z: best.z, r: 9, y0: y - 3, h: 8 });
  else if (type === 'arch') for (const lx of [-13, 13]) { const [px, pz] = at(lx, 0); addBox(N.boxes, px, y - 3, pz, 7, 28, 7, yaw); }
  else if (type === 'wrench') { addBox(N.boxes, best.x, y - 2, best.z, 8, 4, 8, yaw); addBox(N.boxes, best.x, y, best.z, 3, 30, 3, yaw); }
  else if (type === 'ferris') for (const lx of [-3.5, 3.5]) { const [px, pz] = at(lx, 0); addBox(N.boxes, px, y - 2, pz, 1.5, 20, 9, yaw); }
  else if (type === 'windfarm') for (let k = 0; k < 4; k++) { const [px, pz] = at((k - 1.5) * 26, (k % 2) * 14); L[`t${k}`] = [px, pz, baseHeight(px, pz)]; N.cyls.push({ x: px, z: pz, r: 1.4, y0: baseHeight(px, pz) - 2, h: 34 }); }
  else if (type === 'dino') { addBox(N.boxes, best.x, y - 2, best.z, 6, 9, 22, yaw); }
}

// ------------------------------------------------------------------ chunk props
const chunks = new Map();
export function chunkProps(cx, cz) {
  const k = (cx + 50000) * 100000 + (cz + 50000);
  let C = chunks.get(k);
  if (C) return C;
  C = { props: [], spheres: [], cyls: [], boxes: [] };
  const rnd = mulberry(Math.floor(hash3(cx, cz, 21) * 1e9) + 7);
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const w = {};
  const near = [];
  for (let i = Math.round(x0 / CELL) - 1; i <= Math.round(x0 / CELL) + 1; i++) for (let j = Math.round(z0 / CELL) - 1; j <= Math.round(z0 / CELL) + 1; j++) near.push(nodeInfo(i, j));
  const tries = 110;
  for (let n = 0; n < tries; n++) {
    const x = x0 + rnd() * CHUNK, z = z0 + rnd() * CHUNK;
    const pick = rnd(), dens = rnd(), sc = 0.7 + rnd() * 0.7, rot = rnd() * Math.PI * 2;
    biomeAt(x, z, w);
    const density = w.desert * 0.3 + w.grass * 0.38 + w.forest * 1 + w.snow * 0.55;
    if (dens > density) continue;
    let skip = false;
    for (const N of near) {
      const d = Math.hypot(N.x - x, N.z - z);
      if ((N.kind === 'town' && d < 185) || (N.landmark && Math.hypot(N.landmark.x - x, N.landmark.z - z) < 32) || d < 26) { skip = true; break; }
    }
    if (skip) continue;
    const rq = roadNear(x, z);
    if (rq.edge && rq.d < rq.hw + 4) continue;
    const y = baseHeight(x, z);
    if (y < WATER + 0.4) continue;
    // biome pick weighted by the local mix
    const r = rnd();
    const biome = r < w.desert ? 'desert' : r < w.desert + w.grass ? 'grass' : r < w.desert + w.grass + w.forest ? 'forest' : 'snow';
    let type;
    if (biome === 'desert') type = pick < 0.55 ? 'cactus' : pick < 0.8 ? 'rock' : pick < 0.95 ? 'deadbush' : 'skull';
    else if (biome === 'grass') type = pick < 0.42 ? 'tree' : pick < 0.72 ? 'bush' : pick < 0.82 ? 'rock' : pick < 0.95 ? 'hay' : 'flowers';
    else if (biome === 'forest') type = pick < 0.74 ? 'pine' : pick < 0.84 ? 'tree' : pick < 0.93 ? 'rock' : 'log';
    else type = pick < 0.62 ? 'snowpine' : pick < 0.94 ? 'rock' : 'snowman';
    const p = { type, x, y, z, sc, rot };
    C.props.push(p);
    if (type === 'tree' || type === 'pine' || type === 'snowpine') C.cyls.push({ x, z, r: 0.32 * sc + 0.1, y0: y - 1, h: 6 * sc });
    else if (type === 'cactus') C.cyls.push({ x, z, r: 0.38 * sc, y0: y - 1, h: 3.5 * sc });
    else if (type === 'hay') C.cyls.push({ x, z, r: 0.9, y0: y - 0.5, h: 1.8 });
    else if (type === 'snowman') C.cyls.push({ x, z, r: 0.7, y0: y - 0.5, h: 2.2 });
    else if (type === 'rock') { p.sc = 0.6 + rnd() * rnd() * 3.2; p.sy = 0.65 + rnd() * 0.4; C.spheres.push({ x, y: y + p.sc * 0.2, z, R: p.sc, sy: p.sy }); }
  }
  // a few boulders right beside dirt tracks (and occasionally on them) to keep you honest
  chunks.set(k, C);
  if (chunks.size > 400) chunks.delete(chunks.keys().next().value);
  return C;
}

// ------------------------------------------------------------------ colliders
export const dynamicBoxes = []; // traffic, filled by the world each frame
export const sceneryCyls = []; // solid set pieces beside the road (events.js)
export function collidersNear(x, z, rad, out) {
  out.spheres.length = 0; out.cyls.length = 0; out.boxes.length = 0;
  const c0x = Math.floor((x - rad - 4) / CHUNK), c1x = Math.floor((x + rad + 4) / CHUNK);
  const c0z = Math.floor((z - rad - 4) / CHUNK), c1z = Math.floor((z + rad + 4) / CHUNK);
  for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
    const C = chunkProps(cx, cz);
    for (const s of C.spheres) { const l = rad + s.R * 1.3; if ((s.x - x) ** 2 + (s.z - z) ** 2 < l * l) out.spheres.push(s); }
    for (const c of C.cyls) { const l = rad + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < l * l) out.cyls.push(c); }
  }
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const N = nodeInfo(i, j);
    if (Math.hypot(N.x - x, N.z - z) > 320) continue;
    for (const c of N.cyls) { const l = rad + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < l * l) out.cyls.push(c); }
    for (const b of N.boxes) { const l = rad + b.r; if ((b.x - x) ** 2 + (b.z - z) ** 2 < l * l) out.boxes.push(b); }
  }
  for (const c of sceneryCyls) { const l = rad + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < l * l) out.cyls.push(c); }
  for (const b of dynamicBoxes) { const l = rad + b.r; if ((b.x - x) ** 2 + (b.z - z) ** 2 < l * l) out.boxes.push(b); }
  return out;
}

// Solid boxes the chase camera should not pass through: buildings and canopies.
export function cameraBoxesNear(x, z, rad, out) {
  out.length = 0;
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const N = nodeInfo(i, j);
    if (Math.hypot(N.x - x, N.z - z) > 320) continue;
    for (const list of [N.boxes, N.camBoxes]) for (const b of list) { const l = rad + b.r; if ((b.x - x) ** 2 + (b.z - z) ** 2 < l * l) out.push(b); }
  }
  return out;
}

// Where a run starts: on the first highway heading north out of the start junction.
export function startPose() {
  const e = getEdge('n:0:0');
  const n = 4;
  const x = e.xs[n], z = e.zs[n];
  const tx = e.xs[n + 1] - x, tz = e.zs[n + 1] - z;
  return { x, z, yaw: Math.atan2(tx, tz) };
}
