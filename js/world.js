// Streams the open world around the car: terrain chunks, roads, towns, landmarks,
// pickups, traffic and ambient life. Data comes from terrain.js.
import * as THREE from 'three';
import { bake } from './models.js';
import {
  CHUNK, CELL, WATER, heightRaw, heightAt, baseHeight, biomeAt, roadNear, chunkProps, loadedEdges, getEdge, nodeInfo, zoneAt, ZONES,
  nodeEdgeKeys, dynamicBoxes, ensureAround, LANDMARKS,
} from './terrain.js';
import {
  propGeometry, propMaterial, roadMaterial, junctionMaterial, groundDetail, rampMaterial, rampSideMaterial, makeBuilding,
  lampParts, makeLandmark, makeStartArch, makeTrafficCar, boltGeometry, boltMaterial, makeFuelPickup,
} from './props.js';
import { mat } from './models.js';
import { smooth, noise2, mulberry } from './noise.js';

export { heightAt, WATER } from './terrain.js';

const SEG_HI = 48;
const SMALL_PROPS = new Set(['flowers', 'deadbush', 'skull', 'bush', 'log', 'snowman']);
// share of a chunk's props drawn at each ring: everything near, the big ones thinned further out
const TALL_PROPS = new Set(['tree', 'pine', 'snowpine', 'cactus']);
const propShare = (ring, small, tall) => (ring <= 1 ? 1 : small ? 0 : ring === 2 ? 0.7 : tall ? 0.35 : 0);
const segFor = (ring) => (ring <= 1 ? 48 : ring === 2 ? 24 : 16);
const VIEW_CHUNKS = 3;
const C = new THREE.Color();
const COL = {
  sand: new THREE.Color(0xe3b27c), sand2: new THREE.Color(0xd49a62), mesa: new THREE.Color(0xb8643e),
  grass: new THREE.Color(0x7aa84a), grass2: new THREE.Color(0x8fb85a), forest: new THREE.Color(0x4f7f3a),
  snow: new THREE.Color(0xf0f3f8), rock: new THREE.Color(0x8a8580), shoulder: new THREE.Color(0xa39276), wet: new THREE.Color(0x7a6a52),
};
const W = {};

const _lp = new THREE.Vector3(), _lq = new THREE.Quaternion(), _lq2 = new THREE.Quaternion(), _ly = new THREE.Vector3(0, 1, 0);
const _la = new THREE.Vector3(), _lm = new THREE.Matrix4(), _ls = new THREE.Vector3(1, 1, 1);
export class World {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    const det = groundDetail();
    det.repeat.set(1, 1);
    this.terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: det });
    this.chunks = new Map();
    this.edgeViews = new Map();
    this.nodeViews = new Map();
    this.queue = [];
    this.collected = new Set();
    this.discovered = new Set();
    this.time = 0;
    this._scanT = 0;
    this.falling = [];
    this.knockedLamps = new Set();
    // water
    const wg = new THREE.PlaneGeometry(2400, 2400, 1, 1);
    wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x2b86c4, metalness: 0.2, roughness: 0.12, transparent: true, opacity: 0.84 }));
    this.water.position.y = WATER;
    this.water.receiveShadow = true;
    scene.add(this.water);
    this.traffic = new Traffic(this);
    this.life = new Life(this);
  }

  setLampMatrix(N, l) {
    if (!N.lampMeshes) return;
    const p = _lp.set(l.x, l.y, l.z), q = _lq.setFromAxisAngle(_ly, l.yaw);
    if (l.fall > 0) { _la.set(l.fz, 0, -l.fx); q.premultiply(_lq2.setFromAxisAngle(_la, l.fall)); }
    _lm.compose(p, q, _ls);
    for (const im of N.lampMeshes) { im.setMatrixAt(l.idx, _lm); im.instanceMatrix.needsUpdate = true; }
  }
  knockLamp(cy) {
    const l = cy.lamp;
    if (!this.falling.includes(cy)) this.falling.push(cy);
    this.knockedLamps.add(cy);
    l.vf = 0;
  }
  reset() {
    for (const cy of this.knockedLamps) { cy.down = false; cy.lamp.fall = 0; cy.lamp.vf = 0; }
    for (const [, v] of this.nodeViews) if (v.N.lampMeshes) for (const l of v.N.lamps) this.setLampMatrix(v.N, l);
    this.knockedLamps.clear(); this.falling.length = 0;
    this.collected.clear();
    for (const [, v] of this.edgeViews) this.refreshPickups(v);
    this.traffic.clear();
    this.life.reset();
  }

  // ------------------------------------------------------------------ terrain chunks
  // Terrain chunks come in three levels of detail by ring distance from the car.
  // A skirt hangs from each chunk's edge so seams between levels never show a gap.
  buildChunk(cx, cz, SEG = SEG_HI) {
    const x0 = cx * CHUNK, z0 = cz * CHUNK, d = CHUNK / SEG, n = SEG + 1, G = SEG + 3;
    const hs = new Float32Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) hs[j * G + i] = heightRaw(x0 + (i - 1) * d, z0 + (j - 1) * d, true);
    const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, g = (j + 1) * G + (i + 1);
      const x = x0 + i * d, z = z0 + j * d, h = hs[g];
      pos[k * 3] = i * d; pos[k * 3 + 1] = h; pos[k * 3 + 2] = j * d;
      const dx = (hs[g + 1] - hs[g - 1]) / (2 * d), dz = (hs[g + G] - hs[g - G]) / (2 * d);
      const il = 1 / Math.hypot(dx, 1, dz);
      nor[k * 3] = -dx * il; nor[k * 3 + 1] = il; nor[k * 3 + 2] = -dz * il;
      uv[k * 2] = x / 7; uv[k * 2 + 1] = z / 7;
      // colour
      biomeAt(x, z, W);
      const v = noise2(x / 13, z / 13) * 0.5 + noise2(x / 3.1, z / 3.1) * 0.25;
      C.setRGB(0, 0, 0);
      if (W.desert > 0) addCol(W.desert, COL.sand, COL.sand2, v);
      if (W.grass > 0) addCol(W.grass, COL.grass, COL.grass2, v);
      if (W.forest > 0) addCol(W.forest, COL.forest, COL.grass, v * 0.6);
      if (W.snow > 0) addCol(W.snow, COL.snow, COL.snow, 0);
      const slope = Math.hypot(dx, dz);
      if (slope > 0.55) C.lerp(W.desert > 0.5 ? COL.mesa : COL.rock, smooth(0.55, 1.1, slope));
      else if (W.desert > 0.5 && h > 14) C.lerp(COL.mesa, smooth(14, 18, h) * 0.6);
      if (h < WATER + 0.6) C.lerp(COL.wet, smooth(WATER + 0.6, WATER - 0.6, h));
      const rq = roadNear(x, z);
      if (rq.edge && rq.d < rq.hw + 3) C.lerp(rq.edge.type === 'dirt' ? COL.sand2 : COL.shoulder, (1 - smooth(rq.hw + 0.5, rq.hw + 3, rq.d)) * 0.8);
      const sh = 0.92 + v * 0.1;
      col[k * 3] = C.r * sh; col[k * 3 + 1] = C.g * sh; col[k * 3 + 2] = C.b * sh;
    }
    // perimeter loop (south +x, east +z, north -x, west -z) so dir x down points outward
    const loop = [];
    for (let i = 0; i < SEG; i++) loop.push(i);
    for (let j = 0; j < SEG; j++) loop.push(j * n + SEG);
    for (let i = SEG; i > 0; i--) loop.push(SEG * n + i);
    for (let j = SEG; j > 0; j--) loop.push(j * n);
    const nv = n * n, ns = loop.length, drop = 2 + d * 0.7;
    const P = new Float32Array((nv + ns) * 3), N3 = new Float32Array((nv + ns) * 3), CL = new Float32Array((nv + ns) * 3), UV = new Float32Array((nv + ns) * 2);
    P.set(pos); N3.set(nor); CL.set(col); UV.set(uv);
    loop.forEach((v, k) => {
      const t = nv + k;
      P[t * 3] = pos[v * 3]; P[t * 3 + 1] = pos[v * 3 + 1] - drop; P[t * 3 + 2] = pos[v * 3 + 2];
      for (let c = 0; c < 3; c++) { N3[t * 3 + c] = nor[v * 3 + c]; CL[t * 3 + c] = col[v * 3 + c]; }
      UV[t * 2] = uv[v * 2]; UV[t * 2 + 1] = uv[v * 2 + 1];
    });
    const idx = new Uint32Array(SEG * SEG * 6 + ns * 6);
    let q = 0;
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
      const a = j * n + i, b = a + 1, c = a + n, e = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = e;
    }
    for (let k = 0; k < ns; k++) {
      const p0 = loop[k], p1 = loop[(k + 1) % ns], q0 = nv + k, q1 = nv + ((k + 1) % ns);
      idx[q++] = p0; idx[q++] = p1; idx[q++] = q0; idx[q++] = p1; idx[q++] = q1; idx[q++] = q0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N3, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(CL, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.position.set(x0, 0, z0);
    mesh.receiveShadow = true;
    mesh.userData.seg = SEG;
    return mesh;
  }
  buildChunkProps(cx, cz) {
    const group = new THREE.Group();
    // props
    const data = chunkProps(cx, cz);
    const byType = new Map();
    for (const p of data.props) { if (!byType.has(p.type)) byType.set(p.type, []); byType.get(p.type).push(p); }
    const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const rnd = mulberry((cx * 7919 + cz * 104729) | 0);
    for (const [type, list] of byType) {
      // shuffle so that drawing only the first N instances thins the chunk evenly
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = list[i]; list[i] = list[j]; list[j] = t; }
      const im = new THREE.InstancedMesh(propGeometry(type), propMaterial(), list.length);
      im.userData.full = list.length;
      im.userData.small = SMALL_PROPS.has(type);
      im.userData.tall = TALL_PROPS.has(type);
      list.forEach((p, i) => {
        qq.setFromAxisAngle(up, p.rot);
        const s = p.sc;
        if (type === 'rock') sv.set(s * 1.2, s * (p.sy || 0.8), s); else sv.set(s, s, s);
        pv.set(p.x, p.y - (type === 'rock' ? s * 0.25 : 0.05), p.z);
        im.setMatrixAt(i, m4.compose(pv, qq, sv));
      });
      im.castShadow = type !== 'flowers';
      im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
    }
    this.root.add(group);
    return group;
  }

  // ------------------------------------------------------------------ roads
  buildEdge(e) {
    const g = new THREE.Group();
    const na = nodeInfo(e.i, e.j), nb = nodeInfo(e.i2, e.j2);
    const ra = na.hw + 2, rb = nb.hw + 2;
    // ribbon
    const pos = [], uv = [], idx = [];
    let rows = 0;
    for (let n = 0; n < e.n; n++) {
      const s = e.ss[n];
      if (s < ra - 4 || s > e.L - rb + 4) continue;
      const [tx, tz] = tangent(e, n);
      const px = -tz, pz = tx;
      const y = e.ys[n] + 0.02;
      pos.push(e.xs[n] + px * e.hw, y, e.zs[n] + pz * e.hw, e.xs[n] - px * e.hw, y, e.zs[n] - pz * e.hw);
      const v = s / (e.hw * 4);
      uv.push(0, v, 1, v);
      if (rows > 0) { const a = (rows - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      rows++;
    }
    if (rows > 1) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const road = new THREE.Mesh(geo, roadMaterial(e.type));
      road.receiveShadow = true;
      g.add(road);
    }
    for (const r of e.ramps) g.add(this.buildRamp(e, r));
    for (const [n0, n1] of e.bridges) g.add(this.buildBridge(e, n0, n1));
    // roadside posts on paved roads
    if (e.type !== 'dirt') {
      const posts = [];
      for (let s = ra + 10; s < e.L - rb - 10; s += e.type === 'highway' ? 36 : 48) {
        const n = Math.round(s / (e.L / (e.n - 1)));
        const [tx, tz] = tangent(e, n);
        for (const side of [1, -1]) {
          const x = e.xs[n] - tz * side * (e.hw + 1.1), z = e.zs[n] + tx * side * (e.hw + 1.1);
          if (baseHeight(x, z) < WATER + 0.3) continue;
          posts.push([x, heightRaw(x, z, true), z]);
        }
      }
      if (posts.length) {
        const im = new THREE.InstancedMesh(postGeo(), postMat(), posts.length);
        const m4 = new THREE.Matrix4();
        posts.forEach(([x, y, z], i) => im.setMatrixAt(i, m4.makeTranslation(x, y, z)));
        im.computeBoundingSphere();
        g.add(im);
      }
    }
    // pickups
    const bolts = e.pickups.filter((p) => p.kind === 'bolt');
    // "entering" signs where the road crosses into a new zone
    const za = zoneAt(Math.min(e.zs[0], e.zs[e.n - 1])), zb = zoneAt(Math.max(e.zs[0], e.zs[e.n - 1]));
    for (let k = za.index + 1; k <= zb.index; k++) {
      const zone = ZONES[k];
      let n = 1;
      while (n < e.n - 2 && e.zs[n] < zone.start) n++;
      const [tx, tz] = tangent(e, n);
      for (const side of [1, -1]) {
        const sg = makeSignpost(zone.name, side > 0 ? `ENTERING · ZONE ${k + 1}` : `${(zone.start / 1000).toFixed(1)} KM`, false, true);
        const off = e.hw + 3;
        const x = e.xs[n] - tz * off * side, z = e.zs[n] + tx * off * side;
        sg.position.set(x, heightRaw(x, z, true), z);
        sg.rotation.y = Math.atan2(-tx, -tz);
        sg.scale.setScalar(1.5);
        g.add(sg);
      }
    }
    const view = { e, g, bolts, coinMesh: null, fuels: [] };
    if (bolts.length) {
      view.coinMesh = new THREE.InstancedMesh(boltGeometry(), boltMaterial(), bolts.length);
      view.coinMesh.frustumCulled = false;
      g.add(view.coinMesh);
    }
    for (const p of e.pickups) if (p.kind === 'fuel') { const m = makeFuelPickup(); m.position.set(p.x, p.y, p.z); g.add(m); view.fuels.push({ p, m }); }
    this.refreshPickups(view);
    this.root.add(g);
    return view;
  }
  refreshPickups(view) {
    if (view.coinMesh) {
      const m4 = new THREE.Matrix4();
      view.bolts.forEach((p, i) => { m4.makeTranslation(p.x, this.collected.has(p.id) ? -9999 : p.y, p.z); view.coinMesh.setMatrixAt(i, m4); });
      view.coinMesh.instanceMatrix.needsUpdate = true;
    }
    for (const f of view.fuels) f.m.visible = !this.collected.has(f.p.id);
  }
  buildRamp(e, r) {
    const pos = [], uvs = [], idx = [];
    const side = [], suv = [], sidx = [];
    const hw = e.hw - 0.6;
    const steps = Math.ceil(r.len / 1.2);
    let prev = null;
    for (let k = 0; k <= steps; k++) {
      const s = r.s0 + (k / steps) * r.len;
      const n = Math.min(e.n - 2, Math.floor((s / e.L) * (e.n - 1)));
      const f = (s - e.ss[n]) / (e.ss[n + 1] - e.ss[n]);
      const x = e.xs[n] + (e.xs[n + 1] - e.xs[n]) * f, z = e.zs[n] + (e.zs[n + 1] - e.zs[n]) * f;
      const yb = e.ys[n] + (e.ys[n + 1] - e.ys[n]) * f + 0.03;
      const u = (s - r.s0) / r.len;
      const yt = yb + r.H * u * u + 0.05;
      const [tx, tz] = tangent(e, n);
      const px = -tz, pz = tx;
      const L = [x + px * hw, z + pz * hw], R = [x - px * hw, z - pz * hw];
      pos.push(L[0], yt, L[1], R[0], yt, R[1]);
      uvs.push(0, s / 3, hw / 1.5, s / 3);
      if (k > 0) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      // side walls
      const b = side.length / 3;
      side.push(L[0], yb, L[1], L[0], yt, L[1], R[0], yb, R[1], R[0], yt, R[1]);
      suv.push(s / 2, 0, s / 2, Math.max(0.05, yt - yb) / 2, s / 2, 0, s / 2, Math.max(0.05, yt - yb) / 2);
      if (k > 0) { const a = b - 4; sidx.push(a, a + 1, b, b, a + 1, b + 1, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3); }
      prev = { L, R, yb, yt };
    }
    // back face (the lip)
    const b = side.length / 3;
    side.push(prev.L[0], prev.yb, prev.L[1], prev.L[0], prev.yt, prev.L[1], prev.R[0], prev.yb, prev.R[1], prev.R[0], prev.yt, prev.R[1]);
    suv.push(0, 0, 0, 1, 2, 0, 2, 1);
    sidx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    const g = new THREE.Group();
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    top.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    top.setIndex(idx); top.computeVertexNormals();
    const tm = new THREE.Mesh(top, rampMaterial()); tm.castShadow = true; tm.receiveShadow = true; g.add(tm);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(side, 3));
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
    sg.setIndex(sidx); sg.computeVertexNormals();
    const sm = new THREE.Mesh(sg, rampSideMaterial()); sm.material.side = THREE.DoubleSide; sm.castShadow = true; g.add(sm);
    return g;
  }
  buildBridge(e, n0, n1) {
    const g = new THREE.Group();
    const deck = mat(0x8a8f98, { rough: 0.8 });
    const rail = mat(0xd8352a, { metal: 0.4, rough: 0.4 });
    const pillar = mat(0xb8b4ac, { rough: 0.9 });
    const pos = [], idx = [];
    const W = e.hw + 0.5;
    for (let n = n0; n <= n1; n++) {
      const [tx, tz] = tangent(e, n);
      const px = -tz, pz = tx, x = e.xs[n], z = e.zs[n], y = e.ys[n];
      pos.push(x + px * W, y + 0.6, z + pz * W, x + px * W, y - 1.4, z + pz * W, x - px * W, y - 1.4, z - pz * W, x - px * W, y + 0.6, z - pz * W);
      if (n > n0) {
        const a = (n - n0 - 1) * 4, b = a + 4;
        for (let k = 0; k < 3; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const dm = new THREE.Mesh(geo, deck); dm.material.side = THREE.DoubleSide; dm.castShadow = true; dm.receiveShadow = true;
    g.add(dm);
    // rails and pillars
    const railG = new THREE.BoxGeometry(0.12, 0.12, 1);
    for (let n = n0; n < n1; n++) {
      const [tx, tz] = tangent(e, n);
      const len = Math.hypot(e.xs[n + 1] - e.xs[n], e.zs[n + 1] - e.zs[n]);
      for (const side of [1, -1]) {
        const x = (e.xs[n] + e.xs[n + 1]) / 2 - tz * side * W, z = (e.zs[n] + e.zs[n + 1]) / 2 + tx * side * W;
        const r = new THREE.Mesh(railG, rail);
        r.scale.z = len + 0.05;
        r.position.set(x, (e.ys[n] + e.ys[n + 1]) / 2 + 1.5, z);
        r.rotation.y = Math.atan2(tx, tz);
        g.add(r);
        if (n % 2 === 0) { const p = new THREE.Mesh(postGeo(), rail); p.position.set(e.xs[n] - tz * side * W, e.ys[n] + 0.4, e.zs[n] + tx * side * W); g.add(p); }
      }
      if ((n - n0) % 6 === 3) {
        const x = e.xs[n], z = e.zs[n], top = e.ys[n] - 1.4, bot = Math.min(baseHeight(x, z), WATER) - 2;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, top - bot, 10), pillar);
        p.position.set(x, (top + bot) / 2, z); g.add(p);
      }
    }
    bake(g, [], { vcol: true });
    return g;
  }

  buildNode(N) {
    const g = new THREE.Group();
    const dirt = N.edges.every((k) => getEdge(k).type === 'dirt');
    const disc = new THREE.Mesh(new THREE.CircleGeometry(N.hw + 2.6, 28), junctionMaterial(dirt));
    disc.rotation.x = -Math.PI / 2; disc.position.set(N.x, N.y + 0.03, N.z); disc.receiveShadow = true;
    g.add(disc);
    // direction signs to the next towns / landmarks
    for (const k of N.edges) {
      const e = getEdge(k);
      const fromStart = e.i === N.i && e.j === N.j;
      const other = fromStart ? nodeInfo(e.i2, e.j2) : nodeInfo(e.i, e.j);
      if (!other.name || N.kind === 'town') continue;
      const s = fromStart ? 26 : e.L - 26;
      const n = Math.round((s / e.L) * (e.n - 1));
      let [tx, tz] = tangent(e, n);
      if (!fromStart) { tx = -tx; tz = -tz; }
      const x = e.xs[n] + tz * (e.hw + 2), z = e.zs[n] - tx * (e.hw + 2);
      const sign = makeSignpost(`${other.name}`, `${(e.L / 1000).toFixed(1)} km`, other.kind === 'landmark');
      sign.position.set(x, heightRaw(x, z, true), z);
      sign.rotation.y = Math.atan2(tx, tz) + Math.PI;
      g.add(sign);
    }
    if (N.kind === 'start') {
      const e = getEdge('n:0:0');
      const n = 8;
      const arch = makeStartArch(e.hw);
      arch.position.set(e.xs[n], e.ys[n], e.zs[n]);
      const [tx, tz] = tangent(e, n);
      arch.rotation.y = Math.atan2(tx, tz);
      g.add(arch);
    }
    if (N.kind === 'town') {
      const town = new THREE.Group();
      for (const b of N.buildings) town.add(makeBuilding(b));
      bake(town, [], { vcol: true });
      g.add(town);
      // street lamps are instanced so a single one can be knocked over
      if (N.lamps.length) {
        const parts = lampParts();
        const meshes = parts.map(({ geo, m }) => {
          const im = new THREE.InstancedMesh(geo, m, N.lamps.length);
          im.castShadow = true; im.frustumCulled = false;
          g.add(im);
          return im;
        });
        N.lampMeshes = meshes;
        for (const l of N.lamps) this.setLampMatrix(N, l);
      }
      if (N.gas) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(N.gas.r - 0.5, N.gas.r, 40), new THREE.MeshBasicMaterial({ color: 0x2ec4b6, transparent: true, opacity: 0.55, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(N.gas.x, N.gas.y + 0.08, N.gas.z);
        g.add(ring);
        N.gasRing = ring;
      }
      const s = makeSignpost(N.name, 'WELCOME', false, true);
      // put it on the road you arrive by (from the south)
      const e = getEdge(N.edges.find((k) => getEdge(k).j2 === N.j && getEdge(k).i2 === N.i) || N.edges[0]);
      const fromStart = e.i === N.i && e.j === N.j;
      const n = Math.round(((fromStart ? 190 : e.L - 190) / e.L) * (e.n - 1));
      const nn = Math.max(1, Math.min(e.n - 2, n));
      let [tx, tz] = tangent(e, nn); if (fromStart) { tx = -tx; tz = -tz; }
      const x = e.xs[nn] + tz * (e.hw + 2.5), z = e.zs[nn] - tx * (e.hw + 2.5);
      s.position.set(x, heightRaw(x, z, true), z); s.rotation.y = Math.atan2(tx, tz) + Math.PI;
      g.add(s);
    }
    let lm = null;
    if (N.landmark) {
      lm = makeLandmark(N.landmark);
      g.add(lm);
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 400, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      beacon.position.set(N.landmark.x, N.landmark.y + 200, N.landmark.z);
      g.add(beacon);
      N.beacon = beacon;
    }
    this.root.add(g);
    return { g, N, lm };
  }

  // ------------------------------------------------------------------ streaming
  update(px, pz, dt, discoveredState) {
    this.time += dt;
    ensureAround(px, pz);
    this.water.position.set(Math.round(px / 50) * 50, WATER, Math.round(pz / 50) * 50);
    const pcx = Math.floor(px / CHUNK), pcz = Math.floor(pz / CHUNK);
    // queue missing chunks (and chunks whose level of detail changed) by distance
    const want = [];
    for (let dz = -VIEW_CHUNKS; dz <= VIEW_CHUNKS; dz++) for (let dx = -VIEW_CHUNKS; dx <= VIEW_CHUNKS; dx++) {
      const cx = pcx + dx, cz = pcz + dz;
      const ccx = (cx + 0.5) * CHUNK, ccz = (cz + 0.5) * CHUNK;
      const d = Math.hypot(ccx - px, ccz - pz);
      if (d > (VIEW_CHUNKS + 0.6) * CHUNK) continue;
      const k = `${cx},${cz}`;
      const seg = segFor(Math.max(Math.abs(dx), Math.abs(dz)));
      const c = this.chunks.get(k);
      if (!c) want.push([d, cx, cz, k, seg]);
      else if (c.seg !== seg) want.push([d + (seg > c.seg ? 0 : 300), cx, cz, k, seg]); // refining near chunks comes first
    }
    want.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    const budget = this.chunks.size < 6 ? 400 : 6;
    for (const [, cx, cz, k, seg] of want) {
      if (performance.now() - t0 > budget) break;
      let c = this.chunks.get(k);
      if (!c) { c = { props: this.buildChunkProps(cx, cz), ground: null, seg: 0 }; this.chunks.set(k, c); }
      const ground = this.buildChunk(cx, cz, seg);
      if (c.ground) { c.ground.geometry.dispose(); this.root.remove(c.ground); }
      this.root.add(ground);
      c.ground = ground; c.seg = seg;
    }
    // drop far chunks; thin the props of distant ones
    for (const [k, c] of this.chunks) {
      const [cx, cz] = k.split(',').map(Number);
      const ring = Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz));
      if (ring !== c.ring) {
        c.ring = ring;
        for (const im of c.props.children) if (im.isInstancedMesh) {
          im.count = Math.ceil(im.userData.full * propShare(ring, im.userData.small, im.userData.tall));
          im.visible = im.count > 0;
        }
      }
      if (Math.hypot((cx + 0.5) * CHUNK - px, (cz + 0.5) * CHUNK - pz) > (VIEW_CHUNKS + 1.6) * CHUNK) {
        dispose(c.props); this.root.remove(c.props);
        if (c.ground) { c.ground.geometry.dispose(); this.root.remove(c.ground); }
        this.chunks.delete(k);
      }
    }
    // roads & nodes: scan a few times a second
    this._scanT -= dt;
    if (this._scanT <= 0) {
      this._scanT = 0.3;
      const ci = Math.round(px / CELL), cj = Math.round(pz / CELL);
      for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
        const N = nodeInfo(i, j);
        if (!N.edges.length) continue;
        const d = Math.hypot(N.x - px, N.z - pz);
        const k = N.key;
        if (d < 560 && !this.nodeViews.has(k)) {
          if (performance.now() - t0 < 30 || this.nodeViews.size === 0) this.nodeViews.set(k, this.buildNode(N));
        }
        for (const ek of nodeEdgeKeys(i, j)) {
          if (this.edgeViews.has(ek)) continue;
          const e = getEdge(ek);
          if (edgeDist(e, px, pz) < 520 && performance.now() - t0 < 40) this.edgeViews.set(ek, this.buildEdge(e));
        }
      }
      for (const [k, v] of this.nodeViews) if (Math.hypot(v.N.x - px, v.N.z - pz) > 820) { dispose(v.g); this.root.remove(v.g); this.nodeViews.delete(k); }
      for (const [k, v] of this.edgeViews) if (edgeDist(v.e, px, pz) > 760) { dispose(v.g); this.root.remove(v.g); this.edgeViews.delete(k); }
      // Roads and towns are kept loaded well past the fog so they're ready when you get there,
      // but anything entirely inside the fog is invisible anyway: don't draw it.
      const fogFar = this.scene.fog ? this.scene.fog.far : 1e9;
      for (const [, v] of this.nodeViews) {
        const cull = Math.hypot(v.N.x - px, v.N.z - pz) > fogFar + 160; // towns spread ~150 m around the node
        if (cull === !!v.culled) continue;
        v.culled = cull;
        for (const ch of v.g.children) {
          if (ch === v.N.beacon) continue; // beacons shine through the fog on purpose
          if (cull) { ch.userData.wasVisible = ch.visible; ch.visible = false; } else ch.visible = ch.userData.wasVisible !== false;
        }
      }
      for (const [, v] of this.edgeViews) v.g.visible = edgeDist(v.e, px, pz) < fogFar + 20;
    }
    // animate landmarks, beacons, gas rings and pickups
    for (const [, v] of this.nodeViews) {
      if (v.lm) v.lm.userData.animate(this.time);
      if (v.N.beacon) v.N.beacon.visible = !(discoveredState && discoveredState[v.N.landmark.key]);
      if (v.N.gasRing) v.N.gasRing.material.opacity = 0.35 + Math.sin(this.time * 4) * 0.2;
    }
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const cy = this.falling[i], l = cy.lamp;
      l.vf = (l.vf || 1.2) + dt * 7;
      l.fall = Math.min(Math.PI / 2 - 0.04, l.fall + l.vf * dt);
      if (l.fall >= Math.PI / 2 - 0.04) this.falling.splice(i, 1);
      for (const [, v] of this.nodeViews) if (v.N.lamps[l.idx] === l) { this.setLampMatrix(v.N, l); break; }
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    q.setFromAxisAngle(up, this.time * 2.5);
    for (const [, v] of this.edgeViews) {
      if (v.coinMesh && edgeDist(v.e, px, pz) < 200) {
        v.bolts.forEach((b, i) => {
          if (this.collected.has(b.id)) return;
          p.set(b.x, b.y + Math.sin(this.time * 3 + i) * 0.15, b.z);
          v.coinMesh.setMatrixAt(i, m4.compose(p, q, s));
        });
        v.coinMesh.instanceMatrix.needsUpdate = true;
      }
      for (const f of v.fuels) { f.m.rotation.y = this.time * 1.5; f.m.position.y = f.p.y + Math.sin(this.time * 2.5) * 0.2; }
    }
    this.traffic.update(dt, px, pz);
    this.life.update(dt, px, pz);
  }

  // Pickups within reach of the car; returns [{kind, id}]
  collect(pos, rad) {
    const got = [];
    for (const [, v] of this.edgeViews) {
      if (edgeDist(v.e, pos.x, pos.z) > rad + 30) continue;
      for (const p of v.e.pickups) {
        if (this.collected.has(p.id)) continue;
        const dx = p.x - pos.x, dy = p.y - pos.y, dz = p.z - pos.z;
        if (dx * dx + dy * dy + dz * dz < (rad + 0.8) ** 2) { this.collected.add(p.id); got.push(p); }
      }
      if (got.length) this.refreshPickups(v);
    }
    return got;
  }
  nearbyNodes() { return [...this.nodeViews.values()].map((v) => v.N); }
}

function addCol(w, a, b, v) {
  const t = 0.5 + v;
  C.r += w * (a.r + (b.r - a.r) * t); C.g += w * (a.g + (b.g - a.g) * t); C.b += w * (a.b + (b.b - a.b) * t);
}
function tangent(e, n) {
  const a = Math.max(0, n - 1), b = Math.min(e.n - 1, n + 1);
  const tx = e.xs[b] - e.xs[a], tz = e.zs[b] - e.zs[a];
  const l = Math.hypot(tx, tz) || 1;
  return [tx / l, tz / l];
}
function edgeDist(e, x, z) {
  if (!e.bb) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let n = 0; n < e.n; n++) { a = Math.min(a, e.xs[n]); b = Math.max(b, e.xs[n]); c = Math.min(c, e.zs[n]); d = Math.max(d, e.zs[n]); }
    e.bb = [a, b, c, d];
  }
  const [a, b, c, d] = e.bb;
  const dx = Math.max(a - x, 0, x - b), dz = Math.max(c - z, 0, z - d);
  return Math.hypot(dx, dz);
}
function dispose(g) {
  g.traverse((o) => {
    if (o.isMesh || o.isInstancedMesh) {
      if (o.geometry && !o.geometry.userData.shared && !sharedGeos.has(o.geometry)) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
  });
}
const sharedGeos = new Set();
let _postGeo, _postMat;
function postGeo() { if (!_postGeo) { _postGeo = new THREE.BoxGeometry(0.16, 1, 0.16); _postGeo.translate(0, 0.5, 0); sharedGeos.add(_postGeo); } return _postGeo; }
function postMat() { if (!_postMat) _postMat = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.6, emissive: 0x332200, emissiveIntensity: 0.2 }); return _postMat; }
// mark the instanced prop/bolt geometries as shared so chunk disposal keeps them
const markShared = (g) => { sharedGeos.add(g); return g; };

const signCache = new Map();
function makeSignpost(title, sub, star, big) {
  const k = `${title}|${sub}|${star}|${big}`;
  let tex = signCache.get(k);
  if (!tex) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 160;
    const g = c.getContext('2d');
    g.fillStyle = big ? '#1b1f2a' : '#1f6b3a'; g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#f4efe6'; g.lineWidth = 8; g.strokeRect(8, 8, 496, 144);
    g.fillStyle = star ? '#ffc23a' : '#f4efe6';
    g.font = `${big ? 54 : 46}px Bungee, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText((star ? '★ ' : '') + title, 256, 62, 470);
    g.fillStyle = '#f4efe6'; g.font = 'bold 32px Rubik, sans-serif'; g.fillText(sub, 256, 120);
    tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    signCache.set(k, tex);
  }
  const g = new THREE.Group();
  const pole = mat(0x9aa2ad, { metal: 0.7, rough: 0.4 });
  for (const x of [-1.6, 1.6]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 4, 6), pole); p.position.set(x, 2, 0); g.add(p); }
  const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  const back = mat(0x9aa2ad, { metal: 0.5 });
  const b = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.3, 0.1), [back, back, back, back, face, back]);
  b.position.y = 3.6; b.castShadow = true; g.add(b);
  return g;
}

// ------------------------------------------------------------------ traffic
const SPEED = { highway: 22, road: 15, dirt: 9 };
// traffic models are merged once per look and then cloned (clones share geometry)
const trafficModels = new Map();
function trafficModel(seed) {
  const k = seed % 40;
  if (!trafficModels.has(k)) {
    const m = makeTrafficCar(k);
    bake(m, [], { vcol: true });
    m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.geometry.userData.shared = true; } });
    trafficModels.set(k, m);
  }
  return trafficModels.get(k);
}
class Traffic {
  constructor(world) {
    this.world = world;
    this.cars = [];
    this.spawnT = 0;
    this.seed = 1;
  }
  clear() {
    for (const c of this.cars) this.world.root.remove(c.mesh);
    this.cars = [];
    dynamicBoxes.length = 0;
  }
  spawn(px, pz) {
    const views = [...this.world.edgeViews.values()].filter((v) => v.e.type !== 'dirt' || Math.random() < 0.3);
    if (!views.length) return;
    const v = views[Math.floor(Math.random() * views.length)];
    const e = v.e;
    for (let tries = 0; tries < 6; tries++) {
      const s = 20 + Math.random() * (e.L - 40);
      const n = Math.floor((s / e.L) * (e.n - 1));
      const d = Math.hypot(e.xs[n] - px, e.zs[n] - pz);
      if (d < 140 || d > 420) continue;
      if (e.bridges.some(([a, b]) => n >= a && n <= b)) continue;
      const mesh = trafficModel(this.seed++).clone();
      this.world.root.add(mesh);
      const car = { mesh, e, s, dir: Math.random() < 0.5 ? 1 : -1, v: SPEED[e.type], vmax: SPEED[e.type] * (0.85 + Math.random() * 0.3), stop: 0, box: { x: 0, y0: 0, z: 0, hx: mesh.userData.width / 2, hz: mesh.userData.len / 2, h: mesh.userData.height, c: 1, s: 0, r: mesh.userData.len / 2 + 0.5, traffic: true } };
      this.cars.push(car);
      return;
    }
  }
  update(dt, px, pz) {
    // traffic level: 0 empty roads (admin), 1 normal, 3 rush hour
    const lv = this.level == null ? 1 : this.level;
    if (lv <= 0) { if (this.cars.length) this.clear(); dynamicBoxes.length = 0; return; }
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.cars.length < 9 * lv) { this.spawnT = 0.6 / lv; this.spawn(px, pz); }
    dynamicBoxes.length = 0;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const e = c.e;
      // pose
      const n = Math.min(e.n - 2, Math.max(0, Math.floor((c.s / e.L) * (e.n - 1))));
      const f = (c.s - e.ss[n]) / (e.ss[n + 1] - e.ss[n]);
      let tx = e.xs[n + 1] - e.xs[n], tz = e.zs[n + 1] - e.zs[n];
      const tl = Math.hypot(tx, tz) || 1; tx = (tx / tl) * c.dir; tz = (tz / tl) * c.dir;
      const lane = e.hw * 0.45;
      const x = e.xs[n] + (e.xs[n + 1] - e.xs[n]) * f - tz * lane;
      const z = e.zs[n] + (e.zs[n + 1] - e.zs[n]) * f + tx * lane;
      const y = heightAt(x, z);
      const yf = heightAt(x + tx * 2, z + tz * 2), yb = heightAt(x - tx * 2, z - tz * 2);
      c.mesh.position.set(x, y, z);
      c.mesh.rotation.set(0, 0, 0);
      c.mesh.rotation.y = Math.atan2(tx, tz);
      c.mesh.rotateX(-Math.atan2(yf - yb, 4));
      // behaviour: stop for the player or a crash, otherwise cruise
      const rx = px - x, rz = pz - z;
      const ahead = rx * tx + rz * tz, lat = Math.abs(-rx * tz + rz * tx);
      let target = c.vmax;
      if (ahead > 0 && ahead < 18 && lat < 3.5) target = 0;
      if (c.box.hit) { c.stop = 3; c.box.hit = false; }
      if (c.stop > 0) { c.stop -= dt; target = 0; }
      c.v += (target - c.v) * Math.min(1, dt * (target < c.v ? 2.5 : 0.8));
      c.s += c.v * dt * c.dir;
      if (c.s > e.L || c.s < 0) {
        const atEnd = c.s > e.L;
        const ni = atEnd ? e.i2 : e.i, nj = atEnd ? e.j2 : e.j;
        const keys = nodeEdgeKeys(ni, nj).filter((k) => k !== e.key);
        const nk = keys.length ? keys[Math.floor(Math.random() * keys.length)] : e.key;
        const ne = getEdge(nk);
        const fromStart = ne.i === ni && ne.j === nj;
        c.e = ne; c.dir = fromStart ? 1 : -1; c.s = fromStart ? 1 : ne.L - 1;
        c.vmax = SPEED[ne.type] * (0.85 + Math.random() * 0.3);
      }
      const b = c.box;
      b.x = x; b.z = z; b.y0 = y - 0.3; b.c = Math.cos(c.mesh.rotation.y); b.s = Math.sin(c.mesh.rotation.y);
      b.vx = tx * c.v; b.vz = tz * c.v;
      // shift the box forward for trucks (cab is ahead of centre)
      dynamicBoxes.push(b);
      if (Math.hypot(x - px, z - pz) > 480) { this.world.root.remove(c.mesh); this.cars.splice(i, 1); }
    }
  }
}

// ------------------------------------------------------------------ birds, clouds, tumbleweeds
class Life {
  constructor(world) {
    this.world = world;
    this.g = new THREE.Group();
    world.scene.add(this.g);
    // clouds
    const cm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, emissive: 0x8899aa, emissiveIntensity: 0.25 });
    this.clouds = [];
    const rnd = mulberry(42);
    for (let i = 0; i < 16; i++) {
      const c = new THREE.Group();
      const n = 4 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const s = new THREE.Mesh(new THREE.IcosahedronGeometry(14 + rnd() * 16, 1), cm);
        s.position.set((k - n / 2) * 18 + rnd() * 8, rnd() * 8, rnd() * 18);
        s.scale.y = 0.55;
        c.add(s);
      }
      c.position.set((rnd() - 0.5) * 1600, 170 + rnd() * 80, (rnd() - 0.5) * 1600);
      this.g.add(c);
      this.clouds.push(c);
    }
    // birds
    const bm = new THREE.MeshStandardMaterial({ color: 0x2a2d33, side: THREE.DoubleSide, roughness: 0.8 });
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.3, 0, 0, -0.3, 1.4, 0, -0.1], 3));
    wing.computeVertexNormals();
    this.flocks = [];
    for (let f = 0; f < 3; f++) {
      const flock = { c: new THREE.Vector3(), a: rnd() * 6, r: 40 + rnd() * 50, h: 30 + rnd() * 25, sp: 0.25 + rnd() * 0.2, birds: [] };
      for (let b = 0; b < 6; b++) {
        const bird = new THREE.Group();
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.9, 5), bm); body.rotation.x = Math.PI / 2; bird.add(body);
        const l = new THREE.Mesh(wing, bm), r = new THREE.Mesh(wing, bm); r.scale.x = -1;
        bird.add(l, r);
        bird.userData = { l, r, off: new THREE.Vector3((b % 3 - 1) * 2.5, (b % 2) * 1.2, -Math.floor(b / 2) * 2.2), ph: rnd() * 6 };
        this.g.add(bird);
        flock.birds.push(bird);
      }
      this.flocks.push(flock);
    }
    // tumbleweeds
    const tm = new THREE.MeshStandardMaterial({ color: 0xb08a58, roughness: 1 });
    const parts = [];
    for (let k = 0; k < 7; k++) { const t = new THREE.TorusGeometry(0.55, 0.035, 4, 14); t.rotateX(k * 0.9); t.rotateY(k * 1.7); parts.push(t); }
    this.weeds = [];
    for (let i = 0; i < 6; i++) {
      const w = new THREE.Group();
      for (const p of parts) w.add(new THREE.Mesh(p, tm));
      w.visible = false;
      this.g.add(w);
      this.weeds.push({ m: w, v: new THREE.Vector3(), vy: 0, y: 0, alive: false });
    }
    this.wind = new THREE.Vector3(4.5, 0, 2.2);
  }
  reset() { for (const w of this.weeds) { w.alive = false; w.m.visible = false; } }
  update(dt, px, pz) {
    const t = this.world.time;
    for (const c of this.clouds) {
      c.position.x += dt * 3;
      if (c.position.x - px > 900) c.position.x -= 1800; if (px - c.position.x > 900) c.position.x += 1800;
      if (c.position.z - pz > 900) c.position.z -= 1800; if (pz - c.position.z > 900) c.position.z += 1800;
    }
    for (const f of this.flocks) {
      f.c.lerp(new THREE.Vector3(px, 0, pz), Math.min(1, dt * 0.05));
      if (f.c.distanceTo(new THREE.Vector3(px, 0, pz)) > 300) f.c.set(px, 0, pz);
      f.a += dt * f.sp;
      const cx = f.c.x + Math.cos(f.a) * f.r, cz = f.c.z + Math.sin(f.a) * f.r;
      const head = f.a + Math.PI / 2;
      const base = heightAt(cx, cz) + f.h;
      for (const b of f.birds) {
        const o = b.userData.off;
        const ch = Math.cos(head), sh = Math.sin(head);
        b.position.set(cx + o.x * ch + o.z * sh, base + o.y, cz - o.x * sh + o.z * ch);
        b.rotation.y = Math.atan2(-Math.sin(f.a), Math.cos(f.a)) + Math.PI;
        const flap = Math.sin(t * 9 + b.userData.ph) * 0.6;
        b.userData.l.rotation.z = flap; b.userData.r.rotation.z = -flap;
      }
    }
    // tumbleweeds roll across the desert near the player
    const w = biomeAt(px, pz, {});
    for (const tw of this.weeds) {
      if (!tw.alive) {
        if (w.desert > 0.6 && Math.random() < dt * 0.6) {
          const a = Math.random() * Math.PI * 2;
          const x = px - this.wind.x * 8 + Math.cos(a) * 50, z = pz - this.wind.z * 8 + Math.sin(a) * 50;
          tw.m.position.set(x, heightAt(x, z) + 0.6, z);
          tw.v.copy(this.wind).multiplyScalar(0.8 + Math.random() * 0.6);
          tw.vy = 0; tw.alive = true; tw.m.visible = true; tw.life = 25;
        }
        continue;
      }
      tw.life -= dt;
      const p = tw.m.position;
      p.x += tw.v.x * dt; p.z += tw.v.z * dt;
      tw.vy -= 14 * dt; p.y += tw.vy * dt;
      const gh = heightAt(p.x, p.z) + 0.6;
      if (p.y < gh) { p.y = gh; tw.vy = 2 + Math.random() * 3.5; }
      tw.m.rotation.x += tw.v.z * dt * 1.6; tw.m.rotation.z -= tw.v.x * dt * 1.6;
      if (tw.life < 0 || Math.hypot(p.x - px, p.z - pz) > 160) { tw.alive = false; tw.m.visible = false; }
    }
  }
}

export { LANDMARKS };
void markShared; void loadedEdges; void CELL;
