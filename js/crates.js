import * as THREE from 'three';
import { ITEMS, RARITIES } from './data.js';
import { mat, rboxG, T, envFor, makePart, snapshot, initTextures } from './models.js';

// ---------------------------------------------------------------- crate models
const g = {
  box: (w, h, d) => new THREE.BoxGeometry(w, h, d),
  cyl: (a, b, h, s = 16) => new THREE.CylinderGeometry(a, b, h, s),
};
function add(parent, geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
}
function labelTex(text, bg, fg, w = 256, h = 96, font = 'Bungee, Impact, sans-serif') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(6, 6, w - 12, h - 12);
  x.fillStyle = fg; x.font = `${Math.round(h * 0.48)}px ${font}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, w / 2, h / 2 + 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function checkerTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 32;
  const x = c.getContext('2d');
  for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'; x.fillRect(i * 8, j * 8, 8, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter;
  return t;
}
const labelCache = new Map();
const label = (k, ...a) => { if (!labelCache.has(k)) labelCache.set(k, labelTex(...a)); return labelCache.get(k); };

function lockAt(parent, m, x, y, z, s = 1) {
  add(parent, rboxG(0.18 * s, 0.2 * s, 0.08 * s, 0.03), m, x, y, z);
  const shackle = add(parent, new THREE.TorusGeometry(0.06 * s, 0.018 * s, 8, 16, Math.PI), m, x, y + 0.1 * s, z);
  void shackle;
  add(parent, g.cyl(0.02 * s, 0.02 * s, 0.02, 8), mat(0x111111), x, y - 0.03 * s, z + 0.045 * s, Math.PI / 2);
}

// Each crate: ~1.0 wide, sits on y=0. Returns group with a `lid` pivot (rotates on x at the back edge).
export function makeCrate(c) {
  initTextures();
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const lid = new THREE.Group(); lid.name = 'lid'; root.add(lid);
  const lidInner = new THREE.Group(); lid.add(lidInner);
  lid.position.set(0, 0.78, -0.5);
  lidInner.position.set(0, 0, 0.5); // so lid children use crate-centred coords at lid height
  const glowParts = [];
  switch (c.id) {
    case 'rusty': {
      const wood = mat(0xb07a48, { map: T.wood.map, normalMap: T.wood.normalMap, rough: 0.85, ns: 1.5 });
      const rust = mat(0x8a6a58, { map: T.rust.map, normalMap: T.rust.normalMap, metal: 0.6, rough: 0.6, ns: 1.4 });
      add(body, rboxG(1, 0.78, 1, 0.03), wood, 0, 0.39, 0);
      add(lidInner, rboxG(1.04, 0.14, 1.04, 0.03), wood, 0, 0.07, 0);
      for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) add(body, g.box(0.14, 0.8, 0.14), rust, x, 0.4, z);
      for (const y of [0.12, 0.66]) { add(body, g.box(1.06, 0.07, 0.04), rust, 0, y, 0.51); add(body, g.box(1.06, 0.07, 0.04), rust, 0, y, -0.51); add(body, g.box(0.04, 0.07, 1.06), rust, 0.51, y, 0); add(body, g.box(0.04, 0.07, 1.06), rust, -0.51, y, 0); }
      add(lidInner, g.box(1.08, 0.05, 0.12), rust, 0, 0.1, 0);
      add(body, g.box(0.42, 0.16, 0.01), new THREE.MeshStandardMaterial({ map: label('rusty', 'SCRAP', '#d9c7a4', '#3a2a1a'), roughness: 0.9 }), 0, 0.4, 0.515);
      lockAt(root, mat(0x7a5a3a, { metal: 0.8, rough: 0.5 }), 0, 0.68, 0.54);
      break;
    }
    case 'workshop': {
      const blue = mat(0x2f6fd0, { metal: 0.55, rough: 0.3, clear: 0.6 });
      const dark = mat(0x1c2230, { metal: 0.5, rough: 0.5 });
      add(body, rboxG(1.04, 0.74, 0.86, 0.06), blue, 0, 0.39, 0);
      for (let i = 0; i < 3; i++) {
        add(body, rboxG(0.94, 0.18, 0.02, 0.01), dark, 0, 0.16 + i * 0.22, 0.435);
        add(body, rboxG(0.3, 0.04, 0.05, 0.015), mat(0xe8ecf0, { metal: 1, rough: 0.15 }), 0, 0.2 + i * 0.22, 0.46);
      }
      add(lidInner, rboxG(1.06, 0.14, 0.88, 0.06), blue, 0, 0.06, 0);
      const handle = mat(0x1c1d22, { rough: 0.5 });
      add(lidInner, g.box(0.5, 0.05, 0.08), handle, 0, 0.24, 0);
      for (const x of [-0.25, 0.25]) add(lidInner, g.box(0.05, 0.14, 0.08), handle, x, 0.18, 0);
      for (const x of [-0.38, 0.38]) add(body, rboxG(0.12, 0.14, 0.06, 0.02), mat(0xe8ecf0, { metal: 1, rough: 0.15 }), x, 0.74, 0.45);
      for (const x of [-0.45, 0.45]) for (const z of [-0.35, 0.35]) add(body, g.cyl(0.05, 0.06, 0.04, 10), handle, x, 0.02, z);
      add(body, g.box(0.5, 0.12, 0.01), new THREE.MeshStandardMaterial({ map: label('workshop', 'WORKSHOP', '#f4efe6', '#2f6fd0'), roughness: 0.5 }), 0, 0.64, 0.436);
      break;
    }
    case 'tuner': {
      const carbon = mat(0x2a6a3a, { map: T.carbon.map, normalMap: T.carbon.normalMap, metal: 0.3, rough: 0.3, clear: 1, ns: 0.6 });
      const neon = mat(0x9dff9a, { emissive: 0x3cff6a, ei: 2.2 });
      const chrome = mat(0xe8ecf0, { metal: 1, rough: 0.12 });
      add(body, rboxG(1.02, 0.72, 0.9, 0.09), carbon, 0, 0.38, 0);
      add(lidInner, rboxG(1.04, 0.16, 0.92, 0.07), carbon, 0, 0.06, 0);
      for (const y of [0.05, 0.71]) { glowParts.push(add(body, g.box(1.0, 0.025, 0.025), neon, 0, y, 0.46)); glowParts.push(add(body, g.box(0.025, 0.025, 0.88), neon, 0.52, y, 0)); glowParts.push(add(body, g.box(0.025, 0.025, 0.88), neon, -0.52, y, 0)); }
      for (const x of [-0.5, 0.5]) for (const z of [-0.44, 0.44]) for (const y of [0.06, 0.7]) add(body, new THREE.SphereGeometry(0.07, 12, 8), chrome, x, y, z);
      // gear badge
      const gear = add(body, g.cyl(0.16, 0.16, 0.03, 10), chrome, 0, 0.4, 0.46, Math.PI / 2);
      void gear;
      add(body, g.cyl(0.07, 0.07, 0.04, 16), neon, 0, 0.4, 0.47, Math.PI / 2);
      glowParts.push(add(lidInner, g.box(0.7, 0.02, 0.04), neon, 0, 0.15, 0.3));
      break;
    }
    case 'pro': {
      const plate = mat(0x4a2f7a, { metal: 0.7, rough: 0.35 });
      const guard = mat(0x1d1a26, { metal: 0.6, rough: 0.45 });
      const glow = mat(0xd9a8ff, { emissive: 0xa050ff, ei: 2.4 });
      add(body, rboxG(1, 0.76, 1, 0.04), plate, 0, 0.38, 0);
      // hex studs on the faces
      for (const [nx, nz, ry] of [[0, 1, 0], [0, -1, Math.PI], [1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2]]) {
        for (let i = -1; i <= 1; i++) for (let j = 0; j < 2; j++) {
          const h = add(body, g.cyl(0.12, 0.12, 0.04, 6), plate, nx * 0.51 + (nz ? i * 0.28 : 0), 0.24 + j * 0.3, nz * 0.51 + (nx ? i * 0.28 : 0), Math.PI / 2, 0, 0);
          h.rotation.set(0, ry, 0); h.rotateX(Math.PI / 2);
        }
      }
      for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { add(body, rboxG(0.2, 0.84, 0.2, 0.05), guard, x, 0.4, z); }
      add(lidInner, rboxG(1.06, 0.16, 1.06, 0.05), guard, 0, 0.07, 0);
      glowParts.push(add(lidInner, g.box(1.0, 0.03, 0.03), glow, 0, 0.0, 0.53));
      const win = add(body, rboxG(0.4, 0.24, 0.04, 0.03), glow, 0, 0.38, 0.52); glowParts.push(win);
      add(lidInner, g.cyl(0.18, 0.2, 0.06, 6), plate, 0, 0.17, 0);
      break;
    }
    case 'racing': {
      const red = mat(0xd8262a, { metal: 0.3, rough: 0.3, clear: 1 });
      const alu = mat(0xd5dbe2, { metal: 0.95, rough: 0.25 });
      const chrome = mat(0xf2f4f6, { metal: 1, rough: 0.08 });
      add(body, rboxG(1.04, 0.76, 0.92, 0.04), red, 0, 0.38, 0);
      for (const y of [0.02, 0.74]) for (const [w, d, x, z] of [[1.08, 0.05, 0, 0.47], [1.08, 0.05, 0, -0.47], [0.05, 0.96, 0.53, 0], [0.05, 0.96, -0.53, 0]]) add(body, g.box(w, 0.05, d), alu, x, y, z);
      for (const x of [-0.53, 0.53]) for (const z of [-0.47, 0.47]) for (const y of [0.02, 0.74]) add(body, new THREE.SphereGeometry(0.06, 12, 8), chrome, x, y, z);
      const ck = new THREE.MeshStandardMaterial({ map: checkerTex(), roughness: 0.4 });
      add(body, g.box(1.05, 0.14, 0.93), ck, 0, 0.4, 0);
      add(lidInner, rboxG(1.06, 0.14, 0.94, 0.04), red, 0, 0.06, 0);
      add(lidInner, g.box(0.24, 0.04, 0.7), mat(0xf4f4f4, { rough: 0.4 }), 0, 0.14, 0);
      add(body, g.cyl(0.13, 0.13, 0.01, 24), new THREE.MeshStandardMaterial({ map: label('race1', '1', '#f4f4f4', '#d8262a', 96, 96), roughness: 0.4 }), 0, 0.6, 0.465, Math.PI / 2);
      for (const x of [-0.3, 0.3]) add(body, rboxG(0.14, 0.12, 0.05, 0.02), chrome, x, 0.72, 0.47);
      break;
    }
    case 'legend': {
      const wood = mat(0x5a2a1a, { map: T.wood.map, normalMap: T.wood.normalMap, rough: 0.55, clear: 0.6 });
      const gold = mat(0xffc23a, { metal: 1, rough: 0.18 });
      const gem = mat(0xff5aa0, { emissive: 0xff2080, ei: 1.6, metal: 0.2, rough: 0.1 });
      const gem2 = mat(0x6ad8ff, { emissive: 0x20a0ff, ei: 1.6, metal: 0.2, rough: 0.1 });
      add(body, rboxG(1.04, 0.7, 0.86, 0.04), wood, 0, 0.35, 0);
      // domed lid
      const dome = new THREE.CylinderGeometry(0.43, 0.43, 1.04, 24, 1, false, 0, Math.PI);
      add(lidInner, dome, wood, 0, 0, 0, 0, 0, Math.PI / 2).rotation.set(0, 0, Math.PI / 2);
      lid.position.set(0, 0.7, -0.43); lidInner.position.set(0, 0, 0.43);
      for (const x of [-0.42, 0, 0.42]) {
        add(body, g.box(0.09, 0.72, 0.9), gold, x, 0.36, 0);
        const band = new THREE.CylinderGeometry(0.45, 0.45, 0.09, 24, 1, true, 0, Math.PI);
        add(lidInner, band, gold, x, 0, 0, 0, 0, Math.PI / 2).rotation.set(0, 0, Math.PI / 2);
      }
      for (const x of [-0.52, 0.52]) for (const z of [-0.43, 0.43]) add(body, rboxG(0.12, 0.74, 0.12, 0.03), gold, x, 0.36, z);
      add(body, rboxG(0.24, 0.3, 0.06, 0.04), gold, 0, 0.56, 0.45);
      glowParts.push(add(body, new THREE.OctahedronGeometry(0.07), gem, 0, 0.58, 0.5));
      for (const x of [-0.42, 0.42]) glowParts.push(add(body, new THREE.OctahedronGeometry(0.05), gem2, x, 0.3, 0.47));
      for (const x of [-0.42, 0.42]) glowParts.push(add(lidInner, new THREE.OctahedronGeometry(0.05), gem, x, 0.45, 0));
      break;
    }
  }
  root.userData.glowParts = glowParts;
  root.userData.crate = c;
  return root;
}

const crateIconCache = new Map();
export function crateIcon(c) {
  if (crateIconCache.has(c.id)) return crateIconCache.get(c.id);
  const o = makeCrate(c);
  o.position.y = -0.42; o.rotation.y = 0.3;
  const url = snapshot(o, { dist: 3.4, y: 0.1 });
  crateIconCache.set(c.id, url);
  return url;
}

// ---------------------------------------------------------------- 3D stage (shop preview + crate opening)
function sparkTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.scene.environment = envFor(this.renderer);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x303040, 0.8));
    const key = new THREE.DirectionalLight(0xfff4e0, 2.4); key.position.set(3, 6, 4); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2 });
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fd8ff, 1.4); rim.position.set(-4, 3, -4); this.scene.add(rim);
    this.accent = new THREE.PointLight(0xffffff, 0, 6); this.accent.position.set(0, 1.4, 0.6); this.scene.add(this.accent);
    // turntable
    this.table = new THREE.Group(); this.scene.add(this.table);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.12, 48), mat(0x2a3142, { metal: 0.6, rough: 0.35 }));
    disc.position.y = -0.06; disc.receiveShadow = true; this.scene.add(disc);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.025, 8, 64), new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
    this.ring.rotation.x = Math.PI / 2; this.ring.position.y = 0.005; this.scene.add(this.ring);
    // beam + sparks for crate openings
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 6, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.beam.position.y = 3; this.scene.add(this.beam);
    const n = 90;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.sparks = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.12, map: sparkTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff }));
    this.sparks.frustumCulled = false; this.sparks.visible = false; this.scene.add(this.sparks);
    this.sparkVel = new Float32Array(n * 3);
    this.obj = null;
    this.spin = 0.6;
    this.running = false;
    this.seq = null;
    this.zoom = 3.6;
    this.loop = this.loop.bind(this);
  }
  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio())) this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  setObject(obj, { zoom = 3.6, y = 0.45, ring = 0xff7a1a } = {}) {
    if (this.obj) this.table.remove(this.obj);
    this.obj = obj;
    this.zoom = zoom; this.lookY = y;
    this.ring.material.color.set(ring);
    if (obj) this.table.add(obj);
  }
  start() { if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(this.loop); } }
  stop() { this.running = false; }
  dispose() { this.stop(); this.renderer.dispose(); this.renderer.forceContextLoss?.(); }
  loop(now) {
    if (!this.running) return;
    if (!this.canvas.isConnected) { this.dispose(); return; }
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.resize();
    this.table.rotation.y += dt * this.spin;
    const t = now / 1000;
    if (this.obj && this.obj.userData.glowParts) for (const p of this.obj.userData.glowParts) p.material.emissiveIntensity = 1.6 + Math.sin(t * 4) * 0.8;
    if (this.seq) this.seq(dt);
    this.camera.position.set(0, this.zoom * 0.42 + (this.lookY || 0.45), this.zoom);
    this.camera.lookAt(0, this.lookY || 0.45, 0);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.loop);
  }

  // Shake, burst open, beam of light, then the best engine rises out.
  openCrate(crate, ids, onReveal) {
    const crateObj = makeCrate(crate);
    this.setObject(crateObj, { zoom: 4.2, y: 0.6, ring: crate.color });
    this.spin = 0;
    this.table.rotation.y = 0.25;
    const best = ids.reduce((a, b) => (RARITIES.findIndex((r) => r.id === ITEMS[b].rarity) > RARITIES.findIndex((r) => r.id === ITEMS[a].rarity) ? b : a), ids[0]);
    const rar = RARITIES.find((r) => r.id === ITEMS[best].rarity);
    const col = new THREE.Color(rar.color);
    const lid = crateObj.getObjectByName('lid');
    let t = 0, phase = 0, engine = null;
    const pos = this.sparks.geometry.attributes.position.array;
    this.beam.material.color.copy(col);
    this.sparks.material.color.copy(col);
    this.accent.color.copy(col);
    this.seq = (dt) => {
      t += dt;
      if (phase === 0) {
        const k = Math.min(1, t / 1.3);
        crateObj.position.x = Math.sin(t * 60) * 0.03 * k;
        crateObj.rotation.z = Math.sin(t * 47) * 0.04 * k;
        crateObj.position.y = Math.abs(Math.sin(t * 20)) * 0.03 * k;
        this.accent.intensity = k * 6;
        if (t > 1.3) {
          phase = 1; t = 0;
          crateObj.position.set(0, 0, 0); crateObj.rotation.z = 0;
          this.sparks.visible = true;
          for (let i = 0; i < pos.length / 3; i++) {
            pos[i * 3] = (Math.random() - 0.5) * 0.4; pos[i * 3 + 1] = 0.8; pos[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
            const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 2.5;
            this.sparkVel[i * 3] = Math.cos(a) * s; this.sparkVel[i * 3 + 1] = 2 + Math.random() * 4; this.sparkVel[i * 3 + 2] = Math.sin(a) * s;
          }
          engine = makePart(best);
          engine.scale.setScalar(0.01);
          engine.position.y = 0.5;
          this.table.add(engine);
        }
      } else {
        const k = Math.min(1, t / 0.35);
        lid.rotation.x = -k * 1.9;
        this.beam.material.opacity = Math.max(0, 0.55 * (1 - t / 2.2));
        this.accent.intensity = 6 + Math.sin(t * 6) * 2;
        for (let i = 0; i < pos.length / 3; i++) {
          this.sparkVel[i * 3 + 1] -= 6 * dt;
          pos[i * 3] += this.sparkVel[i * 3] * dt; pos[i * 3 + 1] += this.sparkVel[i * 3 + 1] * dt; pos[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
        }
        this.sparks.geometry.attributes.position.needsUpdate = true;
        const e = Math.min(1, t / 0.9);
        const ease = 1 - Math.pow(1 - e, 3);
        engine.scale.setScalar(0.01 + ease * 0.99);
        engine.position.y = 0.5 + ease * 1.0;
        engine.rotation.y += dt * 2.4;
        crateObj.position.y = -ease * 0.2;
        if (phase === 1 && t > 1.0) { phase = 2; onReveal && onReveal(best); }
        if (t > 2.4) this.sparks.visible = false;
      }
    };
    this.start();
  }
  endSequence() {
    this.seq = null; this.spin = 0.6; this.beam.material.opacity = 0; this.sparks.visible = false; this.accent.intensity = 0;
  }
}
