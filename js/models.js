import * as THREE from 'three';
import { ITEMS, RARITIES } from './data.js';

// ---------- procedural textures (grayscale detail, tinted by material colour) ----------
function canvasTex(size, draw, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}
const rand = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

export const TEX = {};
export function initTextures() {
  TEX.wood = canvasTex(128, (g, n) => {
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 40; i++) {
      const y = rand() * n, a = 0.05 + rand() * 0.12;
      g.strokeStyle = `rgba(60,40,20,${a})`; g.lineWidth = 1 + rand() * 2;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= n; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + i) * 2);
      g.stroke();
    }
    g.strokeStyle = 'rgba(40,25,10,0.35)'; g.lineWidth = 3; g.strokeRect(1, 1, n - 2, n - 2);
  });
  TEX.rust = canvasTex(128, (g, n) => {
    g.fillStyle = '#d0d0d0'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = rand() < 0.5 ? `rgba(150,70,30,${rand() * 0.35})` : `rgba(40,40,40,${rand() * 0.25})`;
      g.beginPath(); g.arc(rand() * n, rand() * n, 1 + rand() * 6, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(30,30,30,0.6)';
    for (const [x, y] of [[10, 10], [n - 10, 10], [10, n - 10], [n - 10, n - 10]]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(20,20,20,0.4)'; g.lineWidth = 3; g.strokeRect(1, 1, n - 2, n - 2);
  });
  TEX.metal = canvasTex(128, (g, n) => {
    g.fillStyle = '#eeeeee'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 120; i++) {
      g.strokeStyle = `rgba(${rand() < 0.5 ? 255 : 120},${rand() < 0.5 ? 255 : 120},${rand() < 0.5 ? 255 : 120},0.08)`;
      const y = rand() * n; g.beginPath(); g.moveTo(0, y); g.lineTo(n, y + rand() * 3); g.stroke();
    }
    g.fillStyle = 'rgba(80,80,80,0.5)';
    for (const [x, y] of [[8, 8], [n - 8, 8], [8, n - 8], [n - 8, n - 8]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(60,60,60,0.35)'; g.lineWidth = 2; g.strokeRect(1, 1, n - 2, n - 2);
  });
  TEX.carbon = canvasTex(64, (g, n) => {
    const s = 8;
    for (let y = 0; y < n; y += s) for (let x = 0; x < n; x += s) {
      const on = ((x + y) / s) % 2 === 0;
      const gr = g.createLinearGradient(x, y, on ? x + s : x, on ? y : y + s);
      gr.addColorStop(0, '#9a9a9a'); gr.addColorStop(0.5, '#e6e6e6'); gr.addColorStop(1, '#9a9a9a');
      g.fillStyle = gr; g.fillRect(x, y, s, s);
    }
  }, 2);
  TEX.tread = canvasTex(64, (g, n) => {
    g.fillStyle = '#3a3a3a'; g.fillRect(0, 0, n, n);
    g.fillStyle = '#1c1c1c';
    for (let x = 0; x < n; x += 8) { g.fillRect(x, 0, 4, n * 0.45); g.fillRect(x + 4, n * 0.55, 4, n * 0.45); }
  });
  TEX.tread.repeat.set(4, 1);
}

// ---------- geometry helpers ----------
const geo = {};
function wedgeGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5); s.lineTo(0.5, -0.5); s.lineTo(-0.5, 0.5); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(0.5, 0, 0);
  g.computeVertexNormals();
  // planar UVs so textures look sane
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) + pos.getZ(i) + 0.5, pos.getY(i) + 0.5);
  return g;
}
function initGeo() {
  geo.cube = new THREE.BoxGeometry(1, 1, 1);
  geo.slab = new THREE.BoxGeometry(1, 0.5, 1).translate(0, -0.25, 0);
  geo.wedge = wedgeGeometry();
}

const matCache = new Map();
export function mat(color, opts = {}) {
  const k = `${color}|${opts.map ? opts.map.uuid : ''}|${opts.metal || 0}|${opts.rough ?? 0.75}|${opts.emissive || 0}`;
  if (!matCache.has(k)) {
    matCache.set(k, new THREE.MeshStandardMaterial({
      color, map: opts.map || null, metalness: opts.metal || 0, roughness: opts.rough ?? 0.75,
      emissive: opts.emissive || 0, emissiveIntensity: opts.emissive ? 0.8 : 0, flatShading: !!opts.flat,
    }));
  }
  return matCache.get(k);
}

function box(w, h, d, m, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  return mesh;
}
function cyl(rt, rb, h, m, seg = 16) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
}

// ---------- part meshes ----------
// Every part is built in a unit cell centred on the origin, facing +Z.
export function makePart(id, { color, rot = 0 } = {}) {
  if (!geo.cube) initGeo();
  const d = ITEMS[id];
  const root = new THREE.Group();
  let body;
  switch (d.cat) {
    case 'frame': {
      const metal = d.mat === 'alu' ? 0.6 : d.mat === 'iron' ? 0.35 : d.mat === 'carbon' ? 0.3 : 0;
      const rough = d.mat === 'alu' ? 0.35 : d.mat === 'carbon' ? 0.4 : 0.8;
      body = new THREE.Mesh(geo[d.shape], mat(color ?? d.color, { map: TEX[d.tex], metal, rough }));
      root.add(body);
      break;
    }
    case 'wheel': {
      const g = new THREE.Group();
      g.name = 'wheel';
      const spin = new THREE.Group();
      spin.name = 'spin';
      const width = Math.min(0.8, 0.35 + d.r * 0.4);
      const tire = cyl(d.r, d.r, width, [mat(0x2a2a2c, { map: TEX.tread, rough: 0.95 }), mat(0x1e1e20, { rough: 0.95 }), mat(0x1e1e20, { rough: 0.95 })], 20);
      tire.rotation.z = Math.PI / 2;
      spin.add(tire);
      const hub = cyl(d.r * 0.55, d.r * 0.55, width + 0.04, mat(d.hub, { metal: 0.5, rough: 0.35 }), 12);
      hub.rotation.z = Math.PI / 2;
      spin.add(hub);
      const cap = cyl(d.r * 0.18, d.r * 0.18, width + 0.1, mat(0x30343a, { metal: 0.6, rough: 0.3 }), 8);
      cap.rotation.z = Math.PI / 2;
      spin.add(cap);
      for (let i = 0; i < 5; i++) {
        const spoke = box(width + 0.06, d.r * 0.1, d.r * 0.9, mat(0x30343a, { metal: 0.6, rough: 0.3 }));
        spoke.rotation.x = (i / 5) * Math.PI;
        spin.add(spoke);
      }
      g.add(spin);
      // small axle stub that visually connects to the frame
      const axle = cyl(0.08, 0.08, 1, mat(0x555a62, { metal: 0.6, rough: 0.4 }), 8);
      axle.rotation.z = Math.PI / 2;
      root.add(axle);
      root.add(g);
      body = g;
      root.userData.wheel = { r: d.r };
      break;
    }
    case 'engine': {
      const rar = RARITIES.find((r) => r.id === d.rarity);
      const rc = new THREE.Color(rar.color).getHex();
      const block = box(0.78, 0.5, 0.86, mat(d.color, { metal: 0.4, rough: 0.5 }), 0, -0.2, 0);
      root.add(block);
      root.add(box(0.82, 0.06, 0.9, mat(rc, { metal: 0.3, rough: 0.4, emissive: d.rarity === 'common' ? 0 : rc }), 0, 0.07, 0));
      const heads = d.type === 'mower' || d.type === 'twin' ? 1 : 2;
      for (let i = 0; i < heads; i++) {
        const hx = heads === 1 ? 0 : (i ? 0.2 : -0.2);
        const h = box(0.3, 0.25, 0.74, mat(0x9aa2ad, { metal: 0.7, rough: 0.3 }), hx, 0.22, 0);
        h.rotation.z = heads === 1 ? 0 : (i ? -0.35 : 0.35);
        root.add(h);
        for (let k = -2; k <= 2; k++) root.add(box(0.32, 0.02, 0.04, mat(0x5a626d, { metal: 0.6 }), hx, 0.36, k * 0.14));
      }
      const pulley = cyl(0.16, 0.16, 0.08, mat(0x1d1f24, { metal: 0.5 }), 14);
      pulley.rotation.x = Math.PI / 2; pulley.position.set(0, -0.15, 0.46); root.add(pulley);
      const pipe = cyl(0.06, 0.06, 0.5, mat(0x6b6f76, { metal: 0.8, rough: 0.3 }), 8);
      pipe.rotation.x = Math.PI / 2; pipe.position.set(0.32, 0.1, -0.35); root.add(pipe);
      if (d.type === 'rotor' || d.type === 'v12') {
        const t = cyl(0.18, 0.12, 0.3, mat(0xd0d4da, { metal: 0.8, rough: 0.2 }), 14);
        t.position.set(-0.25, 0.3, -0.2); root.add(t);
      }
      break;
    }
    case 'fuel': {
      const m = mat(d.color, { metal: 0.3, rough: 0.45 });
      if (d.id === 'can') {
        root.add(box(0.5, 0.78, 0.72, m, 0, -0.1, 0));
        root.add(box(0.12, 0.12, 0.12, mat(0x30343a), 0.1, 0.33, 0.24));
        root.add(box(0.1, 0.06, 0.4, mat(0x30343a), -0.05, 0.33, -0.08));
      } else if (d.id === 'drum') {
        const c = cyl(0.42, 0.42, 0.94, m, 18); root.add(c);
        for (const y of [-0.25, 0.25]) { const r = cyl(0.44, 0.44, 0.04, mat(0x1d1f24), 18); r.position.y = y; root.add(r); }
      } else if (d.id === 'hydro') {
        const c = cyl(0.36, 0.36, 0.8, mat(d.color, { metal: 0.2, rough: 0.2, emissive: 0x0b6066 }), 18);
        c.rotation.x = Math.PI / 2; root.add(c);
        for (const z of [-0.3, 0, 0.3]) { const r = cyl(0.38, 0.38, 0.05, mat(0xe8eef2, { metal: 0.8 }), 18); r.rotation.x = Math.PI / 2; r.position.z = z; root.add(r); }
      } else {
        const r = d.id === 'bigtank' ? 0.46 : 0.36;
        const c = cyl(r, r, 0.94, m, 18); c.rotation.x = Math.PI / 2; c.position.y = r - 0.5; root.add(c);
        for (const z of [-0.25, 0.25]) { const s = box(r * 2 + 0.04, 0.05, 0.06, mat(0x1d1f24), 0, r - 0.5, z); root.add(s); }
        const capm = cyl(0.07, 0.07, 0.1, mat(0xcfd6de, { metal: 0.8 }), 10); capm.position.set(0, r * 2 - 0.47, 0.1); root.add(capm);
      }
      break;
    }
    case 'seat': {
      const m = mat(color ?? d.color, { rough: 0.6 });
      root.add(box(0.8, 0.18, 0.7, m, 0, -0.3, 0.05));
      root.add(box(0.8, 0.7, 0.16, m, 0, 0.05, -0.32));
      root.add(box(0.84, 0.12, 0.84, mat(0x30343a, { metal: 0.5 }), 0, -0.44, 0));
      if (d.id === 'cage') {
        const bar = mat(0xf0c419, { metal: 0.6, rough: 0.35 });
        for (const x of [-0.42, 0.42]) {
          const p = cyl(0.04, 0.04, 1.0, bar, 8); p.position.set(x, 0.0, -0.42); root.add(p);
        }
        root.add(box(0.9, 0.06, 0.06, bar, 0, 0.48, -0.42));
      }
      if (d.id === 'bucket') root.add(box(0.12, 0.4, 0.5, m, 0.38, -0.12, 0)), root.add(box(0.12, 0.4, 0.5, m, -0.38, -0.12, 0));
      break;
    }
    case 'booster': {
      const s = d.id === 'bottle' ? 0.22 : d.id === 'sled' ? 0.3 : 0.38;
      const b = cyl(s, s, 0.8, mat(d.color, { metal: 0.4, rough: 0.4 }), 14); b.rotation.x = Math.PI / 2; b.position.z = 0.05; root.add(b);
      const nose = cyl(0.01, s, 0.25, mat(0xf4efe6, { rough: 0.5 }), 14); nose.rotation.x = Math.PI / 2; nose.position.z = 0.55; root.add(nose);
      const noz = cyl(s * 0.9, s * 0.6, 0.18, mat(0x30343a, { metal: 0.8, rough: 0.3 }), 14); noz.rotation.x = -Math.PI / 2; noz.position.z = -0.42; root.add(noz);
      for (let i = 0; i < 3; i++) {
        const fin = box(0.03, s * 1.2, 0.3, mat(0xf4efe6), 0, 0, -0.2);
        const piv = new THREE.Group(); piv.rotation.z = (i / 3) * Math.PI * 2; fin.position.y = s; piv.add(fin); root.add(piv);
      }
      const flame = new THREE.Mesh(new THREE.ConeGeometry(s * 0.8, 1.6, 12, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      flame.rotation.x = -Math.PI / 2; flame.position.z = -1.3; flame.visible = false; flame.name = 'flame';
      root.add(flame);
      break;
    }
    case 'wing': {
      const m = mat(color ?? d.color, { rough: 0.5 });
      const span = d.id === 'glider' ? 1.0 : 0.96;
      const w = box(span, 0.07, 0.9, m, 0, 0, 0); w.rotation.x = -0.08; root.add(w);
      root.add(box(span, 0.12, 0.14, m, 0, 0.02, 0.38));
      root.add(box(0.08, 0.4, 0.5, mat(0x30343a, { metal: 0.4 }), 0, -0.25, 0));
      break;
    }
  }
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.rotation.y = (rot * Math.PI) / 2;
  root.userData.id = id;
  return root;
}

export function ghostify(obj, ok) {
  const m = new THREE.MeshBasicMaterial({ color: ok ? 0x6dffb0 : 0xff5a4a, transparent: true, opacity: 0.4, depthWrite: false });
  obj.traverse((o) => {
    if (o.isMesh) { o.material = m; o.castShadow = false; o.receiveShadow = false; }
  });
  return obj;
}

// Small icon renderer for shop / hotbar thumbnails.
const iconCache = new Map();
let iconRenderer, iconScene, iconCam;
export function partIcon(id, color) {
  const k = `${id}|${color ?? ''}`;
  if (iconCache.has(k)) return iconCache.get(k);
  if (!iconRenderer) {
    iconRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    iconRenderer.setSize(128, 128);
    iconRenderer.outputColorSpace = THREE.SRGBColorSpace;
    iconScene = new THREE.Scene();
    iconScene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2.2));
    const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(3, 5, 4); iconScene.add(dl);
    iconCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    iconCam.position.set(2.2, 1.7, 2.6); iconCam.lookAt(0, -0.05, 0);
  }
  const obj = makePart(id, { color, rot: ITEMS[id].cat === 'wheel' ? 1 : 0 });
  const d = ITEMS[id];
  if (d.cat === 'wheel') obj.scale.setScalar(Math.min(1.4, 0.75 / d.r));
  iconScene.add(obj);
  iconRenderer.render(iconScene, iconCam);
  const url = iconRenderer.domElement.toDataURL();
  iconScene.remove(obj);
  iconCache.set(k, url);
  return url;
}

export function crateIcon(crate) {
  const k = `crate|${crate.id}`;
  if (iconCache.has(k)) return iconCache.get(k);
  partIcon('pine_cube'); // ensure renderer exists
  const g = new THREE.Group();
  const c = new THREE.Color(crate.color).getHex();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.9, 1), mat(c, { map: TEX.wood, rough: 0.7 })));
  const trim = mat(0x2a2d33, { metal: 0.6, rough: 0.4 });
  for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) g.add(box(0.1, 0.94, 0.1, trim, x, 0, z));
  for (const y of [-0.45, 0.45]) { g.add(box(1.06, 0.08, 0.1, trim, 0, y, 0.5)); g.add(box(0.1, 0.08, 1.06, trim, 0.5, y, 0)); g.add(box(1.06, 0.08, 0.1, trim, 0, y, -0.5)); g.add(box(0.1, 0.08, 1.06, trim, -0.5, y, 0)); }
  // gear emblem
  const gear = cyl(0.22, 0.22, 0.04, mat(0xf4efe6, { rough: 0.5 }), 8); gear.rotation.x = Math.PI / 2; gear.position.z = 0.52; g.add(gear);
  const gear2 = cyl(0.2, 0.2, 0.04, mat(0xf4efe6, { rough: 0.5 }), 8); gear2.rotation.x = Math.PI / 2; gear2.rotation.y = Math.PI / 8; gear2.position.z = 0.52; g.add(gear2);
  const hole = cyl(0.08, 0.08, 0.06, trim, 12); hole.rotation.x = Math.PI / 2; hole.position.z = 0.53; g.add(hole);
  g.rotation.y = 0.15;
  iconScene.add(g);
  iconRenderer.render(iconScene, iconCam);
  const url = iconRenderer.domElement.toDataURL();
  iconScene.remove(g);
  iconCache.set(k, url);
  return url;
}
