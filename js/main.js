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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  initTextures();
  initAudio(state.muted);

  let mode = 'garage';
  let spec = computeSpec(state.build);
  let lastSpec = spec;
  let hotbarIds = [];

  const garage = new Garage(renderer, {
    onBuildChanged: refreshGarageUi,
    toast: (m) => ui.toast(m),
  });
  const drive = new DriveMode(renderer, {
    onRunEnd: (r) => {
      const newBest = r.distance > state.best;
      state.bolts += r.earned;
      if (newBest) state.best = r.distance;
      state.totalRuns++;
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
    else if (e.code === 'KeyE') { garage.setTool('erase'); ui.setToolUi('erase'); }
    else if (e.code === 'KeyP') { garage.setTool('paint'); ui.setToolUi('paint'); }
    else if (e.code === 'KeyB') { garage.setTool('build'); ui.setToolUi('build'); }
    else if (e.code === 'Enter') startDrive();
    else if (/^Digit[1-9]$/.test(e.code)) {
      const id = hotbarIds[+e.code.slice(5) - 1];
      if (id) { garage.select(id); ui.setToolUi('build'); hotbarIds = ui.renderHotbar(id); }
    }
  });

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

  const clock = new THREE.Clock();
  function frame() {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (mode === 'garage') {
      garage.update(dt);
      renderer.render(garage.scene, garage.camera);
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
  window.__buildcar = { state, garage, drive, startDrive, setMode, computeSpec };
}

let booted = false;
const go = () => { if (!booted) { booted = true; boot(); } };
if (document.fonts && document.fonts.ready) document.fonts.ready.then(go, go);
setTimeout(go, 1500);
