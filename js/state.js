import { saveKey } from './account.js';
import { ITEMS, CRATES, RESTOCK_MS, KG_PER_UNIT, RARITIES, RARITY_INDEX, engineId } from './data.js';

const KEY = saveKey();
export const GRID = { minX: -8, maxX: 8, minY: 0, maxY: 7, minZ: -11, maxZ: 11 };

function starterBuild() {
  const b = [];
  for (let x = -1; x <= 1; x++) for (let z = -2; z <= 1; z++) b.push({ x, y: 0, z, id: 'pine_cube', rot: 0 });
  for (const z of [-2, 1]) for (const x of [-2, 2]) b.push({ x, y: 0, z, id: 'caster', rot: 0 });
  b.push({ x: 0, y: 1, z: -1, id: 'bench', rot: 0 });
  b.push({ x: 0, y: 1, z: 1, id: engineId('mower', 'common'), rot: 0 });
  b.push({ x: -1, y: 1, z: -2, id: 'can', rot: 0 });
  b.push({ x: 0, y: 0, z: 2, id: 'pine_wedge', rot: 0 });
  return b;
}

function fresh() {
  return {
    v: 1,
    bolts: 150,
    best: 0,
    totalRuns: 0,
    inventory: { pine_cube: 8, pine_wedge: 2, pine_slab: 4 },
    build: starterBuild(),
    crates: Object.fromEntries(CRATES.map((c) => [c.id, c.stock])),
    restockAt: Date.now() + RESTOCK_MS,
    lastSeen: Date.now(),
    muted: false,
    seenHelp: false,
    discovered: {},
    totalDist: 0,
    redeemed: {},
    changedAt: 0,
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || s.v !== 1) return null;
    const base = fresh();
    const merged = { ...base, ...s };
    merged.build = (s.build || []).filter((p) => ITEMS[p.id]);
    for (const id of Object.keys(merged.inventory)) if (!ITEMS[id]) delete merged.inventory[id];
    return merged;
  } catch {
    return null;
  }
}

export const state = load() || fresh();
export const isNewPlayer = !localStorage.getItem(KEY);

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
export function emit() {
  for (const fn of listeners) fn(state);
}

export function save() {
  state.lastSeen = Date.now();
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
}
// commit = a real change to the game: stamp it, save it, and tell listeners (the cloud save listens too)
export const commitHooks = new Set();
export function commit() {
  state.changedAt = Date.now();
  save();
  emit();
  for (const f of commitHooks) f();
}

// ---------- admin panel (unlocked with a code, saved with the game)
export const ADMIN_CODE = 'alan';
export const ADMIN_DEFAULTS = { noTimers: true, instantCrates: true, speed: 1, power: 1, infFuel: false, god: false, evRate: 1, traffic: 1, tod: 0 };
// during online races the driving cheats are off so everyone races fair
export const runtime = { racing: false };
const RACE_OFF = new Set(['infFuel', 'god', 'power', 'speed', 'lowGrav', 'flips', 'magnet', 'traffic', 'jump']);
const raceOff = (k) => runtime.racing && RACE_OFF.has(k);
export const adminOn = (k) => !raceOff(k) && !!(state.admin && state.adminOpts && state.adminOpts[k]);
export const adminNum = (k) => (raceOff(k) ? 1 : (state.admin && state.adminOpts && +state.adminOpts[k]) || 1);
export const gameSpeed = () => adminNum('speed');
// a setting whose value can be 0 (traffic level, time of day): `def` when not an admin or racing
export const adminVal = (k, def) => (raceOff(k) || !state.admin || !state.adminOpts || state.adminOpts[k] == null ? def : +state.adminOpts[k]);

// ---------- redeem codes (each one works once per save)
const CODES = { lthalkin: 100000000000, starter: 10000 };
// bolt codes are checked here; anything else might be an admin code, which the server checks when online
export const isBoltCode = (raw) => !!CODES[String(raw || '').trim().toLowerCase()];
export function redeemCode(raw) {
  const code = String(raw || '').trim().toLowerCase();
  if (!code) return { ok: false, msg: 'Type a code first.' };
  if (code === ADMIN_CODE) {
    state.admin = true;
    state.adminOpts = { ...ADMIN_DEFAULTS, ...(state.adminOpts || {}) };
    commit();
    return { ok: true, admin: true };
  }
  const bolts = CODES[code];
  if (!bolts) return { ok: false, msg: 'That code doesn’t exist.' };
  if (!state.redeemed) state.redeemed = {};
  if (state.redeemed[code]) return { ok: false, msg: 'You already used that code.' };
  state.redeemed[code] = Date.now();
  state.bolts += bolts;
  commit();
  return { ok: true, bolts };
}

export const count = (id) => state.inventory[id] || 0;
export function addItem(id, n = 1) {
  state.inventory[id] = count(id) + n;
}
export function removeItem(id, n = 1) {
  const c = count(id);
  if (c < n) return false;
  if (c === n) delete state.inventory[id];
  else state.inventory[id] = c - n;
  return true;
}
export function spend(n) {
  if (state.bolts < n) return false;
  state.bolts -= n;
  return true;
}

export function checkRestock() {
  const now = Date.now();
  if (adminOn('noTimers')) { // admin: shelves never run out
    for (const c of CRATES) state.crates[c.id] = c.stock;
    state.restockAt = now + RESTOCK_MS;
    return false;
  }
  if (now < state.restockAt) return false;
  for (const c of CRATES) state.crates[c.id] = c.stock;
  const missed = Math.floor((now - state.restockAt) / RESTOCK_MS) + 1;
  state.restockAt += missed * RESTOCK_MS;
  return true;
}

export function restockNow() {
  for (const c of CRATES) state.crates[c.id] = c.stock;
  state.restockAt = Date.now() + RESTOCK_MS;
}

export function resetSave() {
  localStorage.removeItem(KEY);
  location.reload();
}

export function nextRarity(id) {
  const d = ITEMS[id];
  const i = RARITY_INDEX[d.rarity];
  if (i >= RARITIES.length - 1) return null;
  return engineId(d.type, RARITIES[i + 1].id);
}

// Offline earnings: the crew hauls scrap based on your best distance.
export function offlineEarnings() {
  const elapsed = Math.min(8 * 3600e3, Date.now() - (state.lastSeen || Date.now()));
  if (elapsed < 120e3 || state.best < 50) return 0;
  const perHour = Math.floor(state.best * 0.5);
  return Math.floor((perHour * elapsed) / 3600e3);
}
export const offlineRate = () => Math.floor(state.best * 0.5);

const key = (x, y, z) => `${x},${y},${z}`;
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// Turn a build list into everything the physics and the stats panel need.
export function computeSpec(build) {
  const map = new Map(build.map((p) => [key(p.x, p.y, p.z), p]));
  // Connected component grown from the first seat (or the first part).
  const start = build.find((p) => ITEMS[p.id].cat === 'seat') || build[0];
  const connected = new Set();
  if (start) {
    const stack = [start];
    connected.add(start);
    while (stack.length) {
      const p = stack.pop();
      for (const [dx, dy, dz] of DIRS) {
        const n = map.get(key(p.x + dx, p.y + dy, p.z + dz));
        if (n && !connected.has(n)) {
          connected.add(n);
          stack.push(n);
        }
      }
    }
  }
  const parts = build.filter((p) => connected.has(p));
  const loose = build.length - parts.length;

  let mass = 0, hp = 0, fuelUse = 0, fuelCap = 0, health = 0, thrust = 0, boostImpulse = 0, wingArea = 0;
  let seats = 0, engines = 0, tanks = 0;
  const com = { x: 0, y: 0, z: 0 };
  for (const p of parts) {
    const d = ITEMS[p.id];
    const m = d.weight * KG_PER_UNIT;
    mass += m;
    com.x += p.x * m; com.y += (p.y + 0.5) * m; com.z += p.z * m;
    health += d.dur;
    if (d.cat === 'engine') { hp += d.hp; fuelUse += d.fuelUse; engines++; }
    if (d.cat === 'fuel') { fuelCap += d.cap; tanks++; }
    if (d.cat === 'seat') seats++;
    if (d.cat === 'booster') { thrust += d.thrust; boostImpulse += d.thrust * d.burn; }
    if (d.cat === 'wing') wingArea += d.area;
  }
  if (mass > 0) { com.x /= mass; com.y /= mass; com.z /= mass; }

  let Ix = 0, Iy = 0, Iz = 0;
  const cells = [];
  const wheels = [];
  const frontal = new Set();
  for (const p of parts) {
    const d = ITEMS[p.id];
    const m = d.weight * KG_PER_UNIT;
    const lx = p.x - com.x, ly = p.y + 0.5 - com.y, lz = p.z - com.z;
    Ix += m * (ly * ly + lz * lz + 1 / 6);
    Iy += m * (lx * lx + lz * lz + 1 / 6);
    Iz += m * (lx * lx + ly * ly + 1 / 6);
    frontal.add(`${p.x},${p.y}`);
    if (d.cat === 'wheel') {
      const hang = Math.max(0.05, 0.65 - 0.5 * d.r);
      wheels.push({ x: lx, y: ly, z: lz, r: d.r, grip: d.grip, offroad: d.offroad, hang, travel: 0.25, id: p.id, gx: p.x, gz: p.z });
    } else {
      cells.push({ x: lx, y: ly, z: lz, rad: d.shape === 'slab' ? 0.4 : 0.5 });
    }
  }
  // Wheels ahead of the centre of mass steer; if none are, the front-most row does.
  if (wheels.length) {
    let steerers = wheels.filter((w) => w.z > 0.25);
    if (!steerers.length) {
      const maxZ = Math.max(...wheels.map((w) => w.z));
      steerers = wheels.filter((w) => w.z >= maxZ - 0.01);
    }
    for (const w of steerers) w.steer = true;
  }

  const frontalArea = Math.max(1, frontal.size * 0.8);
  const P = hp * 746 * 0.7;
  const Cd = 0.5 * 1.2 * 0.9 * frontalArea;
  const crr = 0.02 * mass * 9.81;
  // Solve P/v = Cd v^2 + crr for v (top speed estimate on flat ground).
  let v = 1;
  for (let i = 0; i < 40; i++) v = Math.max(0.1, Math.cbrt(Math.max(0, (P - crr * v)) / Math.max(Cd, 0.01)));
  const topSpeed = hp > 0 && wheels.length ? v : 0;
  const runtime = fuelUse > 0 ? fuelCap / fuelUse : 0;

  const warnings = [];
  if (!seats) warnings.push('Needs a seat');
  if (!engines) warnings.push('Needs an engine');
  if (!tanks) warnings.push('Needs fuel');
  if (!wheels.length) warnings.push('Needs wheels');
  else if (wheels.length < 3) warnings.push('Fewer than 3 wheels: it may tip');
  if (loose) warnings.push(`${loose} loose part${loose > 1 ? 's' : ''} not attached`);

  return {
    parts, cells, wheels, mass, com, hp, fuelUse, fuelCap, health, thrust, boostImpulse, wingArea,
    inertia: { x: Math.max(Ix, 1) * 1.4, y: Math.max(Iy, 1) * 1.4, z: Math.max(Iz, 1) * 1.4 },
    frontalArea, topSpeed, runtime, seats, engines, tanks, loose, warnings,
    canDrive: seats > 0 && engines > 0 && tanks > 0 && wheels.length > 0,
  };
}
