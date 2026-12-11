// Tiny WebAudio sound kit: engine drone, booster roar and UI blips. No audio files.
let ctx = null, master = null, muted = false;
let engine = null, boost = null;

export function initAudio(isMuted) {
  muted = isMuted;
  const start = () => {
    if (ctx) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.6;
      master.connect(ctx.destination);
    } catch { ctx = null; }
  };
  window.addEventListener('pointerdown', start, { once: false });
  window.addEventListener('keydown', start, { once: false });
}
export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.6;
}

function noiseBuffer() {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

export function engineStart() {
  if (!ctx || engine) return;
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.type = 'sawtooth'; o2.type = 'square';
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
  const g = ctx.createGain(); g.gain.value = 0;
  o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(master);
  o1.start(); o2.start();
  const n = ctx.createBufferSource(); n.buffer = noiseBuffer(); n.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.7;
  const bg = ctx.createGain(); bg.gain.value = 0;
  n.connect(bp); bp.connect(bg); bg.connect(master); n.start();
  engine = { o1, o2, lp, g };
  boost = { n, bg };
}
export function engineUpdate(speed, throttle, boosting, running, rpm) {
  if (!engine) return;
  const t = ctx.currentTime;
  const f = rpm ? 28 + rpm / 60 + throttle * 8 : 38 + speed * 2.2 + throttle * 25;
  engine.o1.frequency.setTargetAtTime(f, t, 0.08);
  engine.o2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
  engine.lp.frequency.setTargetAtTime(300 + throttle * 900 + (rpm ? rpm / 8 : speed * 8), t, 0.1);
  engine.g.gain.setTargetAtTime(running ? 0.05 + throttle * 0.07 : 0, t, 0.1);
  boost.bg.gain.setTargetAtTime(boosting ? 0.35 : 0, t, 0.05);
}
let skid = null;
export function skidUpdate(amount) {
  if (!ctx || muted) return;
  if (!skid) {
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(); n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 3;
    const g = ctx.createGain(); g.gain.value = 0;
    n.connect(bp); bp.connect(g); g.connect(master); n.start();
    skid = { g };
  }
  skid.g.gain.setTargetAtTime(Math.min(0.12, amount * 0.12), ctx.currentTime, 0.06);
}
export function engineStop() {
  if (skid) skid.g.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  if (!engine) return;
  const t = ctx.currentTime;
  engine.g.gain.setTargetAtTime(0, t, 0.05);
  boost.bg.gain.setTargetAtTime(0, t, 0.05);
  const e = engine, b = boost;
  setTimeout(() => { try { e.o1.stop(); e.o2.stop(); b.n.stop(); } catch {} }, 400);
  engine = null; boost = null;
}

const SFX = {
  clang: [[1180, 0.05, 'square', 0.07], [760, 0.09, 'triangle', 0.16], [430, 0.22, 'triangle', 0.12]],
  click: [[660, 0.04, 'square', 0.05]],
  place: [[220, 0.05, 'triangle', 0.18], [330, 0.05, 'triangle', 0.1]],
  erase: [[300, 0.06, 'triangle', 0.15], [180, 0.06, 'triangle', 0.1]],
  paint: [[880, 0.05, 'sine', 0.1]],
  buy: [[523, 0.07, 'square', 0.08], [784, 0.1, 'square', 0.08]],
  error: [[140, 0.12, 'sawtooth', 0.08]],
  coin: [[988, 0.06, 'square', 0.06], [1319, 0.12, 'square', 0.06]],
  reveal: [[392, 0.08, 'triangle', 0.15], [523, 0.08, 'triangle', 0.15], [784, 0.2, 'triangle', 0.15]],
  jump: [[330, 0.06, 'triangle', 0.07], [495, 0.08, 'triangle', 0.06]],
  land: [[110, 0.06, 'triangle', 0.1]],
  pickup: [[784, 0.05, 'square', 0.06], [1175, 0.09, 'square', 0.06]],
  discover: [[523, 0.12, 'triangle', 0.12], [659, 0.12, 'triangle', 0.12], [784, 0.12, 'triangle', 0.12], [1047, 0.35, 'triangle', 0.12]],
  refuel: [[440, 0.08, 'sine', 0.1], [660, 0.08, 'sine', 0.1], [880, 0.16, 'sine', 0.1]],
  legendary: [[523, 0.1, 'square', 0.1], [659, 0.1, 'square', 0.1], [784, 0.1, 'square', 0.1], [1047, 0.3, 'square', 0.1]],
  // admin
  adminon: [[262, 0.07, 'sawtooth', 0.06], [392, 0.07, 'sawtooth', 0.06], [523, 0.07, 'sawtooth', 0.06], [784, 0.07, 'sawtooth', 0.06], [1047, 0.4, 'square', 0.08]],
  powerup: [[440, 0.05, 'square', 0.05], [660, 0.05, 'square', 0.05], [990, 0.09, 'square', 0.05]],
  powerdown: [[660, 0.05, 'square', 0.05], [440, 0.05, 'square', 0.05], [262, 0.12, 'square', 0.05]],
  fanfare: [[392, 0.12, 'square', 0.09], [392, 0.08, 'square', 0.09], [523, 0.12, 'square', 0.09], [659, 0.12, 'square', 0.09], [784, 0.22, 'square', 0.09], [659, 0.1, 'square', 0.09], [784, 0.5, 'square', 0.1]],
  evend: [[784, 0.12, 'triangle', 0.1], [659, 0.12, 'triangle', 0.1], [523, 0.12, 'triangle', 0.1], [392, 0.35, 'triangle', 0.1]],
  announce: [[880, 0.3, 'sine', 0.16], [698, 0.3, 'sine', 0.16], [784, 0.3, 'sine', 0.16], [523, 0.6, 'sine', 0.16]],
  register: [[1568, 0.05, 'square', 0.06], [2093, 0.06, 'square', 0.06], [2637, 0.3, 'triangle', 0.08]],
  gift: [[1047, 0.06, 'triangle', 0.1], [1319, 0.06, 'triangle', 0.1], [1568, 0.06, 'triangle', 0.1], [2093, 0.06, 'triangle', 0.1], [2637, 0.3, 'triangle', 0.1]],
  kick: [[220, 0.08, 'sawtooth', 0.1], [165, 0.1, 'sawtooth', 0.1], [110, 0.35, 'sawtooth', 0.1]],
  zap: [[1760, 0.04, 'square', 0.05], [880, 0.04, 'square', 0.05], [1760, 0.08, 'square', 0.05]],
};
// noise-based sounds: [filter, start Hz, end Hz, length s, volume]
const NOISE = {
  crash: ['lowpass', 900, 900, 0.35, 0.5],
  whoosh: ['bandpass', 400, 2600, 0.5, 0.45],
  boom: ['lowpass', 500, 60, 0.9, 0.9],
};
export function sfx(name) {
  if (!ctx || muted) return;
  if (NOISE[name]) {
    const [type, f0, f1, len, vol] = NOISE[name], t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer();
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    const lp = ctx.createBiquadFilter(); lp.type = type; lp.frequency.setValueAtTime(f0, t); lp.frequency.exponentialRampToValueAtTime(f1, t + len);
    n.connect(lp); lp.connect(g); g.connect(master); n.start(); n.stop(t + len + 0.05);
    if (name === 'boom') { const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.6); const og = ctx.createGain(); og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.7); o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.75); }
    return;
  }
  const seq = SFX[name];
  if (!seq) return;
  let t = ctx.currentTime;
  for (const [f, d, type, v] of seq) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.02);
    t += d * 0.8;
  }
}
