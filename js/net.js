// Online play: accounts, cloud saves and the live connection to Garage Row.
// Everything here fails soft: if the server can't be reached the game just plays offline.
import { state, commitHooks, ADMIN_CODE } from './state.js';
import { getAuth, setAuth, getSettings, setSettings, keyFor, BASE_KEY } from './account.js';

const base = () => localStorage.getItem('buildcar.server') || '';
const wsBase = () => (base() || location.origin).replace(/^http/, 'ws') + '/ws';

const listeners = {};
export const net = {
  status: 'off', // off | connecting | online | offline | down | kicked
  me: null, // { id, slot, name, account }
  players: new Map(),
  race: null,
  timeOffset: 0,
  cloud: '', // '', 'saving', 'saved', 'error'
  on(t, f) { (listeners[t] || (listeners[t] = new Set())).add(f); return () => listeners[t].delete(f); },
  emit(t, d) { for (const f of listeners[t] || []) { try { f(d); } catch (e) { console.error(e); } } },
  send(m) { if (ws && ws.readyState === 1 && this.me) ws.send(JSON.stringify(m)); },
  serverNow() { return Date.now() + this.timeOffset; },
  get online() { return this.status === 'online'; },
};
const setStatus = (s) => { if (net.status !== s) { net.status = s; net.emit('status', s); } };

// ---------------------------------------------------------------- HTTP
export async function api(path, { method = 'GET', body, auth = false, keepalive = false, timeout = 12000 } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = 'Bearer ' + (getAuth()?.token || '');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  let r;
  try {
    r = await fetch(base() + path, { method, headers, body: body ? JSON.stringify(body) : undefined, keepalive, signal: ctl.signal });
  } catch {
    throw Object.assign(new Error('Can’t reach the server. Check your internet.'), { status: 0 });
  } finally { clearTimeout(t); }
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error(d.error || `Server error (${r.status})`), { status: r.status });
  return d;
}

// ---------------------------------------------------------------- accounts
function useCloudSave(name, save) {
  if (!save) return;
  // keep whichever copy is newer: progress made offline on this device still counts
  let local = null;
  try { local = JSON.parse(localStorage.getItem(keyFor(name))); } catch {}
  if (!local || (save.changedAt || 0) >= (local.changedAt || 0)) localStorage.setItem(keyFor(name), JSON.stringify(save));
}
export async function signup(name, password, keep) {
  let save = null;
  if (keep) save = getAuth() ? JSON.parse(localStorage.getItem(BASE_KEY) || 'null') : { ...state, changedAt: Date.now() };
  const d = await api('/api/signup', { method: 'POST', body: { name, password, save } });
  if (save) localStorage.setItem(keyFor(d.name), JSON.stringify(save));
  setAuth({ name: d.name, token: d.token });
  return d;
}
export async function login(name, password) {
  const d = await api('/api/login', { method: 'POST', body: { name, password } });
  useCloudSave(d.name, d.save);
  setAuth({ name: d.name, token: d.token });
  return d;
}
export async function logout() {
  await flushCloud();
  try { await api('/api/logout', { method: 'POST', auth: true, timeout: 4000 }); } catch {}
  setAuth(null);
}
function sessionExpired() {
  const a = getAuth();
  if (a && a.token) { setAuth({ name: a.name, token: null }); net.emit('auth'); net.emit('sys', 'You were signed out. Log in again in Settings to keep saving online.'); }
}

// ---------------------------------------------------------------- cloud save
let pushT = null, passive = false, lastBuild = '';
const canCloud = () => { const a = getAuth(); return !!(a && a.token) && !getSettings().offline && !passive; };
function schedulePush() {
  if (!canCloud()) return;
  net.cloud = 'saving';
  clearTimeout(pushT);
  pushT = setTimeout(() => push(), 2500);
}
async function push(keepalive = false) {
  clearTimeout(pushT); pushT = null;
  if (!canCloud()) return;
  try {
    await api('/api/save', { method: 'PUT', body: { save: state }, auth: true, keepalive });
    net.cloud = 'saved';
  } catch (e) {
    net.cloud = 'error';
    if (e.status === 401) sessionExpired();
    else if (!keepalive) pushT = setTimeout(() => push(), 20000);
  }
  net.emit('cloud', net.cloud);
}
export function flushCloud() { return pushT ? push() : Promise.resolve(); }
commitHooks.add(schedulePush);
commitHooks.add(() => { // share build changes with the street
  const b = JSON.stringify(state.build);
  if (b !== lastBuild) { lastBuild = b; clearTimeout(buildT); buildT = setTimeout(() => net.send({ t: 'build', build: state.build }), 600); }
});
let buildT = null;
addEventListener('pagehide', () => { if (pushT) push(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden && pushT) push(true); });

// Before the game boots: if the account's cloud save is newer than this device's copy, use it.
export async function preSync() {
  const a = getAuth();
  if (!a || !a.token || getSettings().offline) return;
  try {
    const d = await api('/api/save', { auth: true, timeout: 5000 });
    const cloud = d.save;
    if (cloud && (cloud.changedAt || 0) > (state.changedAt || 0)) {
      if (sessionStorage.getItem('buildcar.pulled') !== String(cloud.changedAt)) {
        sessionStorage.setItem('buildcar.pulled', String(cloud.changedAt));
        localStorage.setItem(keyFor(a.name), JSON.stringify(cloud));
        location.reload();
        return new Promise(() => {}); // wait for the reload
      }
    } else if ((state.changedAt || 0) > ((cloud && cloud.changedAt) || 0)) schedulePush();
    net.cloud = 'saved';
  } catch (e) {
    if (e.status === 401) sessionExpired();
  }
}

// ---------------------------------------------------------------- live connection
// ?room=N in the page address joins that street (handy for a private session with friends)
const roomParam = Math.floor(+new URLSearchParams(location.search).get('room'));
let ws = null, retry = 0, retryT = null, wanted = false, room = roomParam >= 1 && roomParam <= 99 ? roomParam : 1;
export function connect() {
  wanted = true;
  if (getSettings().offline) { setStatus('offline'); return; }
  if (ws || retryT || passive) return;
  setStatus('connecting');
  const q = new URLSearchParams({ room: 'hub-' + room });
  const tok = getAuth()?.token;
  if (tok) q.set('token', tok);
  let sock;
  try { sock = new WebSocket(`${wsBase()}?${q}`); } catch { scheduleRetry(); return; }
  ws = sock;
  sock.onopen = () => { sock.send(JSON.stringify({ t: 'hello', build: state.build })); };
  sock.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    ws = null;
    const had = !!net.me;
    net.me = null; net.players.clear(); net.race = null;
    net.emit('reset');
    if (had && e.code !== 4001) net.emit('sys', 'Lost the connection to Garage Row. Reconnecting…');
    if (e.code === 4000 && room < 99) { room++; connect(); return; } // that street is full: try the next
    if (e.code === 4001) { passive = true; wanted = false; setStatus('kicked'); return; }
    if (wanted) scheduleRetry(); else setStatus(getSettings().offline ? 'offline' : 'off');
  };
}
function scheduleRetry() {
  setStatus(retry >= 2 ? 'down' : 'connecting');
  const d = Math.min(30000, 1500 * 2 ** retry++);
  retryT = setTimeout(() => { retryT = null; connect(); }, d);
}
export function disconnect() {
  wanted = false;
  clearTimeout(retryT); retryT = null;
  if (ws) { const s = ws; ws = null; try { s.close(); } catch {} }
  net.me = null; net.players.clear(); net.race = null;
  net.emit('reset');
  setStatus(getSettings().offline ? 'offline' : 'off');
}
export function setOffline(on) {
  setSettings({ ...getSettings(), offline: on });
  if (on) { clearTimeout(pushT); pushT = null; disconnect(); }
  else { retry = 0; connect(); schedulePush(); }
}

function handle(m) {
  switch (m.t) {
    case 'welcome':
      retry = 0;
      net.me = { id: m.id, slot: m.slot, name: m.name, account: m.account };
      net.timeOffset = m.now - Date.now();
      net.players.clear();
      for (const p of m.players) net.players.set(p.id, { ...p, sAt: performance.now() });
      net.race = m.race;
      net.aev = m.aev || null;
      lastBuild = JSON.stringify(state.build);
      setStatus('online');
      net.admin = false; net.master = false;
      if (state.admin) net.send({ t: 'admin', code: state.adminCode || ADMIN_CODE });
      net.emit('welcome', net.me);
      net.emit('race', net.race);
      break;
    case 'join':
      net.players.set(m.p.id, { ...m.p, sAt: performance.now() });
      net.emit('join', m.p);
      net.emit('sys', `${m.p.name} joined Garage Row`);
      break;
    case 'leave': {
      const p = net.players.get(m.id);
      net.players.delete(m.id);
      net.emit('leave', m.id);
      if (p) net.emit('sys', `${p.name} left`);
      break;
    }
    case 's': { const p = net.players.get(m.id); if (p) { p.s = m.d; p.sAt = performance.now(); net.emit('s', p); } break; }
    case 'mode': { const p = net.players.get(m.id); if (p) { p.mode = m.m; net.emit('mode', p); } break; }
    case 'build': { const p = net.players.get(m.id); if (p) { p.build = m.build; net.emit('build', p); } break; }
    case 'chat': net.emit('chat', m); break;
    case 'sys': net.emit('sys', m.text); break;
    case 'race': net.race = m.race; net.emit('race', m.race); break;
    case 'rp': net.emit('rp', m); break;
    case 'adminok': net.admin = true; net.master = m.level === 'master'; if (net.master) net.adminCode = m.code; net.emit('adminok', m); break;
    case 'adminno': net.admin = false; net.master = false; net.emit('adminno', m); break;
    case 'setcodeok': net.adminCode = m.code; net.emit('setcodeok', m); break;
    case 'kickok': net.emit('kickok', m); break;
    case 'gift': net.emit('gift', m); break;
    case 'giftok': net.emit('giftok', m); break;
    case 'aev': net.emit('aev', m.ev); break;
    case 'ann': net.emit('ann', m); break;
    case 'rst': net.emit('rst', m); break;
    case 'rstok': net.emit('rstok', m); break;
    case 'kicked': if (m.kick) net.emit('kicked', m.reason); else net.emit('sys', m.reason + '. This tab stopped saving online.'); passive = true; break;
  }
}

export function initNet() {
  if (getSettings().offline) { setStatus('offline'); return; }
  connect();
}
export { getAuth, getSettings };
