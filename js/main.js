import * as THREE from 'three';
import { ITEMS } from './data.js';
import { state, commit, computeSpec, checkRestock, offlineEarnings, save, isNewPlayer, onChange } from './state.js';
import { initTextures } from './models.js';
import { Garage } from './garage.js';
import { DriveMode } from './drive.js';
import { initAudio, setMuted, sfx } from './audio.js';
import * as ui from './ui.js';

const $ = (id) => document.getElementById(id);

function boot() {
  const canvas = $('c');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (e) {
    $('loading').querySelector('.sub').textContent = 'WebGL is not available in this browser.';
    return;
  }
  // render resolution: capped for high-density screens, then tuned live to hold the frame rate
  const maxPR = Math.min(window.devicePixelRatio || 1, 1.5);
  let pr = maxPR;
  renderer.setPixelRatio(pr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  initTextures();
  initAudio(state.muted);

  let mode = 'garage';
  let spec = computeSpec(state.build);
  let lastSpec = spec;
  let hotbarIds = [];

  const garage = new Garage(renderer, {
    onBuildChanged: refreshGarageUi,
    toast: (m) => ui.toast(m),
    openShop: (tab, sel) => ui.openShop(tab, sel),
    openMerge: () => ui.openMerge(),
    drive: () => startDrive(),
  });
  const drive = new DriveMode(renderer, {
    getDiscovered: () => state.discovered || (state.discovered = {}),
    onDiscover: (key, name) => { (state.discovered || (state.discovered = {}))[key] = name; save(); },
    onRunEnd: (r) => {
      const newBest = r.distance > state.best;
      state.bolts += r.earned;
      if (newBest) state.best = r.distance;
      state.totalRuns++;
      state.totalDist = (state.totalDist || 0) + r.distance;
      commit();
      setTimeout(() => ui.showResults(r, {
        newBest,
        onGarage: () => setMode('garage'),
        onAgain: () => startDrive(),
      }), 700);
    },
  });

  function refreshGarageUi() {
    spec = computeSpec(state.build);
    ui.renderTopbar(spec);
    ui.renderStats(spec);
    hotbarIds = ui.renderHotbar(garage.selected);
  }

  onChange(() => { if (mode === 'garage') refreshGarageUi(); });

  ui.initGarageUi({
    selectItem: (id) => {
      garage.select(id);
      ui.setToolUi('build');
      hotbarIds = ui.renderHotbar(id);
    },
    setTool: (t) => { garage.setTool(t); ui.setToolUi(t); },
    setPaint: (c) => { garage.paint = c; },
    rotate: () => garage.rotate(),
    clear: () => garage.clearAll(),
  });

  function startDrive() {
    spec = computeSpec(state.build);
    if (!spec.canDrive) {
      ui.toast(spec.warnings[0] || 'This car can’t drive yet');
      sfx('error');
      setMode('garage');
      return;
    }
    if (spec.loose) ui.toast(`${spec.loose} loose part${spec.loose > 1 ? 's' : ''} left in the garage`);
    lastSpec = spec;
    setMode('drive');
    drive.start(spec);
  }

  function setMode(m) {
    mode = m;
    ui.closeModal();
    $('garage-ui').hidden = m !== 'garage';
    $('drive-ui').hidden = m !== 'drive';
    if (m === 'garage') {
      drive.exit();
      garage.enter();
      refreshGarageUi();
    } else {
      garage.exit();
      $('prompt').hidden = true;
    }
  }

  $('btn-drive').addEventListener('click', () => { sfx('click'); startDrive(); });
  $('btn-return').addEventListener('click', () => drive.finish('Ended the run'));
  const muteBtn = $('btn-mute');
  muteBtn.classList.toggle('off', state.muted);
  muteBtn.addEventListener('click', () => {
    state.muted = !state.muted;
    setMuted(state.muted);
    muteBtn.classList.toggle('off', state.muted);
    commit();
  });

  window.addEventListener('keydown', (e) => {
    if (mode !== 'garage' || e.target.tagName === 'INPUT') return;
    if (e.code === 'Escape' && ui.modalOpen()) { ui.closeModal(); return; }
    if (ui.modalOpen()) return;
    if (e.code === 'KeyR') garage.rotate();
    else if (e.code === 'KeyE' || e.code === 'KeyF') garage.interact();
    else if (e.code === 'KeyX') { garage.setTool('erase'); ui.setToolUi('erase'); }
    else if (e.code === 'KeyP') { garage.setTool('paint'); ui.setToolUi('paint'); }
    else if (e.code === 'KeyB') { garage.setTool('build'); ui.setToolUi('build'); }
    else if (e.code === 'Enter') startDrive();
    else if (/^Digit[1-9]$/.test(e.code)) {
      const id = hotbarIds[+e.code.slice(5) - 1];
      if (id) { garage.select(id); ui.setToolUi('build'); hotbarIds = ui.renderHotbar(id); }
    }
  });

  // ---- proximity prompt (projected above the thing you can use)
  const promptEl = $('prompt'), promptTxt = $('prompt-txt'), useBtn = $('t-use');
  promptEl.addEventListener('click', () => garage.interact());
  useBtn.addEventListener('click', () => garage.interact());
  const pv = new THREE.Vector3();
  function updatePrompt() {
    const p = mode === 'garage' && !ui.modalOpen() ? garage.activePrompt : null;
    promptEl.hidden = !p; useBtn.hidden = !p;
    if (!p) return;
    pv.copy(p.pos); pv.y += 1.2; pv.project(garage.camera);
    if (pv.z > 1) { promptEl.hidden = true; return; }
    const x = (pv.x * 0.5 + 0.5) * window.innerWidth, y = (-pv.y * 0.5 + 0.5) * window.innerHeight;
    promptEl.style.left = `${THREE.MathUtils.clamp(x, 120, window.innerWidth - 120)}px`;
    promptEl.style.top = `${THREE.MathUtils.clamp(y, 120, window.innerHeight - 160)}px`;
    if (promptTxt.textContent !== p.text) { promptTxt.textContent = p.text; promptEl.classList.toggle('big', !!p.big); }
  }

  // ---- touch joystick
  const joy = $('joy'), knob = $('joy-knob');
  let joyId = null;
  const joyMove = (e) => {
    const r = joy.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
    garage.joy.x = dx; garage.joy.y = -dy;
    garage.joySprint = l > 0.92;
    knob.style.transform = `translate(${dx * 36}px, ${dy * 36}px)`;
  };
  joy.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); joyMove(e); e.stopPropagation(); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
  const joyEnd = (e) => { if (e.pointerId !== joyId) return; joyId = null; garage.joy.x = garage.joy.y = 0; garage.joySprint = false; knob.style.transform = ''; };
  joy.addEventListener('pointerup', joyEnd);
  joy.addEventListener('pointercancel', joyEnd);
  $('t-jump').addEventListener('pointerdown', (e) => { e.preventDefault(); garage.jumpQueued = true; });

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    garage.resize(w, h);
    drive.resize(w, h);
  }
  window.addEventListener('resize', resize);
  resize();

  // pick the first owned item so new players can place immediately
  const firstOwned = Object.keys(state.inventory).find((id) => ITEMS[id]);
  if (firstOwned) garage.select(firstOwned);

  setMode('garage');

  // offline earnings & restock
  const off = offlineEarnings();
  if (checkRestock()) commit();
  if (off > 0) {
    state.bolts += off;
    commit();
    ui.showOffline(off);
  } else if (isNewPlayer || !state.seenHelp) {
    state.seenHelp = true;
    save();
    ui.openHelp();
  }
  setInterval(save, 20000);
  window.addEventListener('beforeunload', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  // adaptive quality: lower the resolution when frames are slow, raise it again when there
  // is headroom; as a last resort turn shadows off
  let ema = 1 / 60, evalT = 0, holdUp = 0, slowAtMin = 0;
  const MIN_PR = 0.6;
  const fixedQuality = /[?&]q=fixed\b/.test(location.search);
  function govern(raw) {
    if (fixedQuality || raw > 0.25 || document.hidden) return; // loading hitches and tab switches
    ema += (raw - ema) * 0.06;
    evalT += raw; holdUp -= raw;
    if (evalT < 1) return;
    evalT = 0;
    if (ema > 1 / 42 && pr > MIN_PR) { pr = Math.max(MIN_PR, +(pr - 0.15).toFixed(2)); renderer.setPixelRatio(pr); holdUp = 6; }
    else if (ema < 1 / 56 && pr < maxPR && holdUp <= 0) { pr = Math.min(maxPR, +(pr + 0.1).toFixed(2)); renderer.setPixelRatio(pr); holdUp = 2; }
    if (ema > 1 / 28 && pr <= MIN_PR && renderer.shadowMap.enabled) {
      if (++slowAtMin >= 4) {
        renderer.shadowMap.enabled = false;
        for (const sc of [garage.scene, drive.scene]) sc.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
      }
    } else slowAtMin = 0;
  }
  const clock = new THREE.Clock();
  function frame() {
    const raw = clock.getDelta();
    govern(raw);
    const dt = Math.min(raw, 0.1);
    if (mode === 'garage') {
      garage.update(dt);
      renderer.render(garage.scene, garage.camera);
      updatePrompt();
    } else {
      drive.update(dt);
      renderer.render(drive.scene, drive.camera);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setTimeout(() => $('loading').classList.add('gone'), 150);
  void lastSpec;
  // debug / test hook
  window.__buildcar = { state, garage, drive, startDrive, setMode, computeSpec, quality: () => ({ pr, ema, shadows: renderer.shadowMap.enabled }) };
}

let booted = false;
const go = () => { if (!booted) { booted = true; boot(); } };
if (document.fonts && document.fonts.ready) document.fonts.ready.then(go, go);
setTimeout(go, 1500);
