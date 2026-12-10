import * as THREE from 'three';

// Procedural PBR-ish textures. Each set is drawn as a height map plus a colour map,
// and a tangent-space normal map is derived from the height so surfaces catch the light.

let seed = 9871;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function makeCanvas(n) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  return c;
}

function normalFromHeight(hc, strength = 2) {
  const n = hc.width;
  const src = hc.getContext('2d').getImageData(0, 0, n, n).data;
  const out = makeCanvas(n);
  const g = out.getContext('2d');
  const img = g.createImageData(n, n);
  const h = (x, y) => src[(((y + n) % n) * n + ((x + n) % n)) * 4] / 255;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 4;
      img.data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}

function tex(canvas, { srgb = true, repeat = 1 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}

// draw(h, c, n): h = height ctx (grey), c = colour ctx
function makeSet(n, draw, { strength = 2, repeat = 1 } = {}) {
  const hc = makeCanvas(n), cc = makeCanvas(n);
  const h = hc.getContext('2d'), c = cc.getContext('2d');
  h.fillStyle = '#808080'; h.fillRect(0, 0, n, n);
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, n, n);
  draw(h, c, n);
  return { map: tex(cc, { repeat }), normalMap: tex(normalFromHeight(hc, strength), { srgb: false, repeat }) };
}

function bevelFrame(h, n, w, lo = '#4a4a4a') {
  // darker (lower) rim so every tile reads as a separate, chamfered panel
  const g = h.createLinearGradient(0, 0, w, 0);
  for (const [x, y, ww, hh, dir] of [[0, 0, n, w, 'v'], [0, n - w, n, w, 'v2'], [0, 0, w, n, 'h'], [n - w, 0, w, n, 'h2']]) {
    let gr;
    if (dir === 'v') gr = h.createLinearGradient(0, 0, 0, w);
    else if (dir === 'v2') gr = h.createLinearGradient(0, n, 0, n - w);
    else if (dir === 'h') gr = h.createLinearGradient(0, 0, w, 0);
    else gr = h.createLinearGradient(n, 0, n - w, 0);
    gr.addColorStop(0, lo); gr.addColorStop(1, 'rgba(128,128,128,0)');
    h.fillStyle = gr; h.fillRect(x, y, ww, hh);
  }
  void g;
}
function rivet(h, c, x, y, r, col = 'rgba(60,60,60,0.55)') {
  const g = h.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#8a8a8a');
  h.fillStyle = g; h.beginPath(); h.arc(x, y, r, 0, 7); h.fill();
  c.fillStyle = col; c.beginPath(); c.arc(x, y, r * 1.15, 0, 7); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.arc(x - r * 0.3, y - r * 0.3, r * 0.45, 0, 7); c.fill();
}

export const T = {};

export function buildTextures() {
  seed = 9871;
  // ---------- wood planks ----------
  T.wood = makeSet(256, (h, c, n) => {
    const planks = 3, ph = n / planks;
    for (let p = 0; p < planks; p++) {
      const y0 = p * ph;
      const tone = 0.86 + rnd() * 0.14;
      c.fillStyle = `rgb(${255 * tone | 0},${246 * tone | 0},${232 * tone | 0})`;
      c.fillRect(0, y0, n, ph);
      for (let i = 0; i < 26; i++) {
        const y = y0 + 4 + rnd() * (ph - 8), a = 0.05 + rnd() * 0.14, w = 0.6 + rnd() * 1.8;
        c.strokeStyle = `rgba(90,55,25,${a})`; c.lineWidth = w;
        h.strokeStyle = `rgba(100,100,100,${a * 2})`; h.lineWidth = w;
        const ph2 = rnd() * 6, amp = 0.6 + rnd() * 2.2;
        for (const ctx of [c, h]) {
          ctx.beginPath(); ctx.moveTo(0, y);
          for (let x = 0; x <= n; x += 8) ctx.lineTo(x, y + Math.sin(x * 0.03 + ph2) * amp);
          ctx.stroke();
        }
      }
      if (rnd() < 0.8) { // knot
        const kx = 30 + rnd() * (n - 60), ky = y0 + ph * (0.3 + rnd() * 0.4);
        for (let r = 9; r > 1; r -= 2) {
          c.strokeStyle = `rgba(80,45,20,${0.12 + (9 - r) * 0.04})`; c.lineWidth = 1.5;
          c.beginPath(); c.ellipse(kx, ky, r * 1.8, r, 0, 0, 7); c.stroke();
        }
      }
      // seam between planks
      h.fillStyle = '#202020'; h.fillRect(0, y0, n, 3);
      c.fillStyle = 'rgba(60,35,15,0.55)'; c.fillRect(0, y0, n, 2);
      // nails
      for (const x of [14, n - 14]) rivet(h, c, x, y0 + ph / 2, 3.2, 'rgba(40,40,40,0.6)');
    }
    bevelFrame(h, n, 10, '#3a3a3a');
    c.strokeStyle = 'rgba(70,40,15,0.35)'; c.lineWidth = 6; c.strokeRect(0, 0, n, n);
  }, { strength: 2.5 });

  // ---------- riveted rusty iron ----------
  T.rust = makeSet(256, (h, c, n) => {
    c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 900; i++) {
      const x = rnd() * n, y = rnd() * n, r = 1 + rnd() * rnd() * 14;
      const k = rnd();
      c.fillStyle = k < 0.45 ? `rgba(160,80,35,${rnd() * 0.22})` : k < 0.8 ? `rgba(60,60,60,${rnd() * 0.12})` : `rgba(255,255,255,${rnd() * 0.1})`;
      c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
      if (k < 0.45) { h.fillStyle = `rgba(150,150,150,${rnd() * 0.3})`; h.beginPath(); h.arc(x, y, r, 0, 7); h.fill(); }
    }
    // rust streaks running down from rivets
    for (let i = 0; i < 10; i++) {
      const x = rnd() * n;
      const gr = c.createLinearGradient(0, 20, 0, 20 + 80 + rnd() * 80);
      gr.addColorStop(0, 'rgba(150,70,25,0.35)'); gr.addColorStop(1, 'rgba(150,70,25,0)');
      c.fillStyle = gr; c.fillRect(x, 20, 3 + rnd() * 5, 200);
    }
    bevelFrame(h, n, 16, '#303030');
    // weld seam + panel line
    h.fillStyle = '#5a5a5a'; h.fillRect(0, n / 2 - 2, n, 4);
    c.fillStyle = 'rgba(50,50,50,0.35)'; c.fillRect(0, n / 2 - 1, n, 2);
    for (let x = 16; x < n; x += 32) { rivet(h, c, x, 10, 4.5); rivet(h, c, x, n - 10, 4.5); }
    for (let y = 48; y < n - 20; y += 32) { rivet(h, c, 10, y, 4.5); rivet(h, c, n - 10, y, 4.5); }
    c.strokeStyle = 'rgba(30,30,30,0.5)'; c.lineWidth = 5; c.strokeRect(0, 0, n, n);
  }, { strength: 3 });

  // ---------- aluminium diamond tread plate ----------
  T.metal = makeSet(256, (h, c, n) => {
    c.fillStyle = '#f2f4f6'; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 200; i++) { // brushed streaks
      c.strokeStyle = `rgba(${rnd() < 0.5 ? 255 : 150},${rnd() < 0.5 ? 255 : 150},${rnd() < 0.5 ? 255 : 160},0.07)`;
      const y = rnd() * n; c.beginPath(); c.moveTo(0, y); c.lineTo(n, y + rnd() * 2); c.stroke();
    }
    const s = 32;
    for (let y = 0; y < n + s; y += s) {
      for (let x = 0; x < n + s; x += s) {
        const ox = (y / s) % 2 ? s / 2 : 0;
        const cx = x + ox, cy = y;
        const ang = ((y / s) % 2 ? -1 : 1) * 0.75;
        for (const [ctx, col] of [[h, '#ffffff'], [c, 'rgba(255,255,255,0.6)']]) {
          ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
          const gr = ctx.createLinearGradient(-12, 0, 12, 0);
          gr.addColorStop(0, ctx === h ? '#9a9a9a' : 'rgba(120,130,140,0.35)');
          gr.addColorStop(0.5, col);
          gr.addColorStop(1, ctx === h ? '#9a9a9a' : 'rgba(120,130,140,0.35)');
          ctx.fillStyle = gr;
          ctx.beginPath(); ctx.ellipse(0, 0, 12, 3.2, 0, 0, 7); ctx.fill();
          ctx.restore();
        }
      }
    }
    bevelFrame(h, n, 12, '#3a3a3a');
    for (const [x, y] of [[12, 12], [n - 12, 12], [12, n - 12], [n - 12, n - 12]]) rivet(h, c, x, y, 5, 'rgba(70,70,80,0.5)');
    c.strokeStyle = 'rgba(80,90,100,0.45)'; c.lineWidth = 4; c.strokeRect(0, 0, n, n);
  }, { strength: 2.5 });

  // ---------- carbon weave ----------
  T.carbon = makeSet(128, (h, c, n) => {
    const s = 8;
    for (let y = 0; y < n; y += s) for (let x = 0; x < n; x += s) {
      const on = (((x + y) / s) | 0) % 2 === 0;
      for (const ctx of [h, c]) {
        const gr = ctx.createLinearGradient(x, y, on ? x + s : x, on ? y : y + s);
        gr.addColorStop(0, ctx === h ? '#606060' : '#8a8f96');
        gr.addColorStop(0.5, ctx === h ? '#d0d0d0' : '#ffffff');
        gr.addColorStop(1, ctx === h ? '#606060' : '#8a8f96');
        ctx.fillStyle = gr; ctx.fillRect(x, y, s, s);
      }
    }
  }, { strength: 1.2, repeat: 2 });

  // ---------- tyre tread (u around the tyre, v across) ----------
  T.tread = makeSet(256, (h, c, n) => {
    c.fillStyle = '#3c3c3e'; c.fillRect(0, 0, n, n);
    h.fillStyle = '#d0d0d0'; h.fillRect(0, 0, n, n);
    const blocks = 16, bw = n / blocks;
    for (let i = 0; i < blocks; i++) {
      const x = i * bw;
      // chevron grooves
      for (const ctx of [h, c]) {
        ctx.fillStyle = ctx === h ? '#202020' : '#1d1d1f';
        ctx.beginPath();
        ctx.moveTo(x, n * 0.08); ctx.lineTo(x + bw * 0.35, n * 0.08); ctx.lineTo(x + bw * 0.75, n * 0.46); ctx.lineTo(x + bw * 0.4, n * 0.46); ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x, n * 0.92); ctx.lineTo(x + bw * 0.35, n * 0.92); ctx.lineTo(x + bw * 0.75, n * 0.54); ctx.lineTo(x + bw * 0.4, n * 0.54); ctx.closePath(); ctx.fill();
      }
    }
    h.fillStyle = '#303030'; h.fillRect(0, n * 0.48, n, n * 0.04);
  }, { strength: 3 });

  // ---------- quilted leather ----------
  T.leather = makeSet(128, (h, c, n) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, n, n);
    const s = 32;
    for (let y = 0; y < n; y += s) for (let x = 0; x < n; x += s) {
      const gr = h.createRadialGradient(x + s / 2, y + s / 2, 2, x + s / 2, y + s / 2, s * 0.7);
      gr.addColorStop(0, '#e0e0e0'); gr.addColorStop(1, '#505050');
      h.fillStyle = gr; h.fillRect(x, y, s, s);
      const gc = c.createRadialGradient(x + s / 2, y + s / 2, 2, x + s / 2, y + s / 2, s * 0.7);
      gc.addColorStop(0, 'rgba(255,255,255,0.15)'); gc.addColorStop(1, 'rgba(0,0,0,0.25)');
      c.fillStyle = gc; c.fillRect(x, y, s, s);
    }
    c.setLineDash([3, 3]); c.strokeStyle = 'rgba(255,240,210,0.5)'; c.lineWidth = 1;
    for (let i = 0; i <= n; i += s) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, n); c.stroke(); c.beginPath(); c.moveTo(0, i); c.lineTo(n, i); c.stroke(); }
  }, { strength: 2, repeat: 1 });

  // ---------- concrete floor ----------
  T.concrete = makeSet(256, (h, c, n) => {
    c.fillStyle = '#e4e2df'; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 2500; i++) {
      const v = rnd();
      c.fillStyle = `rgba(${v < 0.5 ? 0 : 255},${v < 0.5 ? 0 : 255},${v < 0.5 ? 0 : 255},${rnd() * 0.06})`;
      c.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 3, 1 + rnd() * 3);
    }
    for (let i = 0; i < 8; i++) {
      const x = rnd() * n, y = rnd() * n, r = 10 + rnd() * 40;
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(60,50,40,0.12)'); gr.addColorStop(1, 'rgba(60,50,40,0)');
      c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    h.fillStyle = '#303030'; h.fillRect(0, 0, n, 3); h.fillRect(0, 0, 3, n);
    c.fillStyle = 'rgba(40,40,40,0.4)'; c.fillRect(0, 0, n, 2); c.fillRect(0, 0, 2, n);
  }, { strength: 2, repeat: 1 });

  // ---------- painted tread plate for the build pad ----------
  T.grate = makeSet(128, (h, c, n) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, n, n);
    h.fillStyle = '#909090'; h.fillRect(0, 0, n, n);
    h.fillStyle = '#3a3a3a'; h.fillRect(0, 0, n, 4); h.fillRect(0, 0, 4, n);
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, 0, n, 3); c.fillRect(0, 0, 3, n);
    for (const [x, y] of [[14, 14], [n - 10, 14], [14, n - 10], [n - 10, n - 10]]) rivet(h, c, x, y, 3, 'rgba(0,0,0,0.3)');
    c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(8, 8, n - 16, n - 16);
  }, { strength: 2 });

  // ---------- corrugated sheet metal (walls/roofs) ----------
  T.corrugated = makeSet(128, (h, c, n) => {
    for (let x = 0; x < n; x++) {
      const v = 0.5 + 0.5 * Math.sin((x / n) * Math.PI * 2 * 8);
      h.fillStyle = `rgb(${v * 255 | 0},${v * 255 | 0},${v * 255 | 0})`; h.fillRect(x, 0, 1, n);
      c.fillStyle = `rgba(255,255,255,${0.75 + v * 0.25})`; c.fillRect(x, 0, 1, n);
    }
    for (let i = 0; i < 60; i++) {
      c.fillStyle = `rgba(120,70,30,${rnd() * 0.12})`;
      c.beginPath(); c.arc(rnd() * n, rnd() * n, 2 + rnd() * 10, 0, 7); c.fill();
    }
  }, { strength: 4 });

  // ---------- brick ----------
  T.brick = makeSet(256, (h, c, n) => {
    c.fillStyle = '#d8d2c8'; c.fillRect(0, 0, n, n);
    h.fillStyle = '#303030'; h.fillRect(0, 0, n, n);
    const bh = n / 8, bw = n / 4;
    for (let r = 0; r < 8; r++) for (let k = -1; k < 5; k++) {
      const x = k * bw + (r % 2 ? bw / 2 : 0) + 2, y = r * bh + 2;
      const t = 0.8 + rnd() * 0.2;
      c.fillStyle = `rgb(${255 * t | 0},${235 * t | 0},${225 * t | 0})`; c.fillRect(x, y, bw - 4, bh - 4);
      h.fillStyle = '#c0c0c0'; h.fillRect(x, y, bw - 4, bh - 4);
    }
  }, { strength: 2 });

  // ---------- asphalt (tiling, no markings) ----------
  T.asphalt = makeSet(256, (h, c, n) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 5000; i++) {
      const v = rnd();
      c.fillStyle = `rgba(${v < 0.5 ? 0 : 255},${v < 0.5 ? 0 : 255},${v < 0.5 ? 0 : 255},${0.05 + rnd() * 0.1})`;
      const x = rnd() * n, y = rnd() * n, s = 1 + rnd() * 2.5;
      c.fillRect(x, y, s, s);
      h.fillStyle = v < 0.5 ? '#606060' : '#a0a0a0'; h.fillRect(x, y, s, s);
    }
    for (let i = 0; i < 3; i++) {
      c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 1.5;
      c.beginPath(); let x = rnd() * n, y = rnd() * n; c.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 30; y += rnd() * 20; c.lineTo(x, y); }
      c.stroke();
    }
  }, { strength: 1.5 });
}
