// Models for the open world: vegetation (instanced), buildings, landmarks, traffic and pickups.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { mat, rboxG, T, bake } from './models.js';

const cache = new Map();
const once = (k, f) => {
  if (!cache.has(k)) { const v = f(); if (v && v.isBufferGeometry) v.userData.shared = true; cache.set(k, v); }
  return cache.get(k);
};

// ---------- vertex-coloured merged geometry for instanced props
function tint(g, color, tf) {
  g = g.index ? g.toNonIndexed() : g.clone();
  if (tf) g.applyMatrix4(tf);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
const TM = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const jiggle = (g, amt, seed = 1) => {
  const p = g.attributes.position;
  let s = seed;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(k)) seen.set(k, [r() * amt, r() * amt, r() * amt]);
    const d = seen.get(k);
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
  }
  g.computeVertexNormals();
  return g;
};

export const propMaterial = () => once('propmat', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }));

export function propGeometry(type) {
  return once(`pg:${type}`, () => {
    const parts = [];
    const bark = 0x6b4a2e, leaf = 0x4f8f3a, leaf2 = 0x3e7a32, pine = 0x2f6b3f, pine2 = 0x285c37, snow = 0xf2f6fa;
    if (type === 'tree') {
      parts.push(tint(new THREE.CylinderGeometry(0.2, 0.32, 2.6, 7), bark, TM(0, 1.3)));
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(1.7, 1), 0.35, 3), leaf, TM(0, 3.4)));
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(1.15, 1), 0.3, 5), leaf2, TM(0.7, 4.3, 0.3)));
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(1.0, 1), 0.3, 7), leaf, TM(-0.8, 3.9, -0.4)));
    } else if (type === 'pine' || type === 'snowpine') {
      parts.push(tint(new THREE.CylinderGeometry(0.16, 0.3, 1.8, 6), bark, TM(0, 0.9)));
      const cols = type === 'pine' ? [pine, pine2, pine] : [pine2, pine, pine2];
      [[2, 2.6, 2.1], [1.55, 2.3, 3.5], [1.05, 2.0, 4.8]].forEach(([r, h, y], i) => {
        parts.push(tint(new THREE.ConeGeometry(r, h, 8), cols[i], TM(0, y, 0, 0, i * 0.4)));
        if (type === 'snowpine') parts.push(tint(new THREE.ConeGeometry(r * 0.55, h * 0.42, 8), snow, TM(0, y + h * 0.3, 0, 0, i * 0.4)));
      });
    } else if (type === 'cactus') {
      const g = 0x5f9a4a;
      parts.push(tint(new THREE.CylinderGeometry(0.34, 0.4, 3.6, 8), g, TM(0, 1.8)));
      parts.push(tint(new THREE.SphereGeometry(0.34, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), g, TM(0, 3.6)));
      parts.push(tint(new THREE.CylinderGeometry(0.22, 0.22, 0.9, 7), g, TM(0.6, 1.7, 0, 0, 0, Math.PI / 2)));
      parts.push(tint(new THREE.CylinderGeometry(0.22, 0.22, 1.3, 7), g, TM(1.02, 2.3)));
      parts.push(tint(new THREE.CylinderGeometry(0.2, 0.2, 0.7, 7), g, TM(-0.5, 2.2, 0, 0, 0, Math.PI / 2)));
      parts.push(tint(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 7), g, TM(-0.82, 2.6)));
      parts.push(tint(new THREE.SphereGeometry(0.16, 6, 4), 0xff6a8a, TM(0, 3.82)));
    } else if (type === 'rock') {
      parts.push(tint(jiggle(new THREE.DodecahedronGeometry(1, 1), 0.28, 11), 0x9a8a7a));
    } else if (type === 'deadbush') {
      for (let i = 0; i < 7; i++) parts.push(tint(new THREE.CylinderGeometry(0.03, 0.06, 1.2, 4), 0x8a6a48, TM(0, 0.5, 0, Math.sin(i * 2.3) * 0.7, i, Math.cos(i * 1.7) * 0.7)));
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(0.45, 0), 0.15, 2), 0xa08a5a, TM(0, 0.55)));
    } else if (type === 'skull') {
      parts.push(tint(new THREE.SphereGeometry(0.4, 8, 6), 0xf0e8d8, TM(0, 0.3, 0, 0, 0, 0, 1, 0.8, 1.3)));
      parts.push(tint(new THREE.CylinderGeometry(0.04, 0.09, 1.1, 5), 0xf0e8d8, TM(0.5, 0.5, 0.2, 0, 0, -1.1)));
      parts.push(tint(new THREE.CylinderGeometry(0.04, 0.09, 1.1, 5), 0xf0e8d8, TM(-0.5, 0.5, 0.2, 0, 0, 1.1)));
    } else if (type === 'bush') {
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(0.9, 1), 0.25, 4), leaf2, TM(0, 0.55, 0, 0, 0, 0, 1.3, 0.8, 1.1)));
      parts.push(tint(jiggle(new THREE.IcosahedronGeometry(0.6, 1), 0.2, 9), leaf, TM(0.6, 0.6, 0.3)));
    } else if (type === 'hay') {
      parts.push(tint(new THREE.CylinderGeometry(0.9, 0.9, 1.6, 14), 0xe0b85a, TM(0, 0.9, 0, 0, 0, Math.PI / 2)));
      parts.push(tint(new THREE.CylinderGeometry(0.62, 0.62, 1.62, 14), 0xc99a44, TM(0, 0.9, 0, 0, 0, Math.PI / 2)));
    } else if (type === 'flowers') {
      const cols = [0xff6a8a, 0xffd23a, 0xffffff, 0xb27aff];
      for (let i = 0; i < 9; i++) {
        const x = Math.cos(i * 2.4) * (0.3 + (i % 3) * 0.35), z = Math.sin(i * 2.4) * (0.3 + (i % 3) * 0.35);
        parts.push(tint(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 3), 0x4f8f3a, TM(x, 0.25, z)));
        parts.push(tint(new THREE.SphereGeometry(0.12, 6, 4), cols[i % 4], TM(x, 0.52, z)));
      }
    } else if (type === 'log') {
      parts.push(tint(new THREE.CylinderGeometry(0.4, 0.45, 4, 9), bark, TM(0, 0.4, 0, 0, 0, Math.PI / 2)));
      parts.push(tint(new THREE.CylinderGeometry(0.36, 0.36, 4.02, 9), 0xc9a06a, TM(0, 0.4, 0, 0, 0, Math.PI / 2)));
    } else if (type === 'snowman') {
      parts.push(tint(new THREE.SphereGeometry(0.75, 12, 9), snow, TM(0, 0.65)));
      parts.push(tint(new THREE.SphereGeometry(0.55, 12, 9), snow, TM(0, 1.65)));
      parts.push(tint(new THREE.SphereGeometry(0.38, 12, 9), snow, TM(0, 2.4)));
      parts.push(tint(new THREE.ConeGeometry(0.07, 0.5, 6), 0xff7a1a, TM(0, 2.42, 0.5, Math.PI / 2)));
      parts.push(tint(new THREE.CylinderGeometry(0.3, 0.3, 0.35, 10), 0x22252b, TM(0, 2.8)));
      parts.push(tint(new THREE.CylinderGeometry(0.45, 0.45, 0.04, 10), 0x22252b, TM(0, 2.63)));
    }
    return mergeGeometries(parts);
  });
}

// ---------- canvas textures
function canvasTex(w, h, draw, rep) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}
export function roadMaterial(type) {
  const off = { dirt: -1, road: -2, highway: -3 }[type];
  return once(`road:${type}`, () => {
    const tex = canvasTex(256, 512, (g, w, h) => {
      // base surface
      if (type === 'dirt') {
        g.fillStyle = '#a7845c'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 2500; i++) { const v = 120 + Math.random() * 70; g.fillStyle = `rgba(${v + 30},${v},${v - 40},0.35)`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3); }
        g.fillStyle = 'rgba(80,58,36,0.35)';
        for (const x of [0.28, 0.72]) for (let y = 0; y < h; y += 3) g.fillRect(x * w - 14 + Math.sin(y * 0.05) * 3, y, 28, 3);
        // grassy edges
        const gr = g.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0, 'rgba(120,110,70,.6)'); gr.addColorStop(0.08, 'rgba(0,0,0,0)'); gr.addColorStop(0.92, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(120,110,70,.6)');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
        return;
      }
      g.fillStyle = '#4a4c51'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const v = 55 + Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v + 4},0.5)`; g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
      // tyre wear
      g.fillStyle = 'rgba(20,20,24,0.18)';
      for (const x of type === 'highway' ? [0.13, 0.33, 0.67, 0.87] : [0.22, 0.38, 0.62, 0.78]) g.fillRect(x * w - 10, 0, 20, h);
      // cracks
      g.strokeStyle = 'rgba(25,25,28,0.5)'; g.lineWidth = 1.2;
      for (let i = 0; i < 6; i++) { g.beginPath(); let x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (Math.random() - 0.5) * 30; y += Math.random() * 20; g.lineTo(x, y); } g.stroke(); }
      // markings
      g.fillStyle = '#f1efe6';
      g.fillRect(8, 0, 6, h); g.fillRect(w - 14, 0, 6, h);
      if (type === 'highway') { g.fillStyle = '#f2c230'; g.fillRect(w / 2 - 9, 0, 5, h); g.fillRect(w / 2 + 4, 0, 5, h); }
      else { g.fillStyle = '#f1efe6'; g.fillRect(w / 2 - 3, 0, 6, h * 0.45); }
    }, true);
    return new THREE.MeshStandardMaterial({ map: tex, roughness: type === 'dirt' ? 0.95 : 0.82, polygonOffset: true, polygonOffsetFactor: off, polygonOffsetUnits: off });
  });
}
export const junctionMaterial = (dirt) => once(`junc:${dirt}`, () => new THREE.MeshStandardMaterial({ color: dirt ? 0xa7845c : 0x4c4e53, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }));
export const groundDetail = () => once('grounddetail', () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#d0d0d0'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 7000; i++) { const v = 150 + Math.random() * 105; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.5, 1 + Math.random() * 2.5); }
  for (let i = 0; i < 40; i++) { const v = 140 + Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 6 + Math.random() * 18, 0, 7); g.fill(); }
}, true));

const chevron = () => once('chevron', () => canvasTex(128, 64, (g, w, h) => {
  g.fillStyle = '#ffc23a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#1b1f2a';
  for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h / 2, h / 2); g.lineTo(x + 16, 0); g.lineTo(x, 0); g.lineTo(x + h / 2, h / 2); g.closePath(); g.fill(); }
}, true));
export const rampMaterial = () => once('rampmat', () => {
  const m = new THREE.MeshStandardMaterial({ map: T.metal.map, normalMap: T.metal.normalMap, color: 0xd0d4da, metalness: 0.6, roughness: 0.4 });
  return m;
});
export const rampSideMaterial = () => once('rampside', () => new THREE.MeshStandardMaterial({ map: chevron(), roughness: 0.6 }));

function windowsTex(kind) {
  return once(`win:${kind}`, () => canvasTex(256, 256, (g, w, h) => {
    const wall = { office: '#c9c4bc', house: '#ffffff', shop: '#f4efe6', diner: '#f4efe6' }[kind] || '#ddd';
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) { const v = Math.random() * 30; g.fillStyle = `rgba(${v},${v},${v},0.08)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    if (kind === 'office') {
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const lit = Math.random() < 0.3;
        g.fillStyle = '#2a3142'; g.fillRect(x * 64 + 8, y * 64 + 10, 48, 40);
        g.fillStyle = lit ? '#ffe7a8' : '#6f93b8'; g.fillRect(x * 64 + 11, y * 64 + 13, 42, 34);
        g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(x * 64 + 11, y * 64 + 13, 14, 34);
      }
    }
  }));
}
// ---------- buildings
const WALLS = [0xe8b48a, 0xd8d0c0, 0x9fc4d8, 0xe6d27a, 0xc77a6a, 0xa8c88a];
function signTex(text, bg, fg) {
  return once(`sign:${text}:${bg}:${fg}`, () => canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = fg; g.font = '64px Bungee, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  }));
}
const add = (parent, g, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
const BOX = (w, h, d) => once(`bx${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const CYL = (a, b, h, s = 12) => once(`cy${a},${b},${h},${s}`, () => new THREE.CylinderGeometry(a, b, h, s));
function texBox(w, h, d, set, color, repU, repV) {
  const k = `tb${w},${h},${d},${repU},${repV}`;
  const g = once(k, () => {
    const b = new THREE.BoxGeometry(w, h, d);
    const uv = b.attributes.uv;
    // scale uvs so textures tile per metre
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * repU, uv.getY(i) * repV);
    return b;
  });
  const m = mat(color, { map: set.map, normalMap: set.normalMap, rough: 0.85 });
  set.map.wrapS = set.map.wrapT = THREE.RepeatWrapping; set.normalMap.wrapS = set.normalMap.wrapT = THREE.RepeatWrapping;
  return [g, m];
}

export function makeBuilding(b) {
  const g = new THREE.Group();
  g.position.set(b.x, b.y, b.z); g.rotation.y = b.yaw;
  const wallCol = WALLS[b.color % WALLS.length];
  const conc = mat(0xb8b4ac, { map: T.concrete.map, rough: 0.9 });
  const trim = mat(0x2a2d33, { metal: 0.4, rough: 0.5 });
  const glass = mat(0x8fc8ff, { metal: 0.3, rough: 0.08, emissive: 0x1a2a3a, ei: 0.4 });
  const lit = mat(0xffe7a8, { emissive: 0xffc860, ei: 0.8 });
  add(g, BOX(b.w + 0.4, 4, b.d + 0.4), conc, 0, -2, 0); // foundation
  const W = b.w, D = b.d, H = b.h;
  if (b.t === 'gas') {
    const canopy = mat(0xf4efe6, { rough: 0.4 });
    const red = mat(0xd8352a, { rough: 0.4, clear: 0.6 });
    add(g, BOX(15, 0.9, 10), canopy, 0, 5.6, 2);
    add(g, BOX(15.2, 0.4, 10.2), red, 0, 5.05, 2);
    const under = new THREE.Mesh(BOX(14, 0.05, 9), mat(0xffffff, { emissive: 0xfff2d0, ei: 1 }));
    under.position.set(0, 5.13, 2); g.add(under);
    for (const x of [-6, 6]) add(g, CYL(0.3, 0.3, 5.2), trim, x, 2.6, 2);
    for (const x of [-2.6, 2.6]) {
      add(g, rboxG(0.9, 1.9, 0.6, 0.12), red, x, 0.95, 2);
      add(g, BOX(0.6, 0.5, 0.62), mat(0x1b1f2a, { emissive: 0x2ec4b6, ei: 0.6 }), x, 1.45, 2);
      add(g, BOX(1.3, 0.25, 1), conc, x, 0.12, 2);
    }
    const [kg, km] = texBox(9, 4, 5, T.brick, 0xe8b48a, 3, 1.4);
    add(g, kg, km, 0, 2, -5);
    add(g, BOX(9.4, 0.4, 5.4), trim, 0, 4.2, -5);
    add(g, BOX(4, 2.2, 0.1), glass, -1.5, 1.6, -2.45);
    // tall price sign
    add(g, CYL(0.2, 0.2, 9), trim, 8.5, 4.5, 6);
    const sign = add(g, BOX(3.2, 2.2, 0.3), [trim, trim, trim, trim, mat(0xffffff, { map: signTex('FUEL', '#d8352a', '#ffffff'), emissive: 0x401010, ei: 0.5 }), mat(0xffffff, { map: signTex('FUEL', '#d8352a', '#ffffff') })], 8.5, 9, 6);
    void sign;
    const strip = new THREE.Mesh(BOX(14, 0.25, 0.25), mat(0xff4a3d, { emissive: 0xff4a3d, ei: 1.4 }));
    strip.position.set(0, 5.4, 7.05); g.add(strip);
  } else if (b.t === 'house') {
    const [wg, wm] = texBox(W, H, D, T.wood, wallCol, W / 3, H / 2);
    add(g, wg, wm, 0, H / 2, 0);
    const roofShape = new THREE.Shape(); roofShape.moveTo(-W / 2 - 0.6, 0); roofShape.lineTo(W / 2 + 0.6, 0); roofShape.lineTo(0, 2.8); roofShape.closePath();
    const rg = once(`roof${W},${D}`, () => { const e = new THREE.ExtrudeGeometry(roofShape, { depth: D + 1.2, bevelEnabled: false }); e.translate(0, 0, -(D + 1.2) / 2); return e; });
    add(g, rg, mat([0x8a3a2a, 0x3a4a5a, 0x5a4a3a][b.color % 3], { rough: 0.8, flat: true }), 0, H, 0);
    add(g, BOX(1.4, 2.4, 0.15), mat(0x6a4a30, { rough: 0.7 }), 0, 1.2, D / 2 + 0.05);
    for (const x of [-W / 3, W / 3]) { add(g, BOX(1.6, 1.3, 0.1), b.seed > 0.5 ? lit : glass, x, 2.4, D / 2 + 0.06); add(g, BOX(1.9, 0.15, 0.2), mat(0xffffff), x, 1.7, D / 2 + 0.1); }
    add(g, BOX(0.8, 2, 0.8), mat(0x8a5a4a, { map: T.brick.map }), W / 4, H + 1.6, -D / 5);
    // porch + mailbox
    add(g, BOX(W * 0.6, 0.25, 2), mat(0x9a7a5a, { map: T.wood.map }), 0, 0.12, D / 2 + 1);
  } else if (b.t === 'office' || b.t === 'tower') {
    const win = windowsTex('office'); win.wrapS = win.wrapT = THREE.RepeatWrapping;
    const m = new THREE.MeshStandardMaterial({ map: win, roughness: 0.6, metalness: 0.1, color: wallCol });
    const box = once(`off${W},${H},${D}`, () => { const bx = new THREE.BoxGeometry(W, H, D); const uv = bx.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W / 8, uv.getY(i) * H / 8); return bx; });
    add(g, box, [m, m, trim, trim, m, m], 0, H / 2, 0);
    add(g, BOX(W + 0.6, 0.6, D + 0.6), trim, 0, H + 0.3, 0);
    add(g, BOX(2.5, 1.8, 2.5), mat(0x9aa2ad, { metal: 0.6 }), W / 4, H + 1.5, 0);
    if (b.t === 'tower') { add(g, CYL(0.1, 0.1, 6, 6), trim, 0, H + 3.6, 0); add(g, new THREE.SphereGeometry(0.3, 8, 6), mat(0xff3030, { emissive: 0xff2020, ei: 2 }), 0, H + 6.7, 0); }
    add(g, BOX(3, 2.6, 0.2), glass, 0, 1.3, D / 2 + 0.05);
  } else if (b.t === 'shop' || b.t === 'diner' || b.t === 'garage') {
    const [wg, wm] = texBox(W, H, D, b.t === 'garage' ? T.corrugated : T.brick, b.t === 'diner' ? 0xf4efe6 : wallCol, W / 3, H / 2);
    add(g, wg, wm, 0, H / 2, 0);
    add(g, BOX(W + 0.4, 0.5, D + 0.4), trim, 0, H + 0.25, 0);
    if (b.t === 'garage') {
      add(g, BOX(W * 0.6, H * 0.7, 0.15), mat(0xb8bcc2, { map: T.corrugated.map, metal: 0.5, rough: 0.4 }), -W * 0.12, H * 0.35, D / 2 + 0.05);
      add(g, BOX(W * 0.9, 1.2, 0.3), mat(0xffffff, { map: signTex('REPAIRS', '#1b1f2a', '#ffc23a') }), 0, H - 0.4, D / 2 + 0.2);
    } else {
      add(g, BOX(W * 0.7, 2.4, 0.12), glass, 0, 1.6, D / 2 + 0.05);
      const stripe = document.createElement('canvas'); void stripe;
      const aw = once(`aw${b.color}`, () => canvasTex(256, 32, (c, w, h) => { for (let i = 0; i < 10; i++) { c.fillStyle = i % 2 ? '#f4efe6' : ['#d8352a', '#2e6be0', '#2ec4b6', '#ff7a1a'][b.color % 4]; c.fillRect((i * w) / 10, 0, w / 10, h); } }));
      add(g, BOX(W * 0.9, 0.15, 2), new THREE.MeshStandardMaterial({ map: aw, roughness: 0.7 }), 0, 3.3, D / 2 + 1, -0.35, 0, 0);
      const txt = b.t === 'diner' ? 'DINER' : ['PARTS', 'MARKET', 'TOOLS', 'TYRES', 'DONUTS', 'MOTEL'][Math.floor(b.seed * 6)];
      add(g, BOX(W * 0.8, 1.4, 0.3), mat(0xffffff, { map: signTex(txt, '#1b1f2a', b.t === 'diner' ? '#ff4a8a' : '#ffc23a'), emissive: 0x222222, ei: 0.4 }), 0, H + 1.2, D / 2 - 0.3);
      if (b.t === 'diner') { const neon = new THREE.Mesh(BOX(W, 0.18, 0.18), mat(0xff4a8a, { emissive: 0xff2a7a, ei: 1.6 })); neon.position.set(0, H - 0.3, D / 2 + 0.12); g.add(neon); }
    }
  }
  return g;
}

export function makeLamp() {
  return once('lampproto', () => {
    const g = new THREE.Group();
    const pole = mat(0x3a3f48, { metal: 0.6, rough: 0.4 });
    add(g, CYL(0.1, 0.16, 7, 8), pole, 0, 3.5, 0);
    add(g, BOX(0.12, 0.12, 2.2), pole, 0, 6.9, 1.05);
    add(g, BOX(0.5, 0.18, 0.9), mat(0xfff2c8, { emissive: 0xffd890, ei: 1.2 }), 0, 6.78, 2);
    return g;
  }).clone();
}

// lamp split into one merged geometry per material, for instancing
export function lampParts() {
  return once('lampparts', () => {
    const g = makeLamp();
    bake(g, []);
    return g.children.filter((m) => m.isMesh).map((m) => { m.geometry.userData.shared = true; return { geo: m.geometry, m: m.material }; });
  });
}

// ---------- landmarks
export function makeLandmark(L) {
  const g = new THREE.Group();
  g.position.set(L.x, L.y, L.z); g.rotation.y = L.yaw;
  const spin = [];
  const white = mat(0xf4efe6, { rough: 0.5 });
  const red = mat(0xd8352a, { rough: 0.45 });
  const steel = mat(0x9aa2ad, { metal: 0.8, rough: 0.35 });
  const dark = mat(0x2a2d33, { metal: 0.5, rough: 0.5 });
  const conc = mat(0xb8b4ac, { map: T.concrete.map, rough: 0.9 });
  if (L.type === 'tower') {
    for (let k = 0; k < 10; k++) {
      const y = k * 6, r0 = 3 - k * 0.27, r1 = 3 - (k + 1) * 0.27;
      const m = k % 2 ? white : red;
      for (let a = 0; a < 4; a++) {
        const ang = a * Math.PI / 2 + Math.PI / 4;
        const leg = add(g, CYL(0.12, 0.12, 6.05, 6), m, Math.cos(ang) * (r0 + r1) / 2, y + 3, Math.sin(ang) * (r0 + r1) / 2);
        leg.rotation.set(Math.sin(ang) * (r0 - r1) / 6, 0, -Math.cos(ang) * (r0 - r1) / 6);
        add(g, BOX(r0 * 1.42, 0.1, 0.1), m, 0, y + 0.1, 0, 0, ang + Math.PI / 4, 0);
        const br = add(g, BOX(0.08, 7, 0.08), m, Math.cos(ang) * r0 * 0.7, y + 3, Math.sin(ang) * r0 * 0.7);
        br.rotation.set(0, -ang, 0.6);
      }
    }
    add(g, CYL(0.15, 0.15, 10, 6), white, 0, 65, 0);
    const b = add(g, new THREE.SphereGeometry(0.6, 10, 8), mat(0xff2020, { emissive: 0xff2020, ei: 3 }), 0, 70, 0); b.name = 'spin';
    spin.push((t) => { b.visible = Math.sin(t * 4) > 0; });
    for (const y of [30, 48]) add(g, CYL(1.3, 1.3, 0.6, 16), white, 1.8, y, 0, 0, 0, Math.PI / 2);
    add(g, BOX(4, 3, 3), mat(0x8a8f98, { map: T.corrugated.map }), 6, 1.5, 0);
  } else if (L.type === 'rocket') {
    add(g, BOX(18, 3, 18), conc, 0, -1.5 + 1.5, 0);
    add(g, CYL(3.4, 3.4, 28, 24), white, 0, 3 + 14, 0);
    add(g, CYL(3.45, 3.45, 3, 24), red, 0, 3 + 20, 0);
    add(g, new THREE.ConeGeometry(3.4, 9, 24), red, 0, 3 + 32.5, 0);
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      const fin = add(g, BOX(0.4, 7, 4), red, Math.cos(a) * 4.2, 6.5, Math.sin(a) * 4.2);
      fin.rotation.y = -a;
    }
    add(g, CYL(2.5, 3.2, 3, 16), dark, 0, 3.5, 0);
    for (let y = 3; y < 36; y += 4) add(g, BOX(3, 0.3, 3), red, 8, y, 0);
    for (const dx of [-1.3, 1.3]) for (const dz of [-1.3, 1.3]) add(g, CYL(0.15, 0.15, 36, 6), red, 8 + dx, 21, dz);
    add(g, BOX(4, 0.3, 0.6), red, 5.2, 28, 0);
    const p = add(g, new THREE.ConeGeometry(2, 3, 16, 1, true), mat(0xffa040, { emissive: 0xff7a1a, ei: 2, opacity: 0.7 }), 0, 0.5, 0, Math.PI, 0, 0); p.name = 'spin';
    spin.push((t) => { p.scale.set(1, 0.6 + Math.sin(t * 20) * 0.15, 1); });
  } else if (L.type === 'saucer') {
    add(g, CYL(14, 14, 0.2, 32), mat(0x3a2a20, { rough: 1 }), 0, 0.05, 0);
    const s = new THREE.Group(); s.position.y = 2.2; s.rotation.set(0.35, 0, 0.12); g.add(s);
    const pts = []; for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI; pts.push(new THREE.Vector2(Math.sin(a) * 9, Math.cos(a) * 1.6)); }
    add(s, new THREE.LatheGeometry(pts, 40), mat(0xc8d0da, { metal: 0.9, rough: 0.2 }), 0, 0, 0);
    add(s, new THREE.SphereGeometry(3.4, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x7fffd0, { metal: 0.1, rough: 0.05, emissive: 0x2ec4b6, ei: 0.5, opacity: 0.7 }), 0, 1.3, 0);
    const lights = [];
    for (let k = 0; k < 14; k++) { const a = (k / 14) * Math.PI * 2; lights.push(spinName(add(s, new THREE.SphereGeometry(0.32, 8, 6), mat(0x9fffd0, { emissive: 0x40ffb0, ei: 2.5 }), Math.cos(a) * 8.2, 0.2, Math.sin(a) * 8.2))); }
    spin.push((t) => lights.forEach((l, k) => { l.visible = ((Math.floor(t * 6) + k) % 3) !== 0; }));
    for (let k = 0; k < 6; k++) add(g, new THREE.DodecahedronGeometry(1 + (k % 3) * 0.5), mat(0x6a5a4a, { flat: true }), Math.cos(k) * 10, 0.4, Math.sin(k * 1.3) * 10);
  } else if (L.type === 'arch') {
    const rockM = mat(0xc0683f, { map: T.concrete.map, rough: 1, flat: true });
    for (const x of [-13, 13]) add(g, jiggleBox(7, 26, 7, 11 + x), rockM, x, 11, 0);
    const span = add(g, jiggleBox(34, 6, 7.5, 7), rockM, 0, 25, 0);
    span.scale.set(1, 1, 1);
    add(g, jiggleBox(10, 4, 9, 3), mat(0xa85434, { flat: true }), 13, 1, 3);
  } else if (L.type === 'wrench') {
    const chrome = mat(0xe8ecf0, { metal: 1, rough: 0.15 });
    add(g, BOX(8, 3, 8), conc, 0, 0.5, 0);
    add(g, BOX(8.4, 0.4, 8.4), mat(0xffc23a, { metal: 0.5, rough: 0.4 }), 0, 2.2, 0);
    add(g, rboxG(2.6, 22, 1.2, 0.4), chrome, 0, 13.5, 0);
    const jaw = new THREE.Shape();
    jaw.absarc(0, 0, 4, 0, Math.PI * 2, false);
    const hole = new THREE.Path(); hole.moveTo(-1.4, 4.5); hole.lineTo(1.4, 4.5); hole.lineTo(1.4, -0.4); hole.absarc(0, -0.4, 1.4, 0, Math.PI, true); hole.closePath();
    jaw.holes.push(hole);
    const jg = new THREE.ExtrudeGeometry(jaw, { depth: 1.2, bevelEnabled: true, bevelSize: 0.2, bevelThickness: 0.2, curveSegments: 24 });
    jg.translate(0, 0, -0.6);
    add(g, jg, chrome, 0, 27, 0);
    const ring = new THREE.Shape(); ring.absarc(0, 0, 3, 0, Math.PI * 2, false);
    const rh = new THREE.Path(); for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI * 2 + Math.PI / 12; const r = k % 2 ? 1.9 : 1.6; if (k === 0) rh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else rh.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ring.holes.push(rh);
    const rgm = new THREE.ExtrudeGeometry(ring, { depth: 1.2, bevelEnabled: true, bevelSize: 0.2, bevelThickness: 0.2, curveSegments: 24 }); rgm.translate(0, 0, -0.6);
    add(g, rgm, chrome, 0, 3.3 + 0.5, 0);
    add(g, BOX(4, 1.2, 0.2), mat(0xffffff, { map: signTex('BIG WRENCH', '#1b1f2a', '#ffc23a') }), 0, 1.2, 4.1);
  } else if (L.type === 'ferris') {
    for (const x of [-3.5, 3.5]) for (const z of [-4, 4]) { const leg = add(g, CYL(0.35, 0.35, 19, 8), steel, x, 8.5, z / 2); leg.rotation.x = z > 0 ? -0.22 : 0.22; }
    add(g, CYL(0.5, 0.5, 8, 10), dark, 0, 17, 0, 0, 0, Math.PI / 2);
    const wheel = new THREE.Group(); wheel.name = 'spin'; wheel.position.y = 17; g.add(wheel);
    for (const x of [-2.8, 2.8]) { const r = add(wheel, new THREE.TorusGeometry(13, 0.3, 8, 48), white, x, 0, 0); r.rotation.y = Math.PI / 2; }
    const cols = [0xff4a3d, 0xffc23a, 0x2ec4b6, 0x3a7be8, 0xbf73ff, 0xff7a1a];
    const cars = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      for (const x of [-2.8, 2.8]) { const sp = add(wheel, BOX(0.15, 13, 0.15), steel, x, Math.sin(a) * 6.5, Math.cos(a) * 6.5); sp.rotation.x = -a; }
      const car = new THREE.Group(); car.name = 'spin'; car.position.set(0, Math.sin(a) * 13, Math.cos(a) * 13); wheel.add(car);
      add(car, rboxG(3, 1.8, 2, 0.3), mat(cols[k % 6], { rough: 0.4 }), 0, -1.6, 0);
      add(car, BOX(0.1, 1.2, 0.1), steel, 0, -0.5, 0);
      cars.push(car);
    }
    const bulbs = new THREE.Mesh(new THREE.TorusGeometry(13.3, 0.12, 6, 64), mat(0xffe7a8, { emissive: 0xffc860, ei: 1.8 })); bulbs.rotation.y = Math.PI / 2; wheel.add(bulbs);
    spin.push((t) => { wheel.rotation.x = t * 0.12; for (const c of cars) c.rotation.x = -wheel.rotation.x; });
    add(g, BOX(10, 0.6, 12), conc, 0, 0.3, 0);
  } else if (L.type === 'windfarm') {
    for (let k = 0; k < 4; k++) {
      const [px, py, pz] = [L[`t${k}`][0], L[`t${k}`][2], L[`t${k}`][1]];
      const t = new THREE.Group();
      // turbines are positioned in world space; undo the group transform
      const local = new THREE.Vector3(px - L.x, py - L.y, pz - L.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), -L.yaw);
      t.position.copy(local); g.add(t);
      add(t, CYL(0.7, 1.3, 32, 12), white, 0, 16, 0);
      add(t, rboxG(1.6, 1.6, 4, 0.4), white, 0, 32.4, 0.6);
      const rotor = new THREE.Group(); rotor.name = 'spin'; rotor.position.set(0, 32.4, 2.8); t.add(rotor);
      add(rotor, new THREE.SphereGeometry(0.8, 12, 8), white, 0, 0, 0);
      for (let bl = 0; bl < 3; bl++) { const blade = add(rotor, BOX(0.9, 14, 0.25), white, 0, 7, 0); const piv = new THREE.Group(); piv.rotation.z = (bl / 3) * Math.PI * 2; rotor.add(piv); piv.add(blade); }
      add(t, BOX(1.7, 0.3, 0.1), red, 0, 31, 2.65);
      const ph = k * 1.3;
      spin.push((tt) => { rotor.rotation.z = tt * 1.4 + ph; });
    }
    const barn = new THREE.Group(); barn.position.set(0, 0, -16); g.add(barn);
    add(barn, BOX(10, 6, 8), mat(0xb83a2a, { map: T.wood.map }), 0, 3, 0);
    add(barn, BOX(11, 0.4, 9), white, 0, 6.2, 0);
  } else if (L.type === 'dino') {
    const bone = mat(0xf0e6d2, { rough: 0.6 });
    for (let k = 0; k < 14; k++) {
      const z = -9 + k * 1.4, y = 6 + Math.sin(k / 13 * Math.PI) * 2 - (k > 10 ? (k - 10) * 0.8 : 0);
      add(g, new THREE.SphereGeometry(0.5, 8, 6), bone, 0, y, z);
      if (k > 2 && k < 10) { const r = add(g, new THREE.TorusGeometry(1.8, 0.16, 6, 16, Math.PI), bone, 0, y - 1.6, z); r.rotation.set(0, Math.PI / 2, Math.PI); }
    }
    add(g, new THREE.SphereGeometry(1.4, 10, 8), bone, 0, 7, 11).scale.set(0.9, 0.8, 1.6);
    for (const [z, x] of [[-3, -1.6], [-3, 1.6], [4, -1.6], [4, 1.6]]) add(g, CYL(0.35, 0.25, 6, 8), bone, x, 3, z);
    add(g, BOX(4, 0.6, 1.2), mat(0xffffff, { map: signTex('DINO BONES', '#3a2a20', '#f0e6d2') }), 4, 1.2, 0, 0, -Math.PI / 2, 0);
  }
  bake(g, ['spin']);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData.animate = (t) => { for (const f of spin) f(t); };
  return g;
}
function spinName(o) { o.name = 'spin'; return o; }
function jiggleBox(w, h, d, seed) {
  return once(`jb${w},${h},${d},${seed}`, () => jiggle(new THREE.BoxGeometry(w, h, d, 3, 6, 3), Math.min(w, d) * 0.18, seed));
}

// ---------- start banner
export function makeStartArch(hw) {
  const g = new THREE.Group();
  const red = mat(0xd8352a, { rough: 0.45 });
  for (const x of [-hw - 1.2, hw + 1.2]) add(g, CYL(0.4, 0.5, 8, 12), red, x, 4, 0);
  const tex = once('startban', () => canvasTex(1024, 128, (c, w, h) => {
    for (let i = 0; i < 64; i++) for (let j = 0; j < 2; j++) { c.fillStyle = (i + j) % 2 ? '#111' : '#eee'; c.fillRect(i * 16, j * 16, 16, 16); c.fillRect(i * 16, h - 32 + j * 16, 16, 16); }
    c.fillStyle = '#ff7a1a'; c.fillRect(0, 32, w, h - 64);
    c.fillStyle = '#1b1f2a'; c.font = '54px Bungee, Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('THE OPEN ROAD', w / 2, h / 2 + 2);
  }));
  const bm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  add(g, BOX(hw * 2 + 3.2, 1.6, 0.3), [red, red, red, red, bm, bm], 0, 7.6, 0);
  return g;
}

// ---------- traffic
const CAR_COLS = [0xd8352a, 0x2e6be0, 0xf4efe6, 0x2a2d33, 0xffc23a, 0x2ec4b6, 0x7a8a9a, 0x5a8a3a];
export function makeTrafficCar(seed) {
  const g = new THREE.Group();
  const truck = seed % 5 === 0;
  const paint = mat(CAR_COLS[seed % CAR_COLS.length], { metal: 0.5, rough: 0.3, clear: 1 });
  const glass = mat(0x1d2a38, { metal: 0.5, rough: 0.1 });
  const tyre = mat(0x1c1c1f, { rough: 0.9 });
  const rim = mat(0xc0c6cf, { metal: 0.9, rough: 0.3 });
  const head = mat(0xfff6d8, { emissive: 0xfff2c0, ei: 1.2 });
  const tail = mat(0xff3020, { emissive: 0xff2010, ei: 1.2 });
  const L = truck ? 7 : 4.4;
  if (truck) {
    add(g, rboxG(2.3, 1.6, 2.4, 0.2), paint, 0, 1.6, 2.2);
    add(g, rboxG(2.25, 0.8, 2.2, 0.15), glass, 0, 2.1, 2.4);
    add(g, rboxG(2.5, 2.8, 4.4, 0.1), mat(0xe8e4dc, { map: T.corrugated.map, metal: 0.3 }), 0, 2.2, -1.3);
  } else {
    add(g, rboxG(1.9, 0.75, 4.4, 0.28), paint, 0, 0.8, 0);
    add(g, rboxG(1.7, 0.62, 2.3, 0.28), paint, 0, 1.38, -0.3);
    add(g, rboxG(1.72, 0.48, 2.1, 0.22), glass, 0, 1.4, -0.3);
  }
  const wz = truck ? [2.4, -2.6] : [1.35, -1.35];
  for (const z of wz) for (const x of [-0.95, 0.95]) {
    add(g, CYL(0.38, 0.38, 0.3, 14), tyre, x * (truck ? 1.15 : 1), 0.38, z, 0, 0, Math.PI / 2);
    add(g, CYL(0.22, 0.22, 0.32, 10), rim, x * (truck ? 1.15 : 1), 0.38, z, 0, 0, Math.PI / 2);
  }
  for (const x of [-0.65, 0.65]) {
    add(g, BOX(0.4, 0.18, 0.05), head, x, truck ? 1.1 : 0.85, L / 2 + (truck ? 0.95 : 0) - 0.02);
    add(g, BOX(0.4, 0.18, 0.05), tail, x, truck ? 0.9 : 0.85, -L / 2 - (truck ? 0.55 : 0) + 0.02);
  }
  g.userData.len = truck ? 8 : 4.4;
  g.userData.width = truck ? 2.5 : 1.95;
  g.userData.height = truck ? 3.6 : 1.7;
  return g;
}

// ---------- pickups
export const boltGeometry = () => once('boltgeo', () => {
  const head = new THREE.CylinderGeometry(0.5, 0.5, 0.22, 6);
  head.rotateX(Math.PI / 2);
  const ring = new THREE.TorusGeometry(0.24, 0.07, 6, 12);
  return mergeGeometries([head.toNonIndexed(), ring.toNonIndexed().translate(0, 0, 0.13), ring.toNonIndexed().translate(0, 0, -0.13)].map((x) => { x.deleteAttribute('uv'); return x; }));
});
export const boltMaterial = () => once('boltmat', () => new THREE.MeshStandardMaterial({ color: 0xffc23a, metalness: 0.9, roughness: 0.25, emissive: 0x7a5000, emissiveIntensity: 0.6 }));
export function makeFuelPickup() {
  const g = new THREE.Group();
  add(g, rboxG(0.8, 1, 0.45, 0.08), mat(0xd8352a, { rough: 0.4, clear: 0.6 }), 0, 0, 0);
  add(g, BOX(0.2, 0.25, 0.2), mat(0x2a2d33), 0.22, 0.6, 0);
  add(g, BOX(0.5, 0.1, 0.1), mat(0x2a2d33), -0.1, 0.55, 0);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 32), new THREE.MeshBasicMaterial({ color: 0x2ec4b6, transparent: true, opacity: 0.7 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.9; g.add(ring);
  return g;
}
