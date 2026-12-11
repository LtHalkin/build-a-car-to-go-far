import * as THREE from 'three';
import { ITEMS, CRATES } from './data.js';
import { state, GRID, count, addItem, removeItem, commit } from './state.js';
import { makePart, ghostify, mat, T, envFor, rboxG, bake, matteify, shadowProxy } from './models.js';
import { makeCrate } from './crates.js';
import { makeAvatar } from './avatar.js';
import { sfx } from './audio.js';

const LIFT = 0.5; // build pad height
const key = (x, y, z) => `${x},${y},${z}`;
const R = 0.38, H = 1.95, STEP = 0.6; // player capsule-ish box
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  t.userData.canvas = c;
  return t;
}
function signTexture(text, sub, bg = '#1b1f2a', fg = '#ff7a1a', w = 512, h = 160) {
  return canvasTexture(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = fg; g.font = `${Math.round(h * 0.38)}px Bungee, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, sub ? h * 0.42 : h / 2);
    if (sub) { g.fillStyle = '#f4efe6'; g.font = `bold ${Math.round(h * 0.13)}px Rubik, sans-serif`; g.fillText(sub, w / 2, h * 0.76); }
  });
}
function stripeTexture(a, b, n = 8) {
  const t = canvasTexture(256, 32, (g, w, h) => { for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? b : a; g.fillRect((i * w) / n, 0, w / n, h); } });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
function hazardTexture() {
  const t = canvasTexture(128, 32, (g, w, h) => {
    g.fillStyle = '#1b1f2a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffc23a';
    for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill(); }
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

const PICK_LAYER = 2; // parts as click targets only (drawn through the merged car view)
const SHADOW_LAYER = 1; // drawn only by the sun's shadow camera

export class Garage {
  constructor(renderer, hooks) {
    this.renderer = renderer;
    this.hooks = hooks; // { onBuildChanged, toast, openShop(tab, sel), openMerge(), drive() }
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf1c792);
    this.scene.fog = new THREE.Fog(0xf1c792, 90, 260);
    this.scene.environment = envFor(renderer);
    this.scene.environmentIntensity = 0.55;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 290); // just past the fog: nothing further is visible

    this.tool = 'build';
    this.selected = null;
    this.rot = 0;
    this.paint = null;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.enable(PICK_LAYER);
    this.pointer = new THREE.Vector2(-9, -9);
    this.pointerInside = false;
    this.partsGroup = new THREE.Group();
    this.partsGroup.position.y = LIFT;
    this.scene.add(this.partsGroup);
    this.meshes = new Map();
    this.ghost = null;
    this.ghostKey = '';
    this.active = false;
    this.colliders = [];
    this.extraColliders = []; // neighbours' plots on Garage Row
    this.bounds = { minX: -37, maxX: 37, minZ: -34, maxZ: 30 };
    this.partColliders = [];
    this.prompts = [];
    this.animated = [];
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.jumpQueued = false;
    this.autoCam = false;
    this.dragging = false;

    this.player = { pos: new THREE.Vector3(0, 0, 16), vel: new THREE.Vector3(), yaw: Math.PI, grounded: true, height: 0 };
    this.cam = { yaw: 0.35, pitch: 0.45, dist: 16, target: new THREE.Vector3(), smooth: new THREE.Vector3(0, 1.7, 16) };
    this.avatar = makeAvatar({ shirt: '#2e6be0', accent: '#ff7a1a', label: 'B' });
    this.scene.add(this.avatar);

    this.buildEnvironment();
    this.bakeStatic();
    this.bindPointer();
    this.bindKeys();
    this.rebuild();
  }

  // Merge every static mesh of the yard into one mesh per material: the hub is hundreds of
  // small pieces, and drawing them one by one (twice, with shadows) was the main cost.
  bakeStatic() {
    const keep = new Set([this.avatar, this.npc, this.partsGroup, this.plate, this.gridLines]);
    const isDynamic = (o) => { let d = false; o.traverse((c) => { if (keep.has(c) || c.userData.dynamic || c.isLight || c.isCamera) d = true; }); return d; };
    const statics = new THREE.Group();
    statics.name = 'statics';
    for (const o of [...this.scene.children]) if (!isDynamic(o) && (o.isMesh || o.isGroup || o.type === 'Object3D')) statics.add(o);
    this.scene.add(statics);
    bake(statics, [], { vcol: true });
    // the yard, the avatar and the shopkeeper are all rough surfaces: cheap matte shading
    for (const o of [statics, this.avatar, this.npc]) if (o) matteify(o, this.scene.environmentIntensity);
    // the whole yard's shadow as one mesh that only the sun's shadow camera draws
    shadowProxy(statics, SHADOW_LAYER);
    this.sun.shadow.camera.layers.enable(SHADOW_LAYER);
  }

  // ------------------------------------------------------------------ world
  box(w, h, d, m, x, y, z, { collide = true, shadow = true, parent = this.scene, ry = 0, r = 0 } = {}) {
    const o = new THREE.Mesh(r ? rboxG(w, h, d, r) : new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y, z); o.rotation.y = ry;
    o.castShadow = shadow; o.receiveShadow = true;
    parent.add(o);
    if (collide) {
      const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
      const hw = (w * c + d * s) / 2, hd = (w * s + d * c) / 2;
      this.colliders.push({ minX: x - hw, maxX: x + hw, minY: y - h / 2, maxY: y + h / 2, minZ: z - hd, maxZ: z + hd });
    }
    return o;
  }
  cyl(r, h, m, x, y, z, { collide = true, seg = 20, parent = this.scene } = {}) {
    const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m);
    o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true;
    parent.add(o);
    if (collide) this.colliders.push({ minX: x - r, maxX: x + r, minY: y - h / 2, maxY: y + h / 2, minZ: z - r, maxZ: z + r });
    return o;
  }
  texMat(set, color, rep, o = {}) {
    const map = set.map.clone(); map.repeat.set(rep[0], rep[1]); map.needsUpdate = true;
    const nm = set.normalMap.clone(); nm.repeat.set(rep[0], rep[1]); nm.needsUpdate = true;
    const m = new THREE.MeshStandardMaterial({ color, map, normalMap: nm, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0 });
    return m;
  }

  buildEnvironment() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xfff1dc, 0x9a7a5a, 1.1));
    const sun = new THREE.DirectionalLight(0xffe6c0, 2.6);
    sun.position.set(-30, 45, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 140 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    s.add(sun);
    this.sun = sun;

    // desert ground + mesas
    const sand = this.texMat(T.concrete, 0xe7bf86, [40, 40], { rough: 1 });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(300, 64), sand);
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; s.add(ground);
    const mm = [mat(0xc0683f, { rough: 1, flat: true }), mat(0xa85434, { rough: 1, flat: true }), mat(0xd28a5a, { rough: 1, flat: true })];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.2;
      const h = 22 + ((i * 37) % 40);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(16 + (i % 3) * 9, 24 + (i % 4) * 7, h, 7), mm[i % 3]);
      let mz = Math.sin(a) * (170 + (i % 3) * 30);
      if (Math.abs(mz) < 110) mz = (mz < 0 ? -1 : 1) * (110 + Math.abs(mz) * 0.4); // keep Garage Row clear
      m.position.set(Math.cos(a) * (170 + (i % 3) * 30), h / 2 - 3, mz);
      s.add(m);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(16 + (i % 3) * 9, 16 + (i % 3) * 9, 2, 7), mm[(i + 1) % 3]);
      cap.position.set(m.position.x, h - 2, m.position.z); s.add(cap);
    }

    // concrete lot
    const conc = this.texMat(T.concrete, 0xc9c4bc, [10, 9], { rough: 0.9 });
    this.box(76, 0.2, 66, conc, 0, -0.1, -2, { collide: false, shadow: false });
    // painted lines
    const yellow = mat(0xffc23a, { rough: 0.6 });
    for (const x of [-12, 12]) this.box(0.3, 0.02, 30, yellow, x, 0.01, 0, { collide: false, shadow: false });

    this.buildPad();
    this.buildWorkshop();
    this.buildShop();
    this.buildCrateYard();
    this.buildMergePress();
    this.buildGate();
    this.buildStatsBoard();
    this.buildDecor();
  }

  buildPad() {
    const w = GRID.maxX - GRID.minX + 1, d = GRID.maxZ - GRID.minZ + 1;
    const cx = (GRID.minX + GRID.maxX) / 2, cz = (GRID.minZ + GRID.maxZ) / 2;
    const top = this.texMat(T.grate, 0x34507a, [w, d], { rough: 0.55, metal: 0.4 });
    const plate = this.box(w, LIFT, d, [mat(0x2a3142, { metal: 0.5, rough: 0.5 }), mat(0x2a3142, { metal: 0.5, rough: 0.5 }), top, mat(0x2a3142), mat(0x2a3142, { metal: 0.5, rough: 0.5 }), mat(0x2a3142, { metal: 0.5, rough: 0.5 })], cx, LIFT / 2, cz);
    plate.name = 'plate';
    this.plate = plate;
    // hazard trim around the pad
    const hz = hazardTexture();
    const mk = (len) => { const t = hz.clone(); t.repeat.set(len / 2, 1); t.needsUpdate = true; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }); };
    this.box(w + 0.6, 0.3, 0.3, mk(w), cx, 0.15, cz + d / 2 + 0.15, { collide: false });
    this.box(w + 0.6, 0.3, 0.3, mk(w), cx, 0.15, cz - d / 2 - 0.15, { collide: false });
    this.box(0.3, 0.3, d, mk(d), cx + w / 2 + 0.15, 0.15, cz, { collide: false });
    this.box(0.3, 0.3, d, mk(d), cx - w / 2 - 0.15, 0.15, cz, { collide: false });
    const grid = new THREE.GridHelper(1, 1);
    grid.geometry.dispose();
    // custom grid lines over the pad
    const pts = [];
    for (let x = GRID.minX - 0.5; x <= GRID.maxX + 0.5; x++) pts.push(x, 0, GRID.minZ - 0.5, x, 0, GRID.maxZ + 0.5);
    for (let z = GRID.minZ - 0.5; z <= GRID.maxZ + 0.5; z++) pts.push(GRID.minX - 0.5, 0, z, GRID.maxX + 0.5, 0, z);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x8fc0ff, transparent: true, opacity: 0.35 }));
    lines.position.y = LIFT + 0.01; this.scene.add(lines);
    this.gridLines = lines;
    // corner light posts
    const postM = mat(0x2a2d33, { metal: 0.6, rough: 0.4 });
    const lamp = mat(0xffe0a0, { emissive: 0xffb040, ei: 1.5 });
    for (const x of [cx - w / 2 - 0.8, cx + w / 2 + 0.8]) for (const z of [cz - d / 2 - 0.8, cz + d / 2 + 0.8]) {
      this.cyl(0.12, 4.5, postM, x, 2.25, z, { seg: 10 });
      this.box(0.5, 0.25, 0.5, lamp, x, 4.5, z, { collide: false });
    }
    // forward arrow
    const tri = new THREE.Shape(); tri.moveTo(-1.2, 0); tri.lineTo(1.2, 0); tri.lineTo(0, 1.8); tri.closePath();
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(tri), new THREE.MeshStandardMaterial({ color: 0xff7a1a, side: THREE.DoubleSide, roughness: 0.6 }));
    arrow.rotation.x = Math.PI / 2; arrow.position.set(cx, 0.02, cz + d / 2 + 1.2); this.scene.add(arrow);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(4, 1), new THREE.MeshBasicMaterial({ map: signTexture('FRONT', null, '#1b1f2a', '#ff7a1a', 256, 64), transparent: true }));
    front.rotation.x = -Math.PI / 2; front.position.set(cx, 0.03, cz + d / 2 + 3.6); this.scene.add(front);
  }

  buildWorkshop() {
    const z0 = -20;
    const wall = this.texMat(T.corrugated, 0x8fa5b8, [8, 2], { metal: 0.5, rough: 0.5 });
    const roofM = this.texMat(T.corrugated, 0xd2553a, [10, 4], { metal: 0.4, rough: 0.5 });
    const beam = mat(0x3a3f48, { metal: 0.6, rough: 0.45 });
    this.box(34, 9, 0.4, wall, 0, 4.5, z0 - 6);
    this.box(0.4, 9, 12, wall, -17, 4.5, z0);
    this.box(0.4, 9, 12, wall, 17, 4.5, z0);
    const roof = this.box(35, 0.3, 14, roofM, 0, 9.3, z0 - 0.2, { collide: false }); roof.rotation.x = 0.06;
    for (const x of [-16.7, -8, 0, 8, 16.7]) this.box(0.4, 9, 0.4, beam, x, 4.5, z0 + 6);
    this.box(34, 0.5, 0.5, beam, 0, 8.8, z0 + 6, { collide: false });
    // sign
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), new THREE.MeshStandardMaterial({ map: signTexture('BUILDCAR', 'DUST ROAD GARAGE'), roughness: 0.6, emissive: 0x222222 }));
    sign.position.set(0, 6.9, z0 + 6.3); this.scene.add(sign);
    // hanging lights
    const shade = mat(0x2a2d33, { metal: 0.5 });
    const bulb = mat(0xfff2c8, { emissive: 0xffd890, ei: 2 });
    for (const x of [-10, 0, 10]) {
      this.box(0.05, 2, 0.05, shade, x, 8, z0, { collide: false, shadow: false });
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.5, 16, 1, true), shade); c.position.set(x, 6.9, z0); this.scene.add(c);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), bulb); b.position.set(x, 6.75, z0); this.scene.add(b);
    }
    const pl = new THREE.PointLight(0xffd8a0, 30, 30, 2); pl.position.set(0, 6, z0); this.scene.add(pl);
    // workbench + tool wall
    const wood = this.texMat(T.wood, 0xb27a46, [3, 1]);
    this.box(8, 0.2, 1.6, wood, -9, 1.1, z0 - 4.8);
    for (const x of [-12.6, -5.4]) this.box(0.2, 1.1, 1.4, beam, x, 0.55, z0 - 4.8);
    const peg = this.texMat(T.wood, 0xd9b27a, [3, 1]);
    this.box(8, 3.4, 0.15, peg, -9, 3.6, z0 - 5.7, { collide: false });
    const toolM = [mat(0xd8352a, { metal: 0.4, rough: 0.4 }), mat(0x3a7be8, { metal: 0.4, rough: 0.4 }), mat(0xb0b6bf, { metal: 0.9, rough: 0.25 })];
    for (let i = 0; i < 9; i++) {
      const x = -12.4 + i * 0.85;
      this.box(0.1, 0.9 + (i % 3) * 0.3, 0.08, toolM[i % 3], x, 3.4 + (i % 2) * 0.6, z0 - 5.55, { collide: false });
      this.box(0.35, 0.15, 0.1, toolM[(i + 1) % 3], x, 3.95 + (i % 2) * 0.6 + (i % 3) * 0.15, z0 - 5.55, { collide: false });
    }
    // tyre rack with real tyre models
    const tyre = mat(0x1d1d20, { rough: 0.95 });
    for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.24, 10, 20), tyre);
      t.position.set(5 + i * 1.1, 0.75 + j * 1.3, z0 - 5.2); t.castShadow = true; this.scene.add(t);
    }
    this.box(6, 0.12, 1.2, beam, 7.2, 0.25, z0 - 5.2);
    this.box(6, 0.12, 1.2, beam, 7.2, 1.55, z0 - 5.2, { collide: false });
    this.colliders.push({ minX: 4.2, maxX: 10.2, minY: 0, maxY: 2.3, minZ: z0 - 5.9, maxZ: z0 - 4.5 });
    // a parked engine on a stand and a toolbox (actual game parts as props)
    const eng = makePart('eng_v8_rare'); eng.position.set(-2, 1.35, z0 - 4.6); eng.rotation.y = 0.4; this.scene.add(eng);
    this.box(0.9, 0.8, 0.9, beam, -2, 0.4, z0 - 4.6);
    const drumA = makePart('drum'); drumA.position.set(13.5, 0.5, z0 - 4.6); this.scene.add(drumA);
    const drumB = makePart('drum'); drumB.position.set(14.6, 0.5, z0 - 4.2); drumB.rotation.y = 1; this.scene.add(drumB);
    const can = makePart('can'); can.position.set(12.6, 0.5, z0 - 4); this.scene.add(can);
    this.colliders.push({ minX: 12, maxX: 15.2, minY: 0, maxY: 1, minZ: z0 - 5.2, maxZ: z0 - 3.5 });
  }

  buildShop() {
    const x0 = 25, z0 = -2;
    const g = new THREE.Group(); this.scene.add(g);
    const wallM = this.texMat(T.brick, 0xe8b48a, [3, 2]);
    const trim = mat(0x1b1f2a, { metal: 0.3, rough: 0.5 });
    this.box(0.4, 6, 12, wallM, x0 + 4, 3, z0);
    this.box(8, 6, 0.4, wallM, x0, 3, z0 - 6);
    this.box(8, 6, 0.4, wallM, x0, 3, z0 + 6);
    this.box(8.6, 0.4, 12.8, trim, x0, 6.2, z0, { collide: false });
    // striped awning
    const aw = stripeTexture('#ff7a1a', '#f4efe6', 10); aw.repeat.set(2, 1);
    const awning = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 3), new THREE.MeshStandardMaterial({ map: aw, side: THREE.DoubleSide, roughness: 0.7 }));
    awning.rotation.set(0, -Math.PI / 2, 0); awning.rotateX(-0.45); awning.position.set(x0 - 5, 5.3, z0); awning.castShadow = true; this.scene.add(awning);
    // counter
    const counterTop = mat(0xf4efe6, { rough: 0.4 });
    const counterFront = this.texMat(T.wood, 0x9a6a3a, [4, 1]);
    this.box(1.2, 1.2, 9, counterFront, x0 - 3, 0.6, z0);
    this.box(1.5, 0.12, 9.4, counterTop, x0 - 3, 1.26, z0, { collide: false });
    // shelves with real parts on display
    const shelf = mat(0x3a3f48, { metal: 0.6, rough: 0.4 });
    for (const y of [1.2, 2.6, 4]) this.box(1.2, 0.1, 10, shelf, x0 + 3.2, y, z0, { collide: false });
    const display = [['street', 1.75], ['knobby', 1.75], ['slick', 1.75], ['can', 3.1], ['tank', 3.1], ['drum', 3.1], ['eng_four_common', 4.5], ['eng_twin_rare', 4.5], ['bottle', 4.5]];
    display.forEach(([id, y], i) => {
      const p = makePart(id); p.position.set(x0 + 3.2, y, z0 - 3 + (i % 3) * 3); p.rotation.y = -Math.PI / 2 + (ITEMS[id].cat === 'wheel' ? Math.PI / 2 : 0); g.add(p);
    });
    this.colliders.push({ minX: x0 + 2.5, maxX: x0 + 3.9, minY: 0, maxY: 5, minZ: z0 - 5.5, maxZ: z0 + 5.5 });
    // sign on the roof
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 2.2), new THREE.MeshStandardMaterial({ map: signTexture('PARTS', 'SHOP · CRATES · UPGRADES', '#ff7a1a', '#1b1f2a'), roughness: 0.6 }));
    sign.position.set(x0 - 4.33, 7.4, z0); sign.rotation.y = -Math.PI / 2; this.scene.add(sign);
    this.box(0.2, 2.6, 8.4, trim, x0 - 4.2, 7.4, z0, { collide: false });
    // shopkeeper
    const npc = makeAvatar({ shirt: '#ff7a1a', accent: '#1b1f2a', pants: '#3a2a20', hat: 0x2e6be0, label: '$', face: 'grin', skin: 0xc68a5e });
    npc.position.set(x0 - 1.2, 0, z0); npc.rotation.y = -Math.PI / 2;
    this.scene.add(npc);
    this.npc = npc;
    this.prompts.push({ pos: new THREE.Vector3(x0 - 4.5, 1.5, z0), r: 4.5, text: 'Open the Parts Shop', action: () => this.hooks.openShop('frame') });
    // till bell & cash register
    this.box(0.6, 0.4, 0.5, mat(0x2a2d33, { metal: 0.5 }), x0 - 3, 1.5, z0 + 3, { collide: false });
  }

  buildCrateYard() {
    const cx = -25, cz = -1;
    const base = mat(0x2a3142, { metal: 0.5, rough: 0.4 });
    const rimM = mat(0x1b1f2a, { metal: 0.6, rough: 0.35 });
    const title = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.6), new THREE.MeshStandardMaterial({ map: signTexture('CRATES', 'ENGINES INSIDE · RESTOCK EVERY 5 MIN', '#1b1f2a', '#ffc23a'), roughness: 0.6 }));
    title.position.set(cx - 6, 6.4, cz); title.rotation.y = Math.PI / 2; this.scene.add(title);
    for (const z of [-4.2, 4.2]) this.cyl(0.15, 7.6, rimM, cx - 6, 3.8, cz + z, { seg: 10 });
    CRATES.forEach((c, i) => {
      const z = cz - 10 + i * 4;
      const x = cx + Math.abs(i - 2.5) * 0.9;
      this.cyl(1.25, 0.9, base, x, 0.45, z, { seg: 32 });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.26, 0.06, 8, 40), new THREE.MeshStandardMaterial({ color: c.color, emissive: c.color, emissiveIntensity: 1.2 }));
      ring.rotation.x = Math.PI / 2; ring.position.set(x, 0.9, z); this.scene.add(ring);
      const crate = makeCrate(c);
      bake(crate);
      crate.position.set(x, 0.95, z); crate.scale.setScalar(1.25);
      this.scene.add(crate);
      crate.userData.dynamic = true;
      this.animated.push((t) => { crate.rotation.y = t * 0.5 + i; crate.position.y = 1.0 + Math.sin(t * 1.6 + i) * 0.08; for (const p of crate.userData.glowParts) p.material.emissiveIntensity = 1.6 + Math.sin(t * 4 + i) * 0.7; });
      // price tag
      const tag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), new THREE.MeshBasicMaterial({ map: signTexture(c.name.replace(' Crate', '').toUpperCase(), `${fmt(c.price)} BOLTS`, '#1b1f2a', `#${new THREE.Color(c.color).getHexString()}`, 384, 120) }));
      tag.position.set(x + 1.32, 0.55, z); tag.rotation.y = Math.PI / 2; this.scene.add(tag);
      this.prompts.push({ pos: new THREE.Vector3(x + 1.6, 1.5, z), r: 2.4, text: `${c.name} · ${fmt(c.price)}`, action: () => this.hooks.openShop('crates', c.id) });
    });
    // spot light on the yard
    const sl = new THREE.PointLight(0xffe0a0, 25, 26, 2); sl.position.set(cx + 2, 6, cz); this.scene.add(sl);
  }

  buildMergePress() {
    const x = -18, z = -14;
    const frame = mat(0xffc23a, { metal: 0.5, rough: 0.4 });
    const dark = mat(0x2a2d33, { metal: 0.7, rough: 0.35 });
    this.box(3.2, 0.6, 2.4, dark, x, 0.3, z);
    for (const dx of [-1.3, 1.3]) this.box(0.4, 4.4, 0.6, frame, x + dx, 2.5, z);
    this.box(3.2, 0.6, 1, frame, x, 4.6, z, { collide: false });
    const ram = this.box(1.4, 1.2, 1.2, dark, x, 3.5, z, { collide: false });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.4, 20, 12), new THREE.MeshStandardMaterial({ color: 0xbf73ff, emissive: 0x9a40ff, emissiveIntensity: 2 }));
    core.position.set(x, 1.2, z); this.scene.add(core);
    ram.userData.dynamic = true; core.userData.dynamic = true;
    this.animated.push((t) => { ram.position.y = 3.3 + Math.sin(t * 2) * 0.5; core.scale.setScalar(1 + Math.sin(t * 5) * 0.12); });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.1), new THREE.MeshStandardMaterial({ map: signTexture('MERGE', '3 ENGINES → 1 RARER', '#1b1f2a', '#bf73ff'), roughness: 0.6 }));
    sign.position.set(x, 5.6, z + 0.6); this.scene.add(sign);
    this.prompts.push({ pos: new THREE.Vector3(x, 1.5, z + 2), r: 3.2, text: 'Merge engines', action: () => this.hooks.openMerge() });
  }

  buildGate() {
    const z = 24;
    const red = mat(0xd8352a, { metal: 0.3, rough: 0.45 });
    const white = mat(0xf4efe6, { rough: 0.5 });
    for (const x of [-6, 6]) {
      this.cyl(0.45, 7, red, x, 3.5, z, { seg: 16 });
      for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.35, 16), white); b.position.set(x, 1 + i * 1.6, z); this.scene.add(b); }
    }
    const ban = new THREE.Mesh(new THREE.BoxGeometry(13, 1.8, 0.4), [white, white, white, white, new THREE.MeshStandardMaterial({ map: signTexture('DRIVE OUT', 'THE OPEN ROAD STARTS HERE', '#1b1f2a', '#ff7a1a', 640, 120) }), white]);
    ban.position.set(0, 7.2, z); ban.castShadow = true; this.scene.add(ban);
    // checkered start line + road leaving the lot
    const ck = canvasTexture(256, 32, (g) => { for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#eee'; g.fillRect(i * 8, j * 8, 8, 8); } });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(11, 1.4), new THREE.MeshStandardMaterial({ map: ck, roughness: 0.7 }));
    line.rotation.x = -Math.PI / 2; line.position.set(0, 0.02, z); this.scene.add(line);
    const asph = this.texMat(T.asphalt, 0x55575c, [3, 40], { rough: 0.9 });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(11, 260), asph);
    road.rotation.x = -Math.PI / 2; road.position.set(0, 0.01, z + 131); road.receiveShadow = true; this.scene.add(road);
    const dash = new THREE.MeshBasicMaterial({ color: 0xfff1c0 });
    for (let i = 0; i < 26; i++) { const d = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 3), dash); d.rotation.x = -Math.PI / 2; d.position.set(0, 0.02, z + 6 + i * 10); this.scene.add(d); }
    this.prompts.push({ pos: new THREE.Vector3(0, 1.5, z), r: 6, text: 'Drive!', big: true, action: () => this.hooks.drive() });
    // race flag: online races start here
    const flagX = 15, flagZ = 26;
    this.cyl(0.14, 6, mat(0x2a2d33, { metal: 0.6, rough: 0.4 }), flagX, 3, flagZ, { seg: 10 });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6, 8, 1), new THREE.MeshStandardMaterial({ map: ck, side: THREE.DoubleSide, roughness: 0.7 }));
    flag.position.set(flagX + 1.35, 5.1, flagZ);
    flag.userData.dynamic = true;
    this.scene.add(flag);
    const fp = flag.geometry.attributes.position, fx = Float32Array.from({ length: fp.count }, (_, k) => fp.getX(k));
    this.animated.push((t) => { for (let k = 0; k < fp.count; k++) fp.setZ(k, Math.sin(t * 4 + fx[k] * 2.4) * 0.18 * (fx[k] + 1.3)); fp.needsUpdate = true; });
    const kiosk = this.box(2.6, 1.2, 1.2, mat(0xd8352a, { rough: 0.5 }), flagX - 1.6, 0.6, flagZ, {});
    kiosk.userData.dynamic = true;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshStandardMaterial({ map: signTexture('RACES', 'ONLINE · 800 M', '#1b1f2a', '#ffc23a', 320, 120) }));
    board.position.set(flagX - 1.6, 1.75, flagZ + 0.62); board.userData.dynamic = true; this.scene.add(board);
    this.prompts.push({ pos: new THREE.Vector3(flagX - 1.6, 1.5, flagZ), r: 4, text: 'Race other players', cond: () => this.hooks.online && this.hooks.online(), action: () => this.hooks.openRace && this.hooks.openRace() });
  }

  buildStatsBoard() {
    const x = 15, z = 15;
    const post = mat(0x2a2d33, { metal: 0.6 });
    const ry = -Math.PI / 2 + 0.5;
    for (const dx of [-2.6, 2.6]) this.cyl(0.15, 5, post, x + Math.cos(ry) * dx, 2.5, z - Math.sin(ry) * dx, { seg: 10 });
    this.statsTex = canvasTexture(512, 320, () => {});
    const board = new THREE.Mesh(new THREE.BoxGeometry(6, 3.8, 0.2), [post, post, post, post, new THREE.MeshBasicMaterial({ map: this.statsTex }), post]);
    board.position.set(x, 3.4, z); board.rotation.y = -Math.PI / 2 + 0.5; board.castShadow = true; this.scene.add(board);
    this.drawStats();
  }
  drawStats() {
    const c = this.statsTex.userData.canvas, g = c.getContext('2d');
    g.fillStyle = '#1b1f2a'; g.fillRect(0, 0, 512, 320);
    g.fillStyle = '#ff7a1a'; g.fillRect(0, 0, 512, 60);
    g.fillStyle = '#1b1f2a'; g.font = '34px Bungee, Impact, sans-serif'; g.textAlign = 'center'; g.fillText('YOUR RECORDS', 256, 43);
    const rows = [['Best run', `${fmt(state.best)} m`], ['Runs driven', fmt(state.totalRuns || 0)], ['Bolts', fmt(state.bolts)], ['Places found', `${Object.keys(state.discovered || {}).length}`], ['Crew earns', `${fmt(Math.floor(state.best * 0.5))} / hr`]];
    g.textAlign = 'left'; g.font = 'bold 26px Rubik, sans-serif';
    rows.forEach(([a, b], i) => {
      const y = 100 + i * 46;
      g.fillStyle = '#a9b1c4'; g.fillText(a, 30, y);
      g.fillStyle = '#fff4e0'; g.textAlign = 'right'; g.fillText(b, 482, y); g.textAlign = 'left';
    });
    this.statsTex.needsUpdate = true;
  }

  buildDecor() {
    // perimeter fence
    const post = mat(0x8a6a4a, { map: T.wood.map, rough: 0.9 });
    const fenceLen = [[-38, -35, 38, -35], [-38, -35, -38, 31], [38, -35, 38, 31], [-38, 31, -7, 31], [7, 31, 38, 31]];
    for (const [x1, z1, x2, z2] of fenceLen) {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const n = Math.round(len / 3);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        this.box(0.25, 1.6, 0.25, post, x1 + (x2 - x1) * t, 0.8, z1 + (z2 - z1) * t, { collide: false });
      }
      for (const y of [0.6, 1.3]) {
        const rail = this.box(len, 0.12, 0.08, post, (x1 + x2) / 2, y, (z1 + z2) / 2, { collide: false });
        rail.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      }
      const minX = Math.min(x1, x2) - 0.3, maxX = Math.max(x1, x2) + 0.3, minZ = Math.min(z1, z2) - 0.3, maxZ = Math.max(z1, z2) + 0.3;
      this.colliders.push({ minX, maxX, minY: 0, maxY: 3, minZ, maxZ });
    }
    // lamp posts
    const pole = mat(0x2a2d33, { metal: 0.6, rough: 0.4 });
    const bulb = mat(0xfff2c8, { emissive: 0xffd890, ei: 1.4 });
    for (const [x, z] of [[-14, 18], [11, 19], [-14, -10], [16, -12], [-30, 14], [30, 14]]) {
      this.cyl(0.12, 6, pole, x, 3, z, { seg: 8 });
      this.box(1.2, 0.12, 0.2, pole, x + 0.5, 6, z, { collide: false });
      this.box(0.4, 0.2, 0.4, bulb, x + 1, 5.9, z, { collide: false });
    }
    // traffic cones and flags
    const cone = mat(0xff6a1a, { rough: 0.5 });
    for (const [x, z] of [[-10, 14], [-9, 15.5], [10.5, -13], [11.5, -12]]) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.8, 14), cone); c.position.set(x, 0.4, z); c.castShadow = true; this.scene.add(c);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 14), mat(0xf4efe6)); b.position.set(x, 0.42, z); this.scene.add(b);
    }
    const flagCols = [0xff7a1a, 0x2ec4b6, 0xffc23a, 0x3a7be8];
    for (let i = 0; i < 8; i++) {
      const x = -32 + i * 9, z = 28;
      this.cyl(0.06, 6, pole, x, 3, z, { seg: 6, collide: false });
      const f = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1, 8, 1), new THREE.MeshStandardMaterial({ color: flagCols[i % 4], side: THREE.DoubleSide, roughness: 0.7 }));
      f.position.set(x + 0.8, 5.4, z); f.userData.dynamic = true; this.scene.add(f);
      const base = f.geometry.attributes.position.array.slice();
      this.animated.push((t) => {
        const p = f.geometry.attributes.position;
        for (let k = 0; k < p.count; k++) { const bx = base[k * 3]; p.setZ(k, Math.sin(t * 5 + bx * 3 + i) * 0.15 * (bx + 0.8)); }
        p.needsUpdate = true;
      });
    }
    // cacti outside the fence
    const cac = mat(0x5f9a4a, { rough: 0.8, flat: true });
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2, r = 50 + (i * 17) % 50;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 9 && z > 20) continue;
      if (z > 28 && z < 54) continue; // the street
      const h = 2 + (i % 4);
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, h, 8), cac); t.position.set(x, h / 2, z); t.castShadow = true; this.scene.add(t);
      if (i % 2) { const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, h * 0.4, 8), cac); arm.position.set(x + 0.6, h * 0.6, z); this.scene.add(arm); }
    }
    // a parked pickup truck built from rounded boxes
    const truck = new THREE.Group();
    const paint = mat(0x2e8a6a, { metal: 0.5, rough: 0.3, clear: 1 });
    const glass = mat(0x9fd8ff, { metal: 0.2, rough: 0.05, opacity: 0.7 });
    const tm = (g, m, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); truck.add(o); return o; };
    tm(rboxG(2.4, 0.9, 5.2, 0.2), paint, 0, 1.1, 0);
    tm(rboxG(2.2, 1, 2.2, 0.25), paint, 0, 2, 0.6);
    tm(rboxG(2.1, 0.7, 2.25, 0.2), glass, 0, 2.1, 0.6);
    tm(rboxG(2.3, 0.15, 3, 0.05), mat(0x2a2d33, { rough: 0.6 }), 0, 1.6, -1.1);
    for (const x of [-0.8, 0.8]) tm(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 14), mat(0xfff2c8, { emissive: 0xffd890, ei: 0.6 }), x, 1.2, 2.62).rotation.x = Math.PI / 2;
    for (const [x, z] of [[-1.15, 1.6], [1.15, 1.6], [-1.15, -1.6], [1.15, -1.6]]) {
      const w = makePart('street'); w.position.set(x, 0.5, z); truck.add(w);
    }
    truck.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    truck.position.set(-27, 0, 20); truck.rotation.y = 0.5;
    this.scene.add(truck);
    this.colliders.push({ minX: -30, maxX: -24, minY: 0, maxY: 2.6, minZ: 17, maxZ: 23 });
  }

  // ------------------------------------------------------------------ input
  bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.target.tagName === 'INPUT') return;
      if (document.querySelector('#modal-root .backdrop')) { this.keys.clear(); return; }
      this.keys.add(e.code);
      if (e.code === 'Space') { this.jumpQueued = true; e.preventDefault(); }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  bindPointer() {
    const el = this.renderer.domElement;
    const pointers = new Map();
    let pinch = 0;
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button, dragged: false });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.pointerInside = true;
      this.setPointer(e);
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) p.dragged = true;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) this.cam.dist = THREE.MathUtils.clamp(this.cam.dist * (pinch / d), 4, 40);
        pinch = d;
        return;
      }
      if (p.dragged) {
        this.dragging = true;
        this.cam.yaw -= dx * 0.0065;
        this.cam.pitch = THREE.MathUtils.clamp(this.cam.pitch + dy * 0.005, -0.2, 1.35);
      }
    });
    const up = (e) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!pointers.size) this.dragging = false;
      if (pointers.size < 2) pinch = 0;
      if (!this.active || !p || p.dragged) return;
      this.setPointer(e);
      if (p.button === 2) this.eraseAt();
      else if (p.button === 0) {
        if (this.tool === 'erase') this.eraseAt();
        else if (this.tool === 'paint') this.paintAt();
        else this.placeAt();
      }
      this.ghostKey = '';
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = 0; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerleave', () => { this.pointerInside = false; this.clearGhost(); });
    el.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.cam.dist = THREE.MathUtils.clamp(this.cam.dist * (1 + Math.sign(e.deltaY) * 0.1), 4, 40);
    }, { passive: false });
  }

  setPointer(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  // ------------------------------------------------------------------ building
  pick() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([this.partsGroup, this.plate], true);
    for (const h of hits) {
      if (h.object === this.plate) {
        if (h.point.y < LIFT - 0.05) continue;
        const p = h.point;
        return { cell: null, target: { x: Math.round(p.x), y: 0, z: Math.round(p.z) } };
      }
      let o = h.object;
      while (o && !o.userData.cellKey) o = o.parent;
      if (!o) continue;
      const c = o.userData.cell;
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
  occupied(t) { return this.meshes.has(key(t.x, t.y, t.z)); }
  playerInCell(t) {
    const p = this.player.pos;
    const minX = t.x - 0.5, maxX = t.x + 0.5, minZ = t.z - 0.5, maxZ = t.z + 0.5, minY = LIFT + t.y, maxY = minY + 1;
    return p.x + R > minX && p.x - R < maxX && p.z + R > minZ && p.z - R < maxZ && p.y + H > minY && p.y < maxY;
  }

  placeAt() {
    if (!this.selected) { this.hooks.toast('Pick a part from the hotbar first'); return; }
    const hit = this.pick();
    if (!hit) return;
    const t = hit.target;
    if (!this.inBounds(t)) { this.hooks.toast('Outside the build pad'); sfx('error'); return; }
    if (this.occupied(t)) return;
    if (this.playerInCell(t)) { this.hooks.toast('You’re standing there'); sfx('error'); return; }
    if (count(this.selected) <= 0) { this.hooks.toast('None left: buy more in the Shop'); sfx('error'); return; }
    removeItem(this.selected, 1);
    const d = ITEMS[this.selected];
    const part = { x: t.x, y: t.y, z: t.z, id: this.selected, rot: d.cat === 'wheel' ? 0 : this.rot };
    if (this.paint != null && d.paintable) part.color = this.paint;
    state.build.push(part);
    sfx('place');
    this.afterChange(key(t.x, t.y, t.z));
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
    this.afterChange(key(c.x, c.y, c.z));
  }
  clearAll() {
    for (const p of state.build) addItem(p.id, 1);
    state.build = [];
    this.afterChange();
  }
  afterChange(popKey) {
    this.rebuild(popKey);
    commit();
    this.hooks.onBuildChanged();
  }

  rebuild(popKey) {
    for (const [, m] of this.meshes) {
      this.partsGroup.remove(m);
      m.traverse((o) => { if (o.isMesh && o.geometry.userData.merged) o.geometry.dispose(); });
    }
    if (this.carView) {
      this.partsGroup.remove(this.carView);
      this.carView.traverse((o) => { if (o.isMesh && o.geometry.userData.view) o.geometry.dispose(); });
      this.carView = null;
    }
    this.meshes.clear();
    this.partColliders = [];
    const has = new Set(state.build.map((p) => key(p.x, p.y, p.z)));
    for (const p of state.build) {
      const m = makePart(p.id, { color: p.color, rot: p.rot });
      m.position.set(p.x, p.y + 0.5, p.z);
      m.userData.cellKey = key(p.x, p.y, p.z);
      m.userData.cell = { x: p.x, y: p.y, z: p.z };
      const d = ITEMS[p.id];
      if (d.cat === 'wheel') {
        const wg = m.getObjectByName('wheel');
        wg.position.y = -Math.max(0.05, 0.65 - 0.5 * d.r);
        const left = has.has(key(p.x + 1, p.y, p.z)), right = has.has(key(p.x - 1, p.y, p.z));
        if (left && !right) wg.position.x = -0.1; else if (right && !left) wg.position.x = 0.1;
      }
      if (m.userData.cellKey === popKey) { m.scale.setScalar(0.6); m.userData.pop = 0; }
      bake(m);
      m.traverse((o) => { if (o.isMesh && !o.geometry.userData.shared) o.geometry.userData.merged = true; });
      this.partsGroup.add(m);
      this.meshes.set(m.userData.cellKey, m);
      this.partColliders.push({ minX: p.x - 0.5, maxX: p.x + 0.5, minY: LIFT + p.y, maxY: LIFT + p.y + 1, minZ: p.z - 0.5, maxZ: p.z + 0.5 });
    }
    // Draw the car as one merged model (a handful of draw calls however many parts it has).
    // The separate parts stay in place on a layer that is never drawn, only clicked on.
    // A part that is still popping in keeps drawing on its own so it can animate.
    const view = new THREE.Group();
    for (const [k, m] of this.meshes) {
      if (k === popKey) continue;
      view.add(m.clone());
      m.traverse((o) => o.layers.set(PICK_LAYER));
    }
    const before = new Set();
    view.traverse((o) => { if (o.isMesh) before.add(o); });
    bake(view, [], { pbr: true });
    view.traverse((o) => { if (o.isMesh && !before.has(o)) o.geometry.userData.view = true; }); // only geometry bake made
    view.name = 'carView';
    this.partsGroup.add(view);
    this.carView = view;
    this.clearGhost();
    this.drawStats();
  }

  clearGhost() {
    if (this.ghost) { this.partsGroup.remove(this.ghost); this.ghost = null; }
    this.ghostKey = '';
  }
  updateGhost() {
    if (this.tool !== 'build' || !this.selected || !this.pointerInside) { this.clearGhost(); return; }
    const hit = this.pick();
    if (!hit || !this.inBounds(hit.target) || this.occupied(hit.target)) { this.clearGhost(); return; }
    const t = hit.target;
    const ok = count(this.selected) > 0 && !this.playerInCell(t);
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

  setTool(t) { this.tool = t; this.ghostKey = ''; }
  select(id) { this.selected = id; this.tool = 'build'; this.ghostKey = ''; }
  rotate() { this.rot = (this.rot + 1) % 4; this.ghostKey = ''; sfx('click'); }

  // ------------------------------------------------------------------ player
  movePlayer(dt) {
    const pl = this.player, k = this.keys;
    let ix = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let iz = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    ix += this.joy.x; iz += this.joy.y;
    const il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }
    // camera-relative directions
    const fx = -Math.sin(this.cam.yaw), fz = -Math.cos(this.cam.yaw);
    const rx = -fz, rz = fx;
    const sprint = k.has('ShiftLeft') || k.has('ShiftRight') || this.joySprint;
    const maxSp = sprint ? 12 : 7.5;
    const wx = (fx * iz + rx * ix) * maxSp, wz = (fz * iz + rz * ix) * maxSp;
    const accel = pl.grounded ? 14 : 4;
    const a = 1 - Math.exp(-accel * dt);
    pl.vel.x += (wx - pl.vel.x) * a;
    pl.vel.z += (wz - pl.vel.z) * a;
    if (Math.hypot(wx, wz) > 0.1) {
      const target = Math.atan2(wx, wz);
      let d = target - pl.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      pl.yaw += d * (1 - Math.exp(-dt * 14));
    }
    if (this.jumpQueued && pl.grounded) { pl.vel.y = 9.5; pl.grounded = false; sfx('jump'); }
    this.jumpQueued = false;
    pl.vel.y -= 26 * dt;

    const all = this.colliders.concat(this.partColliders, this.extraColliders);
    const overlapXZ = (b, x, z) => x + R > b.minX && x - R < b.maxX && z + R > b.minZ && z - R < b.maxZ;
    const blocks = (b, y) => b.maxY > y + STEP && b.minY < y + H;
    // horizontal, axis by axis
    pl.pos.x += pl.vel.x * dt;
    for (const b of all) if (blocks(b, pl.pos.y) && overlapXZ(b, pl.pos.x, pl.pos.z)) {
      pl.pos.x = pl.vel.x > 0 ? b.minX - R - 1e-3 : pl.vel.x < 0 ? b.maxX + R + 1e-3 : (pl.pos.x < (b.minX + b.maxX) / 2 ? b.minX - R : b.maxX + R);
      pl.vel.x = 0;
    }
    pl.pos.z += pl.vel.z * dt;
    for (const b of all) if (blocks(b, pl.pos.y) && overlapXZ(b, pl.pos.x, pl.pos.z)) {
      pl.pos.z = pl.vel.z > 0 ? b.minZ - R - 1e-3 : pl.vel.z < 0 ? b.maxZ + R + 1e-3 : (pl.pos.z < (b.minZ + b.maxZ) / 2 ? b.minZ - R : b.maxZ + R);
      pl.vel.z = 0;
    }
    // vertical
    pl.pos.y += pl.vel.y * dt;
    let ground = 0;
    for (const b of all) if (overlapXZ(b, pl.pos.x, pl.pos.z) && b.maxY <= pl.pos.y + STEP && b.maxY > ground) ground = b.maxY;
    if (pl.vel.y > 0) for (const b of all) if (overlapXZ(b, pl.pos.x, pl.pos.z) && b.minY > pl.pos.y && b.minY < pl.pos.y + H) { pl.pos.y = b.minY - H; pl.vel.y = 0; }
    if (pl.pos.y <= ground && pl.vel.y <= 0) {
      if (!pl.grounded && pl.vel.y < -6) sfx('land');
      pl.pos.y = ground; pl.vel.y = 0; pl.grounded = true;
    } else if (pl.pos.y > ground + 0.05) pl.grounded = false;
    pl.height = pl.pos.y - ground;
    // keep inside the lot
    const bd = this.bounds;
    pl.pos.x = THREE.MathUtils.clamp(pl.pos.x, bd.minX, bd.maxX);
    pl.pos.z = THREE.MathUtils.clamp(pl.pos.z, bd.minZ, bd.maxZ);
  }

  updatePrompts() {
    let best = null, bd = Infinity;
    for (const p of this.prompts) {
      if (p.cond && !p.cond()) continue;
      const d = Math.hypot(p.pos.x - this.player.pos.x, p.pos.z - this.player.pos.z);
      if (d < p.r && d < bd) { bd = d; best = p; }
    }
    this.activePrompt = best;
    if (this.npc) this.npc.userData.wave = Math.hypot(this.npc.position.x - this.player.pos.x, this.npc.position.z - this.player.pos.z) < 9;
    return best;
  }
  interact() { if (this.activePrompt) { sfx('click'); this.activePrompt.action(); } }

  // ------------------------------------------------------------------ lifecycle
  enter() {
    this.active = true;
    this.keys.clear();
    this.rebuild();
  }
  exit() {
    this.active = false;
    this.keys.clear();
    this.clearGhost();
  }
  update(dt) {
    this.time = (this.time || 0) + dt;
    if (this.active) this.movePlayer(dt);
    const pl = this.player;
    this.avatar.position.copy(pl.pos);
    this.avatar.rotation.y = pl.yaw;
    this.avatar.userData.animate(dt, { speed: Math.hypot(pl.vel.x, pl.vel.z), grounded: pl.grounded, vy: pl.vel.y, height: pl.height });
    if (this.npc) this.npc.userData.animate(dt, { speed: 0, grounded: true, wave: this.npc.userData.wave });
    for (const f of this.animated) f(this.time);
    // camera rotation keys
    if (this.keys.has('KeyQ') || this.keys.has('Comma')) this.cam.yaw += dt * 2.2;
    if (this.keys.has('KeyZ') || this.keys.has('Period')) this.cam.yaw -= dt * 2.2;
    if (this.keys.has('PageUp')) this.cam.pitch = Math.min(1.35, this.cam.pitch + dt);
    if (this.keys.has('PageDown')) this.cam.pitch = Math.max(-0.2, this.cam.pitch - dt);
    // gently swing the camera behind the player while walking (Roblox-style follow) unless the user is dragging
    if (this.active && !this.dragging && Math.hypot(pl.vel.x, pl.vel.z) > 2 && this.autoCam) {
      let d = (pl.yaw + Math.PI) - this.cam.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.cam.yaw += d * (1 - Math.exp(-dt * 0.6));
    }
    // follow camera
    const tgt = this.cam.target.set(pl.pos.x, pl.pos.y + 1.7, pl.pos.z);
    this.cam.smooth.lerp(tgt, 1 - Math.exp(-dt * 12));
    const cp = Math.cos(this.cam.pitch), sp = Math.sin(this.cam.pitch);
    const c = this.camera.position;
    c.set(this.cam.smooth.x + Math.sin(this.cam.yaw) * cp * this.cam.dist, this.cam.smooth.y + sp * this.cam.dist, this.cam.smooth.z + Math.cos(this.cam.yaw) * cp * this.cam.dist);
    if (c.y < 0.4) c.y = 0.4;
    this.camera.lookAt(this.cam.smooth);
    // pop animation for freshly placed parts
    for (const [, m] of this.meshes) if (m.userData.pop !== undefined) {
      m.userData.pop += dt * 6;
      const s = m.userData.pop >= 1 ? 1 : 0.6 + 0.4 * Math.sin(m.userData.pop * Math.PI / 2) + Math.sin(m.userData.pop * Math.PI) * 0.12;
      m.scale.setScalar(s);
      if (m.userData.pop >= 1) delete m.userData.pop;
    }
    if (this.active) {
      this._g = ((this._g || 0) + 1) % 2;
      if (this._g === 0) this.updateGhost();
      this.updatePrompts();
    }
    // keep the shadow camera on the player
    this.sun.position.set(pl.pos.x - 30, 45, pl.pos.z + 22);
    this.sun.target.position.set(pl.pos.x, 0, pl.pos.z);
    this.sun.target.updateMatrixWorld();
  }
  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

export { LIFT };
