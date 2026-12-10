import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { ITEMS } from './data.js';
import { state, GRID, count, addItem, removeItem, commit } from './state.js';
import { makePart, ghostify, mat, TEX } from './models.js';
import { sfx } from './audio.js';

const LIFT = 0.7; // build plate height above the floor
const key = (x, y, z) => `${x},${y},${z}`;

export class Garage {
  constructor(renderer, hooks) {
    this.renderer = renderer;
    this.hooks = hooks; // { onBuildChanged, toast }
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf3c58c);
    this.scene.fog = new THREE.Fog(0xf3c58c, 60, 160);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
    this.camera.position.set(12, 9, 13);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.target.set(0, 1.5, 0);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 40;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.enabled = false;

    this.tool = 'build';
    this.selected = null;
    this.rot = 0;
    this.paint = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.partsGroup = new THREE.Group();
    this.partsGroup.position.y = LIFT;
    this.scene.add(this.partsGroup);
    this.meshes = new Map();
    this.ghost = null;
    this.ghostKey = '';
    this.active = false;
    this.buildEnvironment();
    this.bindPointer();
    this.rebuild();
  }

  buildEnvironment() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xfff1dc, 0x8a6a50, 1.5));
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.4);
    sun.position.set(-14, 22, -10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 60 });
    sun.shadow.bias = -0.0005;
    s.add(sun);

    // desert floor
    const ground = new THREE.Mesh(new THREE.CircleGeometry(160, 48), mat(0xe3b679, { rough: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);
    // concrete workshop pad
    const padTex = TEX.metal.clone();
    padTex.repeat.set(6, 6);
    padTex.needsUpdate = true;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(26, 0.3, 30), mat(0x8f8a84, { map: padTex, rough: 0.9 }));
    pad.position.y = 0.15 - 0.15;
    pad.receiveShadow = true;
    s.add(pad);
    // painted lines
    const stripe = mat(0xffc23a, { rough: 0.7 });
    for (const x of [-12.5, 12.5]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 30), stripe);
      l.position.set(x, 0.16, 0); s.add(l);
    }
    // the lift / build plate
    const w = GRID.maxX - GRID.minX + 1, d = GRID.maxZ - GRID.minZ + 1;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), mat(0x2c3e5a, { metal: 0.3, rough: 0.6 }));
    plate.position.set((GRID.minX + GRID.maxX) / 2, LIFT - 0.1, (GRID.minZ + GRID.maxZ) / 2);
    plate.receiveShadow = true;
    plate.name = 'plate';
    s.add(plate);
    this.plate = plate;
    const grid = new THREE.GridHelper(Math.max(w, d), Math.max(w, d), 0x8fb4e8, 0x4d6a92);
    grid.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
    grid.position.set(plate.position.x, LIFT + 0.005, plate.position.z);
    grid.material.transparent = true; grid.material.opacity = 0.55;
    s.add(grid);
    this.grid = grid;
    // lift pillars
    for (const x of [GRID.minX - 0.3, GRID.maxX + 0.3]) for (const z of [GRID.minZ, GRID.maxZ]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.4, LIFT, 0.4), mat(0xffc23a, { metal: 0.3, rough: 0.5 }));
      p.position.set(x, LIFT / 2, z); p.castShadow = true; s.add(p);
    }
    // forward arrow on the plate
    const tri = new THREE.Shape();
    tri.moveTo(-0.9, 0); tri.lineTo(0.9, 0); tri.lineTo(0, 1.3); tri.closePath();
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(tri), mat(0xff7a1a, { rough: 0.6 }));
    arrow.rotation.x = Math.PI / 2; // shape +y becomes world +z (forward)
    arrow.position.set(0, 0.17, GRID.maxZ + 1);
    arrow.material.side = THREE.DoubleSide;
    s.add(arrow);

    // workshop shed: back wall, roof posts, props
    const wood = mat(0xb27a46, { map: TEX.wood, rough: 0.85 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(26, 7, 0.4), wood);
    wall.position.set(0, 3.5, -15.2); wall.castShadow = wall.receiveShadow = true; s.add(wall);
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7, 12), wood);
    side.position.set(13.2, 3.5, -9.2); side.castShadow = true; s.add(side);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(27, 0.4, 7), mat(0x2f5d8a, { rough: 0.6 }));
    roof.position.set(0, 7.2, -12.2); roof.rotation.x = -0.12; roof.castShadow = true; s.add(roof);
    // sign on wall
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#1b1f2a'; g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#ff7a1a'; g.font = 'bold 64px Bungee, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('BUILDCAR', 256, 56);
    g.fillStyle = '#f4efe6'; g.font = 'bold 20px sans-serif'; g.fillText('DUST ROAD GARAGE', 256, 104);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), new THREE.MeshBasicMaterial({ map: tex }));
    sign.position.set(0, 5, -14.95); s.add(sign);
    this.signTex = tex;
    // tyre stack and drums
    const tyre = mat(0x222226, { rough: 0.95 });
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.25, 8, 16), tyre);
      t.rotation.x = Math.PI / 2; t.position.set(-10.5, 0.25 + i * 0.48, -12.5); t.castShadow = true; s.add(t);
    }
    const drumM = [mat(0x2e8a6a, { metal: 0.3, rough: 0.5 }), mat(0xd8352a, { metal: 0.3, rough: 0.5 }), mat(0x3a7be8, { metal: 0.3, rough: 0.5 })];
    [[9.5, -12.5], [10.6, -12.2], [10.1, -11.1]].forEach(([x, z], i) => {
      const d = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.2, 16), drumM[i]);
      d.position.set(x, 0.6, z); d.castShadow = true; s.add(d);
    });
    // workbench
    const bench = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 1.4), wood);
    bench.position.set(-5, 1.1, -14); bench.castShadow = true; s.add(bench);
    for (const x of [-6.8, -3.2]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.1, 1.2), wood); l.position.set(x, 0.55, -14); s.add(l); }
    // distant mesas
    const mm = mat(0xc0683f, { rough: 1, flat: true });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      const h = 20 + ((i * 37) % 30);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(14 + (i % 3) * 6, 20 + (i % 4) * 5, h, 7), mm);
      m.position.set(Math.cos(a) * 120, h / 2 - 4, Math.sin(a) * 120);
      s.add(m);
    }
  }

  bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      down = { x: e.clientX, y: e.clientY, button: e.button, t: performance.now() };
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.setPointer(e);
      this.updateGhost();
    });
    el.addEventListener('pointerup', (e) => {
      if (!this.active || !down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const button = down.button;
      down = null;
      if (moved > 6) return;
      this.setPointer(e);
      if (button === 2) this.eraseAt();
      else if (button === 0) {
        if (this.tool === 'erase') this.eraseAt();
        else if (this.tool === 'paint') this.paintAt();
        else this.placeAt();
      }
      this.updateGhost();
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerleave', () => this.clearGhost());
  }

  setPointer(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  pick() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([this.partsGroup, this.plate], true);
    for (const h of hits) {
      if (h.object === this.plate) {
        const p = h.point;
        return { cell: null, target: { x: Math.round(p.x), y: 0, z: Math.round(p.z) } };
      }
      let o = h.object;
      while (o && !o.userData.cellKey) o = o.parent;
      if (!o) continue;
      const c = o.userData.cell;
      // which face did we hit? use the hit point relative to the cell centre
      const local = h.point.clone();
      this.partsGroup.worldToLocal(local);
      const dx = local.x - c.x, dy = local.y - (c.y + 0.5), dz = local.z - c.z;
      const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
      let n;
      if (ax >= ay && ax >= az) n = [Math.sign(dx), 0, 0];
      else if (ay >= az) n = [0, Math.sign(dy), 0];
      else n = [0, 0, Math.sign(dz)];
      return { cell: c, target: { x: c.x + n[0], y: c.y + n[1], z: c.z + n[2] } };
    }
    return null;
  }

  inBounds(t) {
    return t.x >= GRID.minX && t.x <= GRID.maxX && t.y >= GRID.minY && t.y <= GRID.maxY && t.z >= GRID.minZ && t.z <= GRID.maxZ;
  }
  occupied(t) {
    return this.meshes.has(key(t.x, t.y, t.z));
  }

  placeAt() {
    if (!this.selected) { this.hooks.toast('Pick a part from the hotbar first'); return; }
    const hit = this.pick();
    if (!hit) return;
    const t = hit.target;
    if (!this.inBounds(t)) { this.hooks.toast('Outside the build area'); sfx('error'); return; }
    if (this.occupied(t)) return;
    if (count(this.selected) <= 0) { this.hooks.toast('None left: buy more in the Shop'); sfx('error'); return; }
    removeItem(this.selected, 1);
    const d = ITEMS[this.selected];
    const part = { x: t.x, y: t.y, z: t.z, id: this.selected, rot: d.cat === 'wheel' ? 0 : this.rot };
    if (this.paint != null && d.paintable) part.color = this.paint;
    state.build.push(part);
    sfx('place');
    this.afterChange();
  }

  eraseAt() {
    const hit = this.pick();
    if (!hit || !hit.cell) return;
    const c = hit.cell;
    const i = state.build.findIndex((p) => p.x === c.x && p.y === c.y && p.z === c.z);
    if (i < 0) return;
    const [p] = state.build.splice(i, 1);
    addItem(p.id, 1);
    sfx('erase');
    this.afterChange();
  }

  paintAt() {
    const hit = this.pick();
    if (!hit || !hit.cell) return;
    const c = hit.cell;
    const p = state.build.find((q) => q.x === c.x && q.y === c.y && q.z === c.z);
    if (!p) return;
    if (!ITEMS[p.id].paintable) { this.hooks.toast('That part can’t be painted'); return; }
    if (this.paint == null) delete p.color; else p.color = this.paint;
    sfx('paint');
    this.afterChange();
  }

  clearAll() {
    for (const p of state.build) addItem(p.id, 1);
    state.build = [];
    this.afterChange();
  }

  afterChange() {
    this.rebuild();
    commit();
    this.hooks.onBuildChanged();
  }

  rebuild() {
    for (const [, m] of this.meshes) this.partsGroup.remove(m);
    this.meshes.clear();
    for (const p of state.build) {
      const m = makePart(p.id, { color: p.color, rot: p.rot });
      m.position.set(p.x, p.y + 0.5, p.z);
      m.userData.cellKey = key(p.x, p.y, p.z);
      m.userData.cell = { x: p.x, y: p.y, z: p.z };
      const d = ITEMS[p.id];
      if (d.cat === 'wheel') {
        const wg = m.getObjectByName('wheel');
        wg.position.y = -Math.max(0.05, 0.65 - 0.5 * d.r);
        // push the tyre outward if there is frame next to it
        const left = this.hasPart(p.x + 1, p.y, p.z), right = this.hasPart(p.x - 1, p.y, p.z);
        if (left && !right) wg.position.x = -0.1; else if (right && !left) wg.position.x = 0.1;
      }
      this.partsGroup.add(m);
      this.meshes.set(m.userData.cellKey, m);
    }
    this.clearGhost();
  }
  hasPart(x, y, z) {
    return state.build.some((p) => p.x === x && p.y === y && p.z === z);
  }

  clearGhost() {
    if (this.ghost) { this.partsGroup.remove(this.ghost); this.ghost = null; this.ghostKey = ''; }
  }
  updateGhost() {
    if (this.tool !== 'build' || !this.selected) { this.clearGhost(); this.highlight(null); return; }
    const hit = this.pick();
    if (!hit) { this.clearGhost(); return; }
    const t = hit.target;
    const ok = this.inBounds(t) && !this.occupied(t) && count(this.selected) > 0;
    if (!this.inBounds(t) || this.occupied(t)) { this.clearGhost(); return; }
    const k = `${key(t.x, t.y, t.z)}|${this.selected}|${this.rot}|${ok}`;
    if (k === this.ghostKey) return;
    this.clearGhost();
    const d = ITEMS[this.selected];
    const g = ghostify(makePart(this.selected, { rot: d.cat === 'wheel' ? 0 : this.rot }), ok);
    g.position.set(t.x, t.y + 0.5, t.z);
    if (d.cat === 'wheel') g.getObjectByName('wheel').position.y = -Math.max(0.05, 0.65 - 0.5 * d.r);
    this.partsGroup.add(g);
    this.ghost = g;
    this.ghostKey = k;
  }
  highlight() {}

  setTool(t) { this.tool = t; this.updateGhost(); }
  select(id) { this.selected = id; this.tool = 'build'; this.updateGhost(); }
  rotate() { this.rot = (this.rot + 1) % 4; this.ghostKey = ''; this.updateGhost(); sfx('click'); }

  enter() {
    this.active = true;
    this.controls.enabled = true;
    this.rebuild();
  }
  exit() {
    this.active = false;
    this.controls.enabled = false;
    this.clearGhost();
  }
  update() {
    this.controls.update();
  }
  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
