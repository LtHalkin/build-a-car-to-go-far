// Heading-up minimap of nearby roads, towns, fuel and landmarks.
import { loadedEdges, nodeInfo, CELL, WATER, baseHeight } from './terrain.js';

const COLORS = { highway: '#f2c230', road: '#e8e4dc', dirt: '#b08a5a' };
const WIDTH = { highway: 5, road: 3.6, dirt: 2.6 };

export class Minimap {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.range = 380; // metres from centre to edge
    this.t = 0;
    this.water = null;
  }
  draw(px, pz, yaw, discovered, traffic) {
    const c = this.c, g = this.g;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const S = c.clientWidth || 180;
    if (c.width !== Math.round(S * dpr)) { c.width = c.height = Math.round(S * dpr); }
    const R = c.width / 2;
    const k = R / this.range;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.save();
    g.beginPath(); g.arc(R, R, R - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = 'rgba(27,31,42,0.82)'; g.fillRect(0, 0, c.width, c.height);
    // world -> map: rotate so the car's heading points up. +x is to the car's left in this world.
    // heading-up: forward is up, the car's left (+x when facing +z) is screen-left
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const a = -cs * k, b = -sn * k, cc = sn * k, d = -cs * k;
    g.setTransform(a, b, cc, d, R - (a * px + cc * pz), R - (b * px + d * pz));
    const toScreen = (x, z) => [a * (x - px) + cc * (z - pz), b * (x - px) + d * (z - pz)];
    // lakes (coarse sample, cached per position bucket)
    const wk = `${Math.round(px / 60)},${Math.round(pz / 60)}`;
    if (this.waterKey !== wk) {
      this.waterKey = wk;
      this.water = [];
      for (let x = px - this.range * 1.5; x < px + this.range * 1.5; x += 24) for (let z = pz - this.range * 1.5; z < pz + this.range * 1.5; z += 24) if (baseHeight(x, z) < WATER) this.water.push(x, z);
    }
    g.fillStyle = 'rgba(60,150,220,0.55)';
    for (let i = 0; i < this.water.length; i += 2) g.fillRect(this.water[i] - 13, this.water[i + 1] - 13, 26, 26);
    // roads
    g.lineCap = 'round'; g.lineJoin = 'round';
    const lim = this.range * 1.6;
    for (const type of ['dirt', 'road', 'highway']) {
      g.strokeStyle = COLORS[type];
      g.lineWidth = WIDTH[type] / k;
      g.beginPath();
      for (const [, e] of loadedEdges) {
        if (e.type !== type) continue;
        const mx = (e.xs[0] + e.xs[e.n - 1]) / 2, mz = (e.zs[0] + e.zs[e.n - 1]) / 2;
        if (Math.abs(mx - px) > lim + e.L / 2 || Math.abs(mz - pz) > lim + e.L / 2) continue;
        g.moveTo(e.xs[0], e.zs[0]);
        for (let n = 2; n < e.n; n += 2) g.lineTo(e.xs[n], e.zs[n]);
        g.lineTo(e.xs[e.n - 1], e.zs[e.n - 1]);
      }
      g.stroke();
    }
    // traffic dots
    if (traffic) {
      g.fillStyle = '#ff8a80';
      for (const t of traffic) g.fillRect(t.x - 3 / k, t.z - 3 / k, 6 / k, 6 / k);
    }
    // nodes
    const ci = Math.round(px / CELL), cj = Math.round(pz / CELL);
    const icons = [];
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      const N = nodeInfo(i, j);
      if (N.kind === 'town') {
        g.fillStyle = 'rgba(255,244,224,0.25)';
        g.beginPath(); g.arc(N.x, N.z, 120, 0, Math.PI * 2); g.fill();
        icons.push([N.x, N.z, N.name, '#fff4e0', 'town']);
        if (N.gas) icons.push([N.gas.x, N.gas.z, '⛽', '#2ec4b6', 'gas']);
      } else if (N.landmark) {
        const found = discovered && discovered[N.landmark.key];
        icons.push([N.landmark.x, N.landmark.z, found ? '★' : '?', found ? '#ffc23a' : '#ffc23a', 'lm']);
      }
    }
    g.restore();
    // icons drawn upright
    g.save();
    g.setTransform(1, 0, 0, 1, R, R);
    for (const [x, z, label, col, kind] of icons) {
      let [sx, sy] = toScreen(x, z);
      const d = Math.hypot(sx, sy);
      const edge = R - 14;
      if (d > edge) { if (kind !== 'lm' || d > R * 2.2) continue; sx *= edge / d; sy *= edge / d; }
      g.fillStyle = col;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      if (kind === 'town') { g.font = `bold ${11 * (R / 90)}px Rubik, sans-serif`; g.fillText(label, sx, sy); }
      else if (kind === 'gas') { g.font = `${14 * (R / 90)}px sans-serif`; g.fillText(label, sx, sy); }
      else {
        g.beginPath(); g.arc(sx, sy, 9 * (R / 90), 0, Math.PI * 2); g.fillStyle = '#1b1f2a'; g.fill();
        g.lineWidth = 2; g.strokeStyle = col; g.stroke();
        g.fillStyle = col; g.font = `bold ${12 * (R / 90)}px Rubik, sans-serif`; g.fillText(label, sx, sy + 1);
      }
    }
    // the car
    g.setTransform(1, 0, 0, 1, R, R);
    g.fillStyle = '#ff7a1a'; g.strokeStyle = '#1b1f2a'; g.lineWidth = 2;
    const s = R / 90;
    g.beginPath(); g.moveTo(0, -10 * s); g.lineTo(7 * s, 8 * s); g.lineTo(0, 4 * s); g.lineTo(-7 * s, 8 * s); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath(); g.arc(R, R, R - 2, 0, Math.PI * 2); g.lineWidth = 4; g.strokeStyle = '#1b1f2a'; g.stroke();
  }
}
