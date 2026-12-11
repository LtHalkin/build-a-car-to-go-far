import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { ITEMS, RARITIES } from './data.js';
import { T, buildTextures } from './textures.js';

export { T };
export function initTextures() {
  if (!T.wood) buildTextures();
}

// ---------- environment maps (one per renderer / GL context) ----------
const envCache = new WeakMap();
export function envFor(renderer) {
  if (!envCache.has(renderer)) {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    envCache.set(renderer, env);
  }
  return envCache.get(renderer);
}

// ---------- matte scenery ----------
// Rough, non-metal surfaces (ground, walls, signs, fences) look almost the same with Lambert
// shading as with the full physical model, and Lambert is far cheaper per pixel. What Lambert
// lacks is the soft light from the environment map, so it is added back: the room environment's
// diffuse light was measured along the six axes and is applied as albedo × E(world normal),
// which is exact on those axes and smooth in between.
const ENV_LIN = 'vec3(0.0855, 0.4655, 0.464)', ENV_SQ = 'vec3(0.7215, 1.1665, 1.025)';
const matteCache = new WeakMap(); // source material -> Map(envIntensity -> matte twin)
export function isMatte(m) {
  return !!m && m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !m.userData.pbr && m.metalness <= 0.2 && m.roughness >= 0.55 && !m.envMap;
}
export function matte(m, envIntensity) {
  if (!isMatte(m)) return m;
  if (!matteCache.has(m)) matteCache.set(m, new Map());
  const twins = matteCache.get(m);
  if (!twins.has(envIntensity)) {
    const l = new THREE.MeshLambertMaterial({
      color: m.color.clone().multiplyScalar(1 - m.metalness), map: m.map, normalMap: m.normalMap, normalScale: m.normalScale.clone(),
      emissive: m.emissive.clone(), emissiveIntensity: m.emissiveIntensity, emissiveMap: m.emissiveMap,
      vertexColors: m.vertexColors, flatShading: m.flatShading, side: m.side, transparent: m.transparent, opacity: m.opacity,
      alphaTest: m.alphaTest, depthWrite: m.depthWrite, fog: m.fog, polygonOffset: m.polygonOffset,
      polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits,
    });
    const ei = (envIntensity * 0.95).toFixed(4);
    l.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 wn = inverseTransformDirection( normal, viewMatrix );
          reflectedLight.indirectDiffuse += diffuseColor.rgb * ( dot( ${ENV_LIN}, wn ) + dot( ${ENV_SQ}, wn * wn ) ) * ${ei}; }`);
    };
    l.customProgramCacheKey = () => 'matte' + ei;
    twins.set(envIntensity, l);
  }
  return twins.get(envIntensity);
}
// swap every eligible material under `root` for its matte twin
export function matteify(root, envIntensity) {
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => matte(m, envIntensity)) : matte(o.material, envIntensity);
  });
}

// ---------- materials ----------
const matCache = new Map();
export function mat(color, o = {}) {
  const k = JSON.stringify([color, o.map ? o.map.uuid : 0, o.normalMap ? o.normalMap.uuid : 0, o.metal || 0, o.rough ?? 0.7, o.emissive || 0, o.ei || 0, o.clear || 0, o.flat || 0, o.opacity ?? 1, o.side || 0, o.ns || 1]);
  if (!matCache.has(k)) {
    const P = o.clear ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const m = new P({
      color, map: o.map || null, normalMap: o.normalMap || null, metalness: o.metal || 0, roughness: o.rough ?? 0.7,
      emissive: o.emissive || 0, emissiveIntensity: o.emissive ? (o.ei || 0.9) : 0, flatShading: !!o.flat,
      transparent: (o.opacity ?? 1) < 1, opacity: o.opacity ?? 1, side: o.side || THREE.FrontSide,
    });
    if (o.normalMap) m.normalScale.set(o.ns || 1, o.ns || 1);
    if (o.clear) { m.clearcoat = o.clear; m.clearcoatRoughness = 0.15; }
    matCache.set(k, m);
  }
  return matCache.get(k);
}
const M = {};
function initMats() {
  if (M.chrome) return;
  M.chrome = mat(0xe8ecf0, { metal: 1, rough: 0.12 });
  M.steel = mat(0x9aa2ad, { metal: 0.85, rough: 0.35 });
  M.dark = mat(0x2a2d33, { metal: 0.6, rough: 0.45 });
  M.black = mat(0x15161a, { metal: 0.3, rough: 0.6 });
  M.rubber = mat(0x1c1c1f, { rough: 0.92 });
  M.gunmetal = mat(0x4a4f58, { metal: 0.8, rough: 0.35 });
  M.brass = mat(0xd8a84a, { metal: 1, rough: 0.25 });
  M.gold = mat(0xffc23a, { metal: 1, rough: 0.2 });
  M.white = mat(0xf4efe6, { rough: 0.5 });
  M.red = mat(0xd8352a, { rough: 0.45 });
  M.glowOrange = mat(0xffa040, { emissive: 0xff7a1a, ei: 2.2, rough: 0.5 });
  M.glowTeal = mat(0x7ff6ee, { emissive: 0x2ec4b6, ei: 1.8, rough: 0.3 });
}

// ---------- geometry helpers ----------
const gcache = new Map();
const cached = (k, f) => { if (!gcache.has(k)) { const v = f(); if (v && v.isBufferGeometry) v.userData.shared = true; gcache.set(k, v); } return gcache.get(k); };
export const rboxG = (w, h, d, r = 0.05, s = 2) => cached(`rb${w},${h},${d},${r},${s}`, () => new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2.01, h / 2.01, d / 2.01)));
const boxG = (w, h, d) => cached(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cylG = (rt, rb, h, s = 16, open = false) => cached(`c${rt},${rb},${h},${s},${open}`, () => new THREE.CylinderGeometry(rt, rb, h, s, 1, open));
const torG = (r, t, rs = 8, ts = 20) => cached(`t${r},${t},${rs},${ts}`, () => new THREE.TorusGeometry(r, t, rs, ts));
const sphG = (r, ws = 16, hs = 10) => cached(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));

function mesh(g, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  return o;
}
const rb = (parent, w, h, d, m, x, y, z, r = 0.04) => parent.add(mesh(rboxG(w, h, d, r), m, x, y, z));
const bx = (parent, w, h, d, m, x, y, z, rx = 0, ry = 0, rz = 0) => parent.add(mesh(boxG(w, h, d), m, x, y, z, rx, ry, rz));
// cylinder along an axis: 'x' | 'y' | 'z'
function cy(parent, r, h, m, x, y, z, axis = 'y', seg = 18, r2) {
  const o = mesh(cylG(r, r2 ?? r, h, seg), m, x, y, z);
  if (axis === 'x') o.rotation.z = Math.PI / 2;
  if (axis === 'z') o.rotation.x = Math.PI / 2;
  parent.add(o);
  return o;
}
function tube(parent, pts, r, m, seg = 24) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  parent.add(new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 8, false), m));
}

function boxProjectUV(g) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i) + 0.5, p.getY(i) + 0.5);
    else if (ay >= az) uv.setXY(i, p.getX(i) + 0.5, p.getZ(i) + 0.5);
    else uv.setXY(i, p.getX(i) + 0.5, p.getY(i) + 0.5);
  }
  uv.needsUpdate = true;
  return g;
}
function wedgeGeometry() {
  const b = 0.045, a = 0.5 - b;
  const s = new THREE.Shape();
  s.moveTo(-a, -a); s.lineTo(a, -a); s.lineTo(-a, a); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1 - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(1 - 2 * b) / 2);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return boxProjectUV(g);
}
const frameGeo = {};
function initFrameGeo() {
  frameGeo.cube = new RoundedBoxGeometry(1, 1, 1, 3, 0.06);
  frameGeo.slab = new RoundedBoxGeometry(1, 0.5, 1, 3, 0.05).translate(0, -0.25, 0);
  frameGeo.wedge = wedgeGeometry();
}

// ---------- baking: merge static meshes by material ----------
const _m = new THREE.Matrix4();
function prepGeo(g) {
  let ng = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv'].includes(k)) ng.deleteAttribute(k);
  if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
  if (!ng.attributes.normal) ng.computeVertexNormals();
  ng.clearGroups();
  return ng;
}
// Plain-coloured materials can share one draw call: the colour moves into the vertices and
// every such mesh with the same finish merges into a single batch.
// With { pbr: true } the roughness and metalness move into the vertices too, so plain parts of
// every finish (chrome, rubber, paint...) share one draw call: used for cars, which are made of
// dozens of small pieces in many finishes.
const vcMats = new Map();
function plainKey(m, pbr) {
  if (!m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.map || m.normalMap || m.vertexColors || m.transparent || m.alphaTest) return null;
  if (m.emissiveIntensity > 0 && (m.emissive.r || m.emissive.g || m.emissive.b)) return null;
  if (m.roughnessMap || m.metalnessMap || m.envMap) return null;
  if (pbr) return `pbr|${m.flatShading ? 1 : 0}|${m.side}`;
  return `${m.roughness.toFixed(2)}|${m.metalness.toFixed(2)}|${m.flatShading ? 1 : 0}|${m.side}`;
}
function vcMaterial(k, m, pbr) {
  if (!vcMats.has(k)) {
    const v = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: m.roughness, metalness: m.metalness, flatShading: m.flatShading, side: m.side });
    if (pbr) {
      v.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 pbr;\nvarying vec2 vPbr;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPbr.x;')
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;');
      };
      v.customProgramCacheKey = () => 'pbrv';
      v.userData.pbr = true;
    }
    vcMats.set(k, v);
  }
  return vcMats.get(k);
}
// Merge every mesh under `node` (excluding subtrees whose name is in `skip`) into one mesh per material.
// With { vcol: true }, plain-coloured materials are merged further by finish (see above).
export function bake(node, skip = ['wheel', 'flame', 'spin', 'glow'], opts = {}) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const buckets = new Map();
  const remove = [];
  const walk = (o) => {
    for (const ch of o.children) {
      if (skip.includes(ch.name) || !ch.visible) continue; // hidden things stay as they are
      if (ch.isMesh && !ch.isInstancedMesh && !Array.isArray(ch.material) && ch.children.length === 0) {
        const g = prepGeo(ch.geometry);
        _m.multiplyMatrices(inv, ch.matrixWorld);
        g.applyMatrix4(_m);
        const pk = opts.vcol || opts.pbr ? plainKey(ch.material, opts.pbr) : null;
        let k = ch.material.uuid, m = ch.material;
        if (pk) {
          k = 'vc:' + pk; m = vcMaterial(pk, ch.material, opts.pbr);
          const c = ch.material.color, n = g.attributes.position.count, a = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
          g.setAttribute('color', new THREE.BufferAttribute(a, 3));
          if (opts.pbr) {
            const r = ch.material.roughness, mt = ch.material.metalness, b = new Float32Array(n * 2);
            for (let i = 0; i < n; i++) { b[i * 2] = r; b[i * 2 + 1] = mt; }
            g.setAttribute('pbr', new THREE.BufferAttribute(b, 2));
          }
        }
        if (!buckets.has(k)) buckets.set(k, { m, list: [] });
        buckets.get(k).list.push(g);
        remove.push(ch);
      } else walk(ch);
    }
  };
  walk(node);
  for (const o of remove) o.parent.remove(o);
  // drop now-empty helper groups
  const prune = (o) => { for (const ch of [...o.children]) { prune(ch); if (!ch.isMesh && ch.children.length === 0 && !skip.includes(ch.name)) o.remove(ch); } };
  prune(node);
  for (const { m, list } of buckets.values()) {
    const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
    const mm = new THREE.Mesh(merged, m);
    mm.castShadow = true; mm.receiveShadow = true;
    node.add(mm);
  }
  // bake each kept subtree into itself (nested kept subtrees are handled recursively)
  const targets = [];
  const find = (o) => { for (const ch of o.children) { if (skip.includes(ch.name)) targets.push(ch); else find(ch); } };
  find(node);
  for (const t of targets) bake(t, skip, opts);
  return node;
}
// One position-only mesh that casts every static shadow under `root`, drawn only by the shadow
// camera (it lives on `layer`). The scenery itself stops casting, so the shadow pass costs one
// draw call per face-culling mode instead of one per material.
export function shadowProxy(root, layer) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const sides = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.castShadow || !o.visible || Array.isArray(o.material)) return;
    const m = o.material;
    if (m.transparent || m.alphaTest > 0 || m.alphaMap || o.customDepthMaterial) return;
    let g = new THREE.BufferGeometry().setAttribute('position', o.geometry.attributes.position.clone());
    if (o.geometry.index) g.setIndex(o.geometry.index.clone());
    g = g.toNonIndexed();
    _m.multiplyMatrices(inv, o.matrixWorld);
    g.applyMatrix4(_m);
    if (!sides.has(m.side)) sides.set(m.side, []);
    sides.get(m.side).push(g);
    o.castShadow = false;
  });
  const out = new THREE.Group();
  out.name = 'shadowProxy';
  for (const [side, list] of sides) {
    const mesh = new THREE.Mesh(mergeGeometries(list, false), new THREE.MeshBasicMaterial({ side }));
    mesh.castShadow = true; mesh.receiveShadow = false; mesh.layers.set(layer);
    mesh.geometry.userData.merged = true;
    out.add(mesh);
  }
  root.add(out);
  return out;
}

// ---------- parts ----------
function frameMat(d, color) {
  const t = T[d.tex];
  const o = { map: t.map, normalMap: t.normalMap };
  if (d.mat === 'pine') return mat(color ?? d.color, { ...o, rough: 0.78, ns: 1.2 });
  if (d.mat === 'iron') return mat(color ?? d.color, { ...o, metal: 0.55, rough: 0.6, ns: 1.3 });
  if (d.mat === 'alu') return mat(color ?? d.color, { ...o, metal: 0.85, rough: 0.32, ns: 1 });
  return mat(color ?? d.color, { ...o, metal: 0.35, rough: 0.35, clear: 1, ns: 0.6 });
}

const treadMats = new Map();
function treadMatFor(rep) {
  if (!treadMats.has(rep)) {
    const t = T.tread.map.clone(); t.repeat.set(rep, 1); t.needsUpdate = true;
    const n = T.tread.normalMap.clone(); n.repeat.set(rep, 1); n.needsUpdate = true;
    treadMats.set(rep, mat(0x2e2e31, { map: t, normalMap: n, rough: 0.9, ns: 1.5 }));
  }
  return treadMats.get(rep);
}
function buildWheel(d) {
  const root = new THREE.Group();
  const wheel = new THREE.Group(); wheel.name = 'wheel';
  const spin = new THREE.Group(); spin.name = 'spin';
  const r = d.r, w = Math.min(0.85, 0.34 + r * 0.42), ri = r * 0.64;
  const treadMat = treadMatFor(Math.max(2, Math.round(r * 6)));
  const lathe = (pts, m) => {
    const g = new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 32);
    g.rotateZ(-Math.PI / 2);
    spin.add(new THREE.Mesh(g, m));
  };
  // sidewalls and tread band
  lathe([[ri, -w / 2], [r * 0.9, -w / 2], [r * 0.97, -w * 0.46], [r, -w * 0.38]], M.rubber);
  lathe([[r, -w * 0.38], [r * 1.005, 0], [r, w * 0.38]], treadMat);
  lathe([[r, w * 0.38], [r * 0.97, w * 0.46], [r * 0.9, w / 2], [ri, w / 2]], M.rubber);
  // lugs for off-road tyres
  if (d.id === 'knobby' || d.id === 'monster' || d.id === 'dune') {
    const n = d.id === 'dune' ? 12 : Math.round(16 + r * 6);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const piv = new THREE.Group(); piv.rotation.x = a;
      if (d.id === 'dune') bx(piv, w * 0.95, r * 0.14, 0.06, M.rubber, 0, r + 0.05, 0);
      else {
        bx(piv, w * 0.34, r * 0.08, r * 0.16, M.rubber, -w * 0.25 + (i % 2) * 0.06, r + 0.025, 0);
        bx(piv, w * 0.34, r * 0.08, r * 0.16, M.rubber, w * 0.25 - (i % 2) * 0.06, r + 0.025, 0);
      }
      spin.add(piv);
    }
  }
  // rim
  const hubM = mat(d.hub, { metal: d.id === 'caster' ? 0.1 : 0.8, rough: d.id === 'caster' ? 0.4 : 0.25 });
  cy(spin, ri, w * 0.82, M.gunmetal, 0, 0, 0, 'x', 24);
  const spokes = { caster: 0, street: 5, dune: 8, knobby: 6, slick: 10, monster: 6 }[d.id];
  for (const s of [-1, 1]) {
    const face = new THREE.Mesh(cylG(ri * 0.98, ri * 0.98, 0.03, 24), M.dark);
    face.rotation.z = Math.PI / 2; face.position.x = s * w * 0.28;
    spin.add(face);
    const lip = new THREE.Mesh(torG(ri * 0.98, 0.025, 6, 28), M.chrome);
    lip.rotation.y = Math.PI / 2; lip.position.x = s * w * 0.4; spin.add(lip);
    const ox = s * w * 0.33;
    if (spokes) {
      for (let i = 0; i < spokes; i++) {
        const piv = new THREE.Group(); piv.rotation.x = (i / spokes) * Math.PI * 2 + (s > 0 ? 0 : 0.3); piv.position.x = ox;
        const sw = d.id === 'slick' ? 0.035 : d.id === 'monster' ? 0.12 : 0.07;
        bx(piv, 0.05, ri * 0.72, sw * (r / 0.5), hubM, 0, ri * 0.48, 0);
        spin.add(piv);
      }
      const ring = new THREE.Mesh(torG(ri * 0.86, 0.02, 6, 28), hubM); ring.rotation.y = Math.PI / 2; ring.position.x = ox; spin.add(ring);
    } else {
      cy(spin, ri * 0.7, 0.06, hubM, ox, 0, 0, 'x', 20);
    }
    if (d.id === 'knobby' || d.id === 'monster') { // beadlock bolts
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        cy(spin, 0.022, 0.05, M.chrome, ox + s * 0.04, Math.cos(a) * ri * 0.9, Math.sin(a) * ri * 0.9, 'x', 6);
      }
    }
    cy(spin, ri * 0.26, 0.1, M.chrome, ox + s * 0.02, 0, 0, 'x', 14);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      cy(spin, 0.022, 0.06, M.black, ox + s * 0.06, Math.cos(a) * ri * 0.17, Math.sin(a) * ri * 0.17, 'x', 6);
    }
  }
  // brake disc spins, caliper does not
  cy(spin, ri * 0.72, 0.03, M.steel, -0.02, 0, 0, 'x', 24);
  wheel.add(spin);
  const caliper = mat(d.id === 'slick' ? 0xffc23a : 0xe8463a, { metal: 0.3, rough: 0.35 });
  rb(wheel, 0.1, ri * 0.4, ri * 0.28, caliper, -0.02, ri * 0.5, -ri * 0.25, 0.03);
  root.add(wheel);
  // axle stub towards the frame
  cy(root, 0.07, 1, M.gunmetal, 0, 0, 0, 'x', 10);
  root.userData.wheel = { r };
  return root;
}

function finStack(parent, x, y, z, r, h, n, m, axis = 'y') {
  for (let i = 0; i < n; i++) {
    const t = -h / 2 + (i / (n - 1)) * h;
    const p = axis === 'y' ? [x, y + t, z] : axis === 'x' ? [x + t, y, z] : [x, y, z + t];
    cy(parent, r, 0.018, M.steel, p[0], p[1], p[2], axis, 16);
  }
  cy(parent, r * 0.7, h, M.gunmetal, x, y, z, axis, 14);
}

function buildEngine(d) {
  const root = new THREE.Group();
  const rar = RARITIES.find((r) => r.id === d.rarity);
  const ri = RARITIES.indexOf(rar);
  const rc = new THREE.Color(rar.color).getHex();
  const body = mat(d.color, { metal: 0.55, rough: 0.4 });
  const cover = mat(rc, { metal: 0.6, rough: 0.25, emissive: ri >= 3 ? rc : 0, ei: ri >= 4 ? 0.6 : 0.3 });
  const trim = ri >= 4 ? M.gold : ri >= 2 ? M.chrome : M.steel;
  // mounting plate
  rb(root, 0.9, 0.08, 0.9, M.dark, 0, -0.46, 0, 0.03);
  for (const [x, z] of [[-0.38, -0.38], [0.38, -0.38], [-0.38, 0.38], [0.38, 0.38]]) cy(root, 0.035, 0.05, M.chrome, x, -0.4, z, 'y', 8);
  switch (d.type) {
    case 'mower': {
      rb(root, 0.58, 0.3, 0.62, body, 0, -0.26, 0.02, 0.06);
      finStack(root, 0.05, 0.07, 0.05, 0.2, 0.32, 8, M.steel);
      rb(root, 0.24, 0.1, 0.24, cover, 0.05, 0.28, 0.05, 0.04);
      cy(root, 0.2, 0.1, M.red, -0.2, -0.1, -0.33, 'z', 20); // pull starter
      bx(root, 0.12, 0.03, 0.03, M.black, -0.2, -0.1, -0.4);
      rb(root, 0.2, 0.16, 0.3, M.gunmetal, 0.3, -0.05, -0.18, 0.05); // muffler
      cy(root, 0.11, 0.08, M.chrome, -0.2, 0.15, 0.25, 'y', 14); // air filter
      break;
    }
    case 'twin': {
      rb(root, 0.5, 0.34, 0.6, body, 0, -0.24, 0, 0.06);
      for (const s of [-1, 1]) {
        const g = new THREE.Group(); g.position.set(s * 0.16, 0.02, 0); g.rotation.z = -s * 0.55;
        finStack(g, 0, 0.12, 0, 0.15, 0.3, 7, M.steel);
        rb(g, 0.24, 0.08, 0.24, cover, 0, 0.33, 0, 0.04);
        root.add(g);
      }
      cy(root, 0.09, 0.14, M.chrome, 0, 0.12, 0.3, 'z', 14);
      tube(root, [[0.3, 0.05, 0], [0.38, -0.1, -0.2], [0.34, -0.2, -0.45]], 0.035, M.chrome);
      break;
    }
    case 'four':
    case 'boxer': {
      const flat = d.type === 'boxer';
      rb(root, flat ? 0.5 : 0.56, 0.42, 0.84, body, 0, -0.2, 0, 0.06);
      rb(root, 0.5, 0.08, 0.8, M.dark, 0, -0.4, 0, 0.03); // sump
      if (flat) {
        for (const s of [-1, 1]) {
          rb(root, 0.2, 0.3, 0.78, body, s * 0.34, -0.12, 0, 0.05);
          rb(root, 0.08, 0.26, 0.74, cover, s * 0.45, -0.12, 0, 0.03);
          for (let i = 0; i < 3; i++) tube(root, [[s * 0.47, -0.2, -0.24 + i * 0.24], [s * 0.42, -0.36, -0.2 + i * 0.2], [s * 0.2, -0.42, -0.3]], 0.025, M.chrome, 12);
        }
        rb(root, 0.36, 0.16, 0.42, M.gunmetal, 0, 0.1, 0, 0.05);
        cy(root, 0.14, 0.1, trim, 0, 0.24, 0, 'y', 20);
      } else {
        rb(root, 0.44, 0.16, 0.82, body, 0, 0.08, 0, 0.05);
        rb(root, 0.4, 0.1, 0.78, cover, 0, 0.2, 0, 0.05);
        for (let i = 0; i < 4; i++) {
          const z = -0.3 + i * 0.2;
          cy(root, 0.02, 0.1, M.black, 0, 0.28, z, 'y', 6);
          tube(root, [[-0.22, 0.06, z], [-0.34, 0.05, z], [-0.36, 0.2, z * 0.6], [-0.3, 0.3, 0]], 0.03, M.gunmetal, 12); // intake runners
          tube(root, [[0.22, 0.02, z], [0.34, -0.04, z], [0.38, -0.2, z * 0.4], [0.36, -0.36, -0.36]], 0.03, M.chrome, 12); // headers
        }
        cy(root, 0.13, 0.12, trim, -0.3, 0.34, 0, 'y', 20);
      }
      break;
    }
    case 'v8':
    case 'v12': {
      const n = d.type === 'v8' ? 4 : 6;
      rb(root, 0.46, 0.4, 0.84, body, 0, -0.22, 0, 0.06);
      rb(root, 0.42, 0.08, 0.8, M.dark, 0, -0.42, 0, 0.03);
      for (const s of [-1, 1]) {
        const bank = new THREE.Group(); bank.position.set(s * 0.17, 0.02, 0); bank.rotation.z = -s * 0.62;
        rb(bank, 0.22, 0.28, 0.82, body, 0, 0.05, 0, 0.05);
        rb(bank, 0.2, 0.08, 0.78, cover, 0, 0.22, 0, 0.04);
        for (let i = 0; i < n; i++) cy(bank, 0.018, 0.08, M.black, 0, 0.28, -0.32 + i * (0.64 / (n - 1)), 'y', 6);
        root.add(bank);
        for (let i = 0; i < n; i++) {
          const z = -0.32 + i * (0.64 / (n - 1));
          tube(root, [[s * 0.33, -0.04, z], [s * 0.43, -0.12, z], [s * 0.45, -0.3, z * 0.5], [s * 0.42, -0.4, -0.38]], 0.024, M.chrome, 10);
        }
      }
      if (d.type === 'v8') { // supercharger blower + scoop
        rb(root, 0.3, 0.2, 0.56, trim, 0, 0.3, 0, 0.06);
        for (let i = 0; i < 6; i++) bx(root, 0.32, 0.02, 0.02, M.gunmetal, 0, 0.3, -0.22 + i * 0.09);
        rb(root, 0.26, 0.16, 0.28, cover, 0, 0.46, -0.02, 0.05);
        bx(root, 0.22, 0.1, 0.02, M.black, 0, 0.48, 0.13);
        cy(root, 0.08, 0.04, M.chrome, 0, 0.3, 0.33, 'z', 16);
      } else { // twin turbos + plenum
        rb(root, 0.24, 0.12, 0.7, cover, 0, 0.3, 0, 0.05);
        for (const s of [-1, 1]) {
          const t = new THREE.Mesh(torG(0.09, 0.05, 8, 16), M.steel); t.position.set(s * 0.33, 0.24, -0.3); t.rotation.y = Math.PI / 2; root.add(t);
          cy(root, 0.07, 0.12, M.chrome, s * 0.33, 0.24, -0.38, 'x', 14);
          tube(root, [[s * 0.33, 0.28, -0.22], [s * 0.25, 0.36, 0], [s * 0.1, 0.34, 0.2]], 0.035, M.gunmetal, 10);
        }
      }
      break;
    }
    case 'rotor': {
      cy(root, 0.36, 0.86, M.chrome, 0, -0.06, 0, 'z', 28);
      for (let i = 0; i < 5; i++) {
        const r = new THREE.Mesh(torG(0.37, 0.02, 6, 28), i === 2 ? cover : M.gunmetal); r.position.set(0, -0.06, -0.36 + i * 0.18); root.add(r);
      }
      cy(root, 0.3, 0.06, M.black, 0, -0.06, 0.42, 'z', 28);
      for (let i = 0; i < 14; i++) {
        const piv = new THREE.Group(); piv.position.set(0, -0.06, 0.43); piv.rotation.z = (i / 14) * Math.PI * 2;
        bx(piv, 0.04, 0.26, 0.015, M.steel, 0, 0.14, 0, 0, 0.5, 0);
        root.add(piv);
      }
      cy(root, 0.08, 0.1, M.chrome, 0, -0.06, 0.45, 'z', 14, 0.02);
      const glow = new THREE.Mesh(cylG(0.26, 0.18, 0.12, 24), mat(0xffb060, { emissive: 0xff6a10, ei: 2.5 }));
      glow.rotation.x = Math.PI / 2; glow.position.set(0, -0.06, -0.46); root.add(glow);
      break;
    }
  }
  // front pulleys + belt (not on rotor)
  if (d.type !== 'rotor' && d.type !== 'mower') {
    cy(root, 0.11, 0.04, M.dark, 0, -0.18, 0.45, 'z', 18);
    cy(root, 0.06, 0.04, M.dark, 0.16, 0.0, 0.45, 'z', 14);
    cy(root, 0.07, 0.12, M.gunmetal, -0.17, -0.02, 0.44, 'z', 14); // alternator
    tube(root, [[0, -0.07, 0.46], [0.16, 0.06, 0.46], [0.22, 0, 0.46], [0.11, -0.22, 0.46], [-0.1, -0.24, 0.46], [-0.17, 0.05, 0.46]], 0.012, M.black, 20);
  }
  if (ri >= 3) { // rarity crest
    const crest = new THREE.Mesh(cylG(0.07, 0.07, 0.02, 6), mat(rc, { emissive: rc, ei: 1.6, metal: 0.5, rough: 0.3 }));
    crest.rotation.x = Math.PI / 2; crest.position.set(0, -0.18, 0.48); root.add(crest);
  }
  return root;
}

function buildFuel(d) {
  const root = new THREE.Group();
  const m = mat(d.color, { metal: 0.35, rough: 0.35, clear: 0.6 });
  if (d.id === 'can') {
    rb(root, 0.44, 0.78, 0.7, m, 0, -0.1, 0, 0.07);
    for (const s of [-1, 1]) { // embossed X
      bx(root, 0.46, 0.05, 0.8, m, 0, -0.1, 0, s * 0.75, 0, 0);
    }
    for (let i = 0; i < 3; i++) bx(root, 0.06, 0.06, 0.06, m, 0, 0.33, -0.2 + i * 0.2);
    bx(root, 0.06, 0.04, 0.52, m, 0, 0.37, 0);
    cy(root, 0.06, 0.1, M.dark, 0, 0.34, 0.27, 'y', 12);
    cy(root, 0.07, 0.03, M.chrome, 0, 0.4, 0.27, 'y', 12);
  } else if (d.id === 'drum') {
    cy(root, 0.42, 0.94, m, 0, 0, 0, 'y', 28);
    for (const y of [-0.46, -0.16, 0.16, 0.46]) { const t = new THREE.Mesh(torG(0.42, 0.02, 6, 28), M.dark); t.rotation.x = Math.PI / 2; t.position.y = y; root.add(t); }
    cy(root, 0.07, 0.03, M.chrome, 0.2, 0.47, 0, 'y', 12);
    cy(root, 0.04, 0.03, M.chrome, -0.22, 0.47, 0.1, 'y', 10);
    bx(root, 0.3, 0.3, 0.02, M.white, 0, 0, 0.42); // label
    bx(root, 0.18, 0.06, 0.025, M.black, 0, 0.05, 0.42);
  } else if (d.id === 'hydro') {
    const glass = mat(0xc8fbff, { metal: 0.1, rough: 0.05, opacity: 0.45 });
    cy(root, 0.3, 0.7, mat(0x39d0d8, { emissive: 0x18a0a8, ei: 1.6, rough: 0.2 }), 0, -0.05, 0, 'z', 20);
    cy(root, 0.38, 0.72, glass, 0, -0.05, 0, 'z', 28);
    for (const z of [-0.38, 0.38]) { cy(root, 0.4, 0.08, M.chrome, 0, -0.05, z, 'z', 28); const s = new THREE.Mesh(sphG(0.18, 16, 8), M.chrome); s.position.set(0, -0.05, z * 1.15); s.scale.z = 0.5; root.add(s); }
    for (const z of [-0.15, 0.15]) { const t = new THREE.Mesh(torG(0.39, 0.02, 6, 28), M.chrome); t.position.set(0, -0.05, z); root.add(t); }
    rb(root, 0.8, 0.08, 0.6, M.dark, 0, -0.45, 0, 0.03);
  } else {
    const big = d.id === 'bigtank';
    const r = big ? 0.44 : 0.34, L = 0.9;
    const y = r - 0.5;
    cy(root, r, L - r * 0.6, m, 0, y, 0, 'z', 24);
    for (const s of [-1, 1]) { const c = new THREE.Mesh(sphG(r, 24, 12), m); c.scale.z = 0.35; c.position.set(0, y, s * (L - r * 0.6) / 2); root.add(c); }
    for (const z of [-0.22, 0.22]) {
      const t = new THREE.Mesh(torG(r + 0.012, 0.025, 6, 28), M.dark); t.position.set(0, y, z); root.add(t);
      bx(root, 0.06, 0.08, 0.06, M.dark, 0, -0.47, z);
    }
    cy(root, 0.06, 0.1, M.chrome, 0.1, y + r, 0.1, 'y', 12);
    if (big) { // hazard band
      const band = mat(0x1d1f24, { rough: 0.5 });
      const t = new THREE.Mesh(cylG(r + 0.005, r + 0.005, 0.12, 24, true), band); t.rotation.x = Math.PI / 2; t.position.set(0, y, 0); root.add(t);
      for (let i = 0; i < 10; i++) { const piv = new THREE.Group(); piv.position.set(0, y, 0); piv.rotation.z = (i / 10) * Math.PI * 2; bx(piv, 0.05, 0.02, 0.13, M.gold, 0, r + 0.01, 0, 0, 0.6, 0); root.add(piv); }
    }
  }
  return root;
}

function buildSeat(d, color) {
  const root = new THREE.Group();
  const lm = mat(color ?? d.color, { map: T.leather.map, normalMap: T.leather.normalMap, rough: 0.55, ns: 1.2 });
  rb(root, 0.86, 0.08, 0.84, M.dark, 0, -0.46, 0, 0.03);
  cy(root, 0.05, 0.12, M.gunmetal, 0, -0.38, 0.05, 'y', 10);
  if (d.id === 'bench') {
    rb(root, 0.82, 0.2, 0.66, lm, 0, -0.24, 0.06, 0.08);
    rb(root, 0.82, 0.62, 0.18, lm, 0, 0.12, -0.32, 0.08);
    rb(root, 0.7, 0.14, 0.12, lm, 0, 0.48, -0.3, 0.06);
    for (const x of [-0.44, 0.44]) bx(root, 0.04, 0.5, 0.6, M.gunmetal, x, -0.18, -0.05);
  } else {
    // shell bucket with bolsters
    rb(root, 0.66, 0.16, 0.66, lm, 0, -0.24, 0.06, 0.07);
    rb(root, 0.66, 0.82, 0.16, lm, 0, 0.14, -0.32, 0.07);
    for (const s of [-1, 1]) {
      rb(root, 0.12, 0.26, 0.7, lm, s * 0.37, -0.16, 0.04, 0.05);
      rb(root, 0.12, 0.52, 0.18, lm, s * 0.35, 0.08, -0.26, 0.05);
    }
    rb(root, 0.38, 0.12, 0.06, M.black, 0, 0.42, -0.24, 0.03); // harness slot
    for (const s of [-1, 1]) bx(root, 0.07, 0.5, 0.01, mat(0x2e6be0, { rough: 0.6 }), s * 0.12, 0.1, -0.23, 0.15, 0, 0); // belts
    if (d.id === 'cage') {
      const bar = mat(0xf0c419, { metal: 0.7, rough: 0.3 });
      for (const s of [-1, 1]) {
        tube(root, [[s * 0.44, -0.46, -0.42], [s * 0.44, 0.38, -0.42], [s * 0.3, 0.48, -0.42], [0, 0.5, -0.42]], 0.035, bar, 12);
        tube(root, [[s * 0.44, 0.38, -0.42], [s * 0.44, 0.2, 0.3], [s * 0.44, -0.46, 0.42]], 0.035, bar, 12);
      }
      tube(root, [[-0.44, 0.38, -0.42], [0, 0.32, 0.1], [0.44, -0.2, 0.4]], 0.03, bar, 10);
    }
  }
  return root;
}

function buildBooster(d) {
  const root = new THREE.Group();
  const s = d.id === 'bottle' ? 0.2 : d.id === 'sled' ? 0.28 : 0.36;
  const bodyM = mat(d.color, { metal: d.id === 'after' ? 0.9 : 0.3, rough: d.id === 'after' ? 0.25 : 0.4, clear: d.id === 'after' ? 0 : 0.5 });
  rb(root, 0.5, 0.08, 0.7, M.dark, 0, -0.46, 0, 0.03);
  bx(root, 0.06, 0.3, 0.3, M.gunmetal, 0, -0.32, 0);
  if (d.id === 'after') {
    cy(root, s, 0.7, bodyM, 0, 0, 0.05, 'z', 28);
    const lip = new THREE.Mesh(torG(s, 0.04, 8, 28), M.chrome); lip.position.z = 0.4; root.add(lip);
    cy(root, s * 0.85, 0.04, M.black, 0, 0, 0.38, 'z', 24);
    for (let i = 0; i < 12; i++) { const p = new THREE.Group(); p.position.z = 0.39; p.rotation.z = (i / 12) * 6.283; bx(p, 0.03, s * 0.7, 0.01, M.steel, 0, s * 0.42, 0, 0, 0.5, 0); root.add(p); }
    for (let i = 0; i < 10; i++) { const p = new THREE.Group(); p.position.z = -0.36; p.rotation.z = (i / 10) * 6.283; bx(p, 0.1, 0.02, 0.2, M.gunmetal, 0, s * 0.82, -0.06, -0.3, 0, 0); root.add(p); }
    cy(root, s * 0.6, 0.05, M.glowOrange, 0, 0, -0.33, 'z', 20);
  } else {
    cy(root, s, 0.72, bodyM, 0, 0, 0.02, 'z', 22);
    if (d.id === 'bottle') for (const z of [-0.2, 0.1]) cy(root, s + 0.005, 0.08, M.white, 0, 0, z, 'z', 22);
    else for (const z of [-0.25, 0.25]) { const t = new THREE.Mesh(torG(s, 0.02, 6, 22), M.chrome); t.position.z = z; root.add(t); }
    const nose = new THREE.Mesh(cylG(0.02, s, 0.3, 22), d.id === 'bottle' ? M.white : M.red); nose.rotation.x = Math.PI / 2; nose.position.z = 0.53; root.add(nose);
    const noz = new THREE.Mesh(cylG(s * 0.75, s * 0.95, 0.2, 20, true), M.dark); noz.rotation.x = Math.PI / 2; noz.position.z = -0.43; root.add(noz);
    cy(root, s * 0.7, 0.02, M.glowOrange, 0, 0, -0.36, 'z', 18);
    for (let i = 0; i < 3; i++) {
      const piv = new THREE.Group(); piv.rotation.z = (i / 3) * Math.PI * 2 + Math.PI / 2;
      bx(piv, 0.025, s * 0.9, 0.28, d.id === 'bottle' ? M.white : M.dark, 0, s + s * 0.3, -0.26);
      root.add(piv);
    }
  }
  const flame = new THREE.Group(); flame.name = 'flame'; flame.visible = false;
  const outer = new THREE.Mesh(new THREE.ConeGeometry(s * 0.8, 1.8, 14, 1, true), new THREE.MeshBasicMaterial({ color: 0xff8a20, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  outer.rotation.x = -Math.PI / 2; outer.position.z = -1.35;
  const inner = new THREE.Mesh(new THREE.ConeGeometry(s * 0.45, 1.0, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
  inner.rotation.x = -Math.PI / 2; inner.position.z = -0.95;
  flame.add(outer, inner);
  root.add(flame);
  return root;
}

function airfoilGeo(chord, thick, span) {
  return cached(`af${chord},${thick},${span}`, () => {
    const s = new THREE.Shape();
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const x = i / 16;
      const t = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
      pts.push([x, t]);
    }
    s.moveTo(0, 0);
    for (const [x, t] of pts) s.lineTo(x * chord, t * chord + x * 0.03);
    for (let i = pts.length - 1; i >= 0; i--) s.lineTo(pts[i][0] * chord, -pts[i][1] * chord * 0.4 + pts[i][0] * 0.03);
    const g = new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 2 });
    g.translate(-chord / 2, 0, -span / 2);
    g.rotateY(Math.PI / 2); // chord along -z, span along x
    g.computeVertexNormals();
    return g;
  });
}
function buildWing(d, color) {
  const root = new THREE.Group();
  const m = mat(color ?? d.color, { rough: 0.35, clear: 0.8 });
  const span = d.id === 'glider' ? 1.0 : 0.98;
  const w = new THREE.Mesh(airfoilGeo(0.9, 0.12, span), m);
  w.rotation.x = -0.06; w.position.y = 0.05; w.rotation.y = Math.PI; root.add(w);
  for (const x of [-0.47, 0.47]) rb(root, 0.03, d.id === 'glider' ? 0.32 : 0.18, 0.7, M.dark, x, 0.08, 0, 0.01);
  for (const z of [-0.2, 0.2]) bx(root, 0.05, 0.42, 0.06, M.gunmetal, 0, -0.22, z);
  rb(root, 0.4, 0.06, 0.6, M.dark, 0, -0.45, 0, 0.02);
  if (d.id === 'glider') { bx(root, 0.9, 0.012, 0.06, M.glowTeal, 0, 0.09, 0.32); }
  else for (const x of [-0.25, 0.25]) bx(root, 0.03, 0.012, 0.8, M.red, x, 0.11, 0);
  return root;
}

// Every part is built in a unit cell centred on the origin, facing +Z.
export function makePart(id, { color, rot = 0, raw = false } = {}) {
  initMats();
  if (!frameGeo.cube) initFrameGeo();
  const d = ITEMS[id];
  let root;
  switch (d.cat) {
    case 'frame': {
      root = new THREE.Group();
      const m = new THREE.Mesh(frameGeo[d.shape], frameMat(d, color));
      m.castShadow = m.receiveShadow = true;
      root.add(m);
      break;
    }
    case 'wheel': root = buildWheel(d); break;
    case 'engine': root = buildEngine(d); break;
    case 'fuel': root = buildFuel(d); break;
    case 'seat': root = buildSeat(d, color); break;
    case 'booster': root = buildBooster(d); break;
    case 'wing': root = buildWing(d, color); break;
  }
  if (d.cat !== 'frame' && !raw) bake(root);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.rotation.y = (rot * Math.PI) / 2;
  root.userData.id = id;
  return root;
}

const ghostMats = {
  ok: new THREE.MeshBasicMaterial({ color: 0x6dffb0, transparent: true, opacity: 0.42, depthWrite: false }),
  bad: new THREE.MeshBasicMaterial({ color: 0xff5a4a, transparent: true, opacity: 0.42, depthWrite: false }),
};
export function ghostify(obj, ok) {
  obj.traverse((o) => {
    if (o.isMesh) { o.material = ok ? ghostMats.ok : ghostMats.bad; o.castShadow = false; o.receiveShadow = false; }
  });
  return obj;
}

// ---------- icon renderer for shop / hotbar thumbnails ----------
const iconCache = new Map();
let iconRenderer, iconScene, iconCam;
export function iconStage() {
  if (!iconRenderer) {
    iconRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    iconRenderer.setSize(160, 160);
    iconRenderer.outputColorSpace = THREE.SRGBColorSpace;
    iconRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    iconScene = new THREE.Scene();
    iconScene.environment = envFor(iconRenderer);
    iconScene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.2));
    const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(3, 5, 4); iconScene.add(dl);
    const rim = new THREE.DirectionalLight(0x9fd8ff, 1.2); rim.position.set(-4, 2, -3); iconScene.add(rim);
    iconCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  }
  return { renderer: iconRenderer, scene: iconScene, camera: iconCam };
}
export function snapshot(obj, { dist = 3.6, y = 0 } = {}) {
  const { renderer, scene, camera } = iconStage();
  camera.position.set(dist * 0.62, dist * 0.46 + y, dist * 0.72);
  camera.lookAt(0, y * 0.4 - 0.05, 0);
  scene.add(obj);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL();
  scene.remove(obj);
  return url;
}
export function partIcon(id, color) {
  const k = `${id}|${color ?? ''}`;
  if (iconCache.has(k)) return iconCache.get(k);
  const d = ITEMS[id];
  const obj = makePart(id, { color, rot: 0 });
  if (d.cat === 'wheel') { obj.rotation.y = Math.PI / 2 + 0.5; obj.scale.setScalar(Math.min(1.5, 0.8 / d.r)); }
  else obj.rotation.y = 0.35;
  const url = snapshot(obj);
  iconCache.set(k, url);
  return url;
}
