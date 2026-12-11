import * as THREE from 'three';
import './perf.js';
import { ITEMS } from './data.js';
import { state, commit, computeSpec, checkRestock, offlineEarnings, save, isNewPlayer, onChange, gameSpeed, runtime } from './state.js';
import { initTextures } from './models.js';
import { Garage } from './garage.js';
import { DriveMode } from './drive.js';
import { initAudio, setMuted, sfx } from './audio.js';
import * as ui from './ui.js';
import { net, preSync, initNet } from './net.js';
import { Street } from './street.js';
import { initOnlineUi, openRace, inspectCar, resultsTable, inRace } from './online-ui.js';

const $ = (id) => document.getElementById(id);

function boot() {
  const canvas = $('c');
  let renderer;
  try {
    // Full resolution always. Multisampling only where pixels are big enough for jagged edges to
    // show: on high-density screens (phones, retina) the extra pixels already smooth the edges,
    // and multisampling on top of them roughly doubled the cost of every frame.
    const dpr = window.devicePixelRatio || 1;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 1.5, powerPreference: 'high-performance' });
  } catch (e) {
    $('loading').querySelector('.sub').textContent = 'WebGL is not available in this browser.';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
    online: () => net.online,
    openRace: () => openRace(),
    inspect: (p) => inspectCar(p),
  });
  const street = new Street(garage);
  const drive = new DriveMode(renderer, {
    getDiscovered: () => state.discovered || (state.discovered = {}),
    onDiscover: (key, name) => { (state.discovered || (state.discovered = {}))[key] = name; save(); },
    onRunEnd: (r) => {
      const race = r.race;
      runtime.racing = false;
      const newBest = r.distance > state.best;
      state.bolts += r.earned;
      if (newBest) state.best = r.distance;
      state.totalRuns++;
      state.totalDist = (state.totalDist || 0) + r.distance;
      commit();
      setTimeout(() => ui.showResults(r, {
        newBest,
        race,
        onShown: () => renderRaceRes(),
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
    driveAt: (z) => { startDrive(); if (mode === 'drive' && z > 0) drive.warpTo(z); },
    // admin: fix the car mid-drive
    fixCar: () => {
      if (mode !== 'drive' || drive.ended || !drive.vehicle || drive.race) return false; // not in races: keep them fair
      const v = drive.vehicle;
      v.health = drive.spec.health; v.fuel = drive.spec.fuelCap; v.boostLeft = drive.spec.boostImpulse; drive.flipsLeft = 3;
      document.getElementById('hud-flip').textContent = 'R flip (3)';
      return true;
    },
    // admin: start a road event now, starting a drive first if we're in the garage
    roadEvent: (k) => {
      if (mode === 'drive' && drive.race) { ui.toast('Road events are off during races'); return; }
      if (mode !== 'drive' || drive.ended) startDrive();
      if (mode === 'drive') drive.events.trigger(k);
    },
  });

  function renderRaceRes() {
    const el = $('race-res');
    if (!el) return;
    const r = net.race;
    if (r && r.state === 'done' && r.results) el.innerHTML = `<h4>Race results</h4>${resultsTable(r)}`;
    else if (r && r.state === 'run') {
      const waiting = r.racers.filter((x) => !x.done).length;
      el.innerHTML = `<h4>Race</h4><p class="note">Waiting for ${waiting} racer${waiting === 1 ? '' : 's'} to finish…</p>`;
    } else el.innerHTML = '';
  }

  // an online race just went live and I'm in it: off to the start line
  let raceStarted = '';
  function startRace(r) {
    if (raceStarted === r.id) return;
    raceStarted = r.id;
    const sp = computeSpec(state.build);
    if (!sp.canDrive) { ui.toast('Your car can’t drive, so you sat this race out'); net.send({ t: 'rl' }); return; }
    if (mode === 'drive' && drive.active && !drive.ended) drive.finish('Left for the race');
    runtime.racing = true;
    spec = sp; lastSpec = sp;
    setMode('drive');
    drive.start(sp, { race: r, meId: net.me && net.me.id });
  }

  function startDrive() {
    if (net.race && net.race.state === 'lobby' && inRace(net.race)) net.send({ t: 'rl' });
    runtime.racing = false;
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
    net.send({ t: 'mode', m });
    document.body.classList.toggle('driving', m === 'drive');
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
  $('btn-adm-drive').addEventListener('click', () => { sfx('click'); ui.openAdmin(); });
  const muteBtn = $('btn-mute');
  muteBtn.classList.toggle('off', state.muted);
  muteBtn.addEventListener('click', () => {
    state.muted = !state.muted;
    setMuted(state.muted);
    muteBtn.classList.toggle('off', state.muted);
    commit();
  });

  initOnlineUi({
    mode: () => mode,
    visit: (id) => street.visit(id),
    startRace,
    renderRaceRes,
    onOffline: (on) => street.setOnline(!on && net.online),
    onChatFocus: () => { garage.keys.clear(); drive.keys.clear(); },
  });
  net.on('status', (st) => street.setOnline(st === 'online'));
  net.on('race', () => renderRaceRes());
  net.on('welcome', () => { if (mode === 'drive') net.send({ t: 'mode', m: 'drive' }); });

  window.addEventListener('keydown', (e) => {
    if (mode !== 'garage' || e.target.tagName === 'INPUT') return;
    if (e.code === 'Escape' && ui.modalOpen()) { ui.closeModal(); return; }
    if (ui.modalOpen()) return;
    if (e.code === 'KeyR') garage.rotate();
    else if (e.code === 'KeyE') garage.interact();
    else if (e.code === 'KeyF' || e.code === 'KeyX') { garage.setTool('erase'); ui.setToolUi('erase'); }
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

  const clock = new THREE.Clock();
  function frame() {
    const dt = Math.min(clock.getDelta(), 0.1) * gameSpeed();
    if (mode === 'garage') {
      for (let t = dt; t > 1e-6; t -= 0.1) garage.update(Math.min(t, 0.1)); // admin speed-up stays stable
      street.update(dt);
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
  window.__buildcar = { state, garage, drive, startDrive, setMode, computeSpec, net, street };
  initNet();
}

let booted = false;
// first make sure this device has the newest copy of the account's save, then start
const synced = Promise.race([preSync(), new Promise((r) => setTimeout(r, 5000))]);
const go = () => synced.then(() => { if (!booted) { booted = true; boot(); } });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(go, go);
setTimeout(go, 1500);
