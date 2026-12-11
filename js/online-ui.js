// Online UI: settings & account, chat, the player list and race lobby.
import { state, commit, computeSpec } from './state.js';
import { net, signup, login, logout, setOffline, getAuth, getSettings } from './net.js';
import { modal, head, fmt, esc, toast, closeModal, modalOpen } from './ui.js';
import { sfx } from './audio.js';
import { validBuild } from './street.js';

const $ = (id) => document.getElementById(id);
let hooks = {};
const awarded = new Set();

const statusText = () => ({
  online: `Garage Row ${net.me ? '· ' + esc(net.me.name) : ''}`,
  connecting: 'Connecting…',
  down: 'Can’t reach the server · playing offline',
  offline: 'Offline mode',
  kicked: 'Playing on another device',
  off: 'Not connected',
})[net.status] || '';

// ---------------------------------------------------------------- settings & account
export function openSettings(tab) {
  const a = getAuth();
  const st = getSettings();
  let acct;
  if (a && a.token) {
    acct = `<div class="acct-card"><div class="acct-ico">👤</div><div><b>${esc(a.name)}</b><small id="cloud-line">${st.offline ? 'Offline: saving on this device until you go online' : 'Your progress saves to your account'}</small></div>
      <div class="grow"></div><button class="btn" id="st-logout">Log out</button></div>`;
  } else {
    const keepLine = `Keep this device’s progress (${fmt(state.bolts)} bolts, best ${fmt(state.best)} m)`;
    const mode = tab || (a ? 'login' : 'signup');
    acct = `${a ? `<p class="warn">You were signed out of <b>${esc(a.name)}</b>. Log in again to keep saving online.</p>` : '<p>Make an account to save your garage online and play on any device. Just a name and a password.</p>'}
      <div class="tabs"><button class="tab ${mode === 'signup' ? 'on' : ''}" data-mode="signup">Sign up</button><button class="tab ${mode === 'login' ? 'on' : ''}" data-mode="login">Log in</button></div>
      <form id="acct-form" class="acct-form" autocomplete="on" data-kind="${mode}">
        <input id="acct-name" name="username" autocomplete="username" maxlength="16" placeholder="Name (3–16 letters, numbers or _)" value="${a ? esc(a.name) : ''}" spellcheck="false" autocapitalize="off">
        <input id="acct-pw" name="password" type="password" maxlength="72" placeholder="Password (6+ characters)" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}">
        <label class="keep" ${mode === 'signup' && !a ? '' : 'hidden'}><input type="checkbox" id="acct-keep" checked> ${keepLine}</label>
        <button class="btn primary" type="submit" id="acct-go">${mode === 'signup' ? 'Create account' : 'Log in'}</button>
        <div class="code-msg bad" id="acct-msg"></div>
      </form>`;
  }
  modal(`${head('Settings')}<div class="settings">
    <h4>Account</h4>${acct}
    <h4>Online</h4>
    <button class="adm-tog ${st.offline ? 'on' : ''}" id="st-offline"><span class="sw"><i></i></span><span><b>Offline mode</b><small>Play without connecting. No street, chat or races; saves stay on this device.</small></span></button>
    <div class="net-line"><span class="dot ${net.status}"></span><span id="st-status">${statusText()}</span></div>
  </div>`, { cls: 'small settings-modal' });
  const bd = document.querySelector('#modal-root .backdrop');
  bd.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { sfx('click'); openSettings(b.dataset.mode); }));
  const form = $('acct-form');
  if (form) {
    setTimeout(() => ($('acct-name').value ? $('acct-pw') : $('acct-name')).focus(), 60);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('acct-name').value.trim(), pw = $('acct-pw').value;
      const msg = $('acct-msg'), go = $('acct-go');
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) { msg.textContent = 'Names are 3–16 letters, numbers or _'; return; }
      if (pw.length < 6) { msg.textContent = 'Passwords need at least 6 characters'; return; }
      go.disabled = true; msg.className = 'code-msg'; msg.textContent = form.dataset.kind === 'signup' ? 'Creating your account…' : 'Logging in…';
      try {
        if (form.dataset.kind === 'signup') await signup(name, pw, !!($('acct-keep') && $('acct-keep').checked && !getAuth()));
        else await login(name, pw);
        msg.className = 'code-msg good'; msg.textContent = 'Done! Loading your garage…';
        sfx('coin');
        setTimeout(() => location.reload(), 400);
      } catch (err) {
        go.disabled = false; msg.className = 'code-msg bad'; msg.textContent = err.message; sfx('erase');
      }
    });
  }
  const lo = $('st-logout');
  if (lo) lo.addEventListener('click', async () => {
    lo.disabled = true; lo.textContent = 'Saving…';
    await logout();
    location.reload();
  });
  $('st-offline').addEventListener('click', (e) => {
    const on = !getSettings().offline;
    e.currentTarget.classList.toggle('on', on);
    setOffline(on);
    hooks.onOffline && hooks.onOffline(on);
    sfx('click');
    const cl = $('cloud-line');
    if (cl) cl.textContent = on ? 'Offline: saving on this device until you go online' : 'Your progress saves to your account';
  });
}

// ---------------------------------------------------------------- players
export function openPlayers() {
  const list = [...net.players.values()].sort((x, y) => x.slot - y.slot);
  const me = net.me;
  modal(`${head('Garage Row')}<div class="players">
    ${me ? `<div class="prow me"><span class="pdot"></span><b>${esc(me.name)}</b><small>you</small><div class="grow"></div><button class="btn" data-visit="home">Go home</button></div>` : ''}
    ${list.map((p) => `<div class="prow"><span class="pdot"></span><b>${esc(p.name)}</b><small>${p.mode === 'drive' ? 'driving' : 'in the garage'}${p.account ? '' : ' · guest'}</small><div class="grow"></div><button class="btn" data-visit="${p.id}">Visit</button></div>`).join('') || '<p class="note">Nobody else is here right now. Invite a friend!</p>'}
  </div>`, { cls: 'small' });
  document.querySelectorAll('[data-visit]').forEach((b) => b.addEventListener('click', () => {
    closeModal(); sfx('click');
    hooks.visit && hooks.visit(b.dataset.visit === 'home' ? null : +b.dataset.visit);
  }));
}

export function inspectCar(p) {
  try {
    const s = computeSpec(validBuild(p.build));
    toast(`${p.name}'s car: ${s.parts.length} parts · ${Math.round(s.hp)} hp · ${fmt(s.mass)} kg${s.canDrive ? '' : ' · not road-ready'}`, true);
  } catch { toast(`${p.name}'s car`); }
}

// ---------------------------------------------------------------- races
const inRace = (r) => !!(r && net.me && r.racers.some((x) => x.id === net.me.id));
const isHost = (r) => !!(r && net.me && r.hostId === net.me.id && r.state === 'lobby');
const localTime = (serverMs) => serverMs - net.timeOffset;
const placeStr = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const fmtTime = (ms) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
export function resultsTable(r) {
  if (!r || !r.results) return '';
  return `<div class="rtable">${r.results.map((x) => `<div class="rrow ${net.me && x.id === net.me.id ? 'me' : ''}"><b>${placeStr(x.place)}</b><span>${esc(x.name)}</span><span>${x.dnf ? `${fmt(x.dist)} m` : fmtTime(x.time)}</span><span class="prize">${x.prize ? `<i class="bolt-ico"></i>${fmt(x.prize)}` : ''}</span></div>`).join('')}</div>`;
}
export function openRace() {
  const r = net.race;
  let body;
  if (!net.online) body = '<p>Races need a connection to Garage Row. Turn off Offline mode in Settings.</p>';
  else if (r && r.state === 'lobby') {
    const left = Math.max(0, Math.ceil((localTime(r.startAt) - Date.now()) / 1000));
    body = `<p>Race to <b>${fmt(r.length)} m</b> down the road. Starts in <b id="race-left">${left}</b> s.</p>
      <div class="rtable">${r.racers.map((x) => `<div class="rrow ${net.me && x.id === net.me.id ? 'me' : ''}"><b>🏁</b><span>${esc(x.name)}</span></div>`).join('')}</div>
      <div class="btns">${inRace(r) ? `<button class="btn" id="race-leave">Leave race</button>${isHost(r) ? '<button class="btn primary" id="race-go">Start now</button>' : ''}` : '<button class="btn primary" id="race-join">Join race</button>'}</div>
      ${isHost(r) ? '<p class="note">You opened this race: start it as soon as everyone’s in.</p>' : ''}`;
  } else if (r && r.state === 'run') body = `<p>A race is on with ${r.racers.length} racer${r.racers.length > 1 ? 's' : ''}. Wait for it to finish, then start the next one.</p>`;
  else body = `<p>Race other players to <b>800 m</b> down the road with your own car. First across the line wins the most bolts; if nobody makes it, the furthest wins.</p>
      ${r && r.state === 'done' ? `<h4>Last race</h4>${resultsTable(r)}` : ''}
      <div class="btns"><button class="btn primary" id="race-join">Start a race</button></div>`;
  modal(`${head('Races')}<div class="race-modal">${body}<p class="note">Admin cheats are switched off in races.</p></div>`, { cls: 'small' });
  const j = $('race-join'), l = $('race-leave');
  if (j) j.addEventListener('click', () => {
    const spec = computeSpec(state.build);
    if (!spec.canDrive) { toast(spec.warnings[0] || 'Your car can’t drive yet'); sfx('error'); return; }
    net.send({ t: 'rj' }); sfx('click');
  });
  if (l) l.addEventListener('click', () => { net.send({ t: 'rl' }); sfx('click'); });
  const g = $('race-go');
  if (g) g.addEventListener('click', () => { net.send({ t: 'rs' }); sfx('click'); });
}
function raceModalOpen() { return !!document.querySelector('.race-modal'); }

function renderBanner() {
  const el = $('race-banner');
  const r = net.race;
  const show = net.online && hooks.mode && hooks.mode() === 'garage' && r && r.state === 'lobby';
  el.hidden = !show;
  if (!show) return;
  if (!el.firstChild) { // built once; only the text changes, so the button stays clickable
    el.innerHTML = '🏁 <b class="rb-title"></b> <span class="rb-info"></span><button class="btn" data-race=""></button><button class="btn primary" data-go hidden>Start now</button>';
    el.querySelector('[data-go]').addEventListener('click', () => { net.send({ t: 'rs' }); sfx('click'); });
    el.querySelector('[data-race]').addEventListener('click', (e) => {
      if (e.currentTarget.dataset.race === 'join') {
        const spec = computeSpec(state.build);
        if (!spec.canDrive) { toast(spec.warnings[0] || 'Your car can’t drive yet'); sfx('error'); return; }
        net.send({ t: 'rj' });
      } else net.send({ t: 'rl' });
      sfx('click');
    });
  }
  const left = Math.max(0, Math.ceil((localTime(r.startAt) - Date.now()) / 1000));
  const mine = inRace(r);
  el.querySelector('.rb-title').textContent = mine ? 'You’re in the race!' : 'Race starting';
  el.querySelector('.rb-info').textContent = `${left}s · ${r.racers.length} racer${r.racers.length > 1 ? 's' : ''}`;
  const btn = el.querySelector('[data-race]');
  btn.dataset.race = mine ? 'leave' : 'join';
  btn.textContent = mine ? 'Leave' : 'Join';
  btn.classList.toggle('primary', !mine);
  el.querySelector('[data-go]').hidden = !isHost(r);
}

function onRace(r) {
  if (raceModalOpen()) openRace();
  renderBanner();
  // pay out once the results are in
  if (r && r.state === 'done' && r.results && net.me && !awarded.has(r.id)) {
    const mine = r.results.find((x) => x.id === net.me.id);
    if (mine) {
      awarded.add(r.id);
      if (mine.prize) { state.bolts += mine.prize; commit(); }
      toast(`Race over: you came ${placeStr(mine.place)}${mine.prize ? ` · +${fmt(mine.prize)} bolts` : ''}`, true);
      sfx(mine.place === 1 ? 'legendary' : 'coin');
    }
  }
  const rr = $('race-res');
  if (rr) hooks.renderRaceRes && hooks.renderRaceRes(rr);
  if (r && r.state === 'run' && inRace(r)) hooks.startRace && hooks.startRace(r);
}

// ---------------------------------------------------------------- chat
const chatLog = [];
function addLine(html, cls = '') {
  const log = $('chat-log');
  const d = document.createElement('div');
  d.className = 'cl ' + cls;
  d.innerHTML = html;
  log.appendChild(d);
  chatLog.push(d);
  while (chatLog.length > 60) chatLog.shift().remove();
  log.scrollTop = log.scrollHeight;
  const panel = $('online');
  panel.classList.add('fresh');
  clearTimeout(addLine.t);
  addLine.t = setTimeout(() => panel.classList.remove('fresh'), 8000);
}
export function focusChat() {
  if ($('online').hidden) return false;
  $('online').classList.remove('min');
  $('chat-input').focus();
  return true;
}

function renderPanel() {
  const panel = $('online');
  const s = net.status;
  panel.hidden = s === 'offline' || s === 'off';
  panel.dataset.status = s;
  $('op-status').innerHTML = statusText();
  $('op-n').textContent = net.online ? net.players.size + 1 : 0;
  $('chat-input').disabled = !net.online;
  $('chat-input').placeholder = net.online ? 'Press T to chat' : 'Chat is offline';
  $('op-race').hidden = $('op-players').hidden = !net.online;
  const nm = getAuth();
  $('acct-label').textContent = nm ? nm.name : 'Guest';
  renderBanner();
}

export function initOnlineUi(h) {
  hooks = h;
  $('btn-settings').addEventListener('click', () => { sfx('click'); openSettings(); });
  $('op-players').addEventListener('click', () => { sfx('click'); openPlayers(); });
  $('op-race').addEventListener('click', () => { sfx('click'); openRace(); });
  $('op-min').addEventListener('click', () => $('online').classList.toggle('min'));
  if (matchMedia('(pointer: coarse)').matches) $('online').classList.add('min'); // keep the touch buttons clear on phones
  const input = $('chat-input');
  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text && net.online) net.send({ t: 'chat', text });
    input.value = '';
    input.blur();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; input.blur(); } e.stopPropagation(); });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  input.addEventListener('focus', () => hooks.onChatFocus && hooks.onChatFocus());
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || modalOpen()) return;
    if (e.code === 'KeyT' || e.code === 'Slash') { if (focusChat()) e.preventDefault(); }
  });
  net.on('status', () => { renderPanel(); const s = $('st-status'); if (s) s.innerHTML = statusText(); });
  net.on('welcome', () => { renderPanel(); addLine(`Welcome to <b>Garage Row</b>, ${esc(net.me.name)}! Walk out of your gate to visit other garages.`, 'sys'); });
  net.on('join', renderPanel);
  net.on('leave', renderPanel);
  net.on('auth', renderPanel);
  net.on('chat', (m) => addLine(`<b>${esc(m.name)}</b> ${esc(m.text)}`, net.me && m.id === net.me.id ? 'mine' : ''));
  net.on('sys', (t) => { if (!$('online').hidden) addLine(esc(t), 'sys'); else toast(t); });
  net.on('race', onRace);
  setInterval(() => {
    renderBanner();
    const rl = $('race-left');
    if (rl && net.race && net.race.state === 'lobby') rl.textContent = Math.max(0, Math.ceil((localTime(net.race.startAt) - Date.now()) / 1000));
  }, 250);
  renderPanel();
}
export { inRace, placeStr, fmtTime };
