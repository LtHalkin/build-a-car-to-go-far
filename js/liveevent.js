// Admin events: an admin starts one from the panel and it runs for everyone on their
// street for a few minutes (or just for them when they're offline). Each event changes
// solo drives; races are left alone so they stay fair. Also: admin announcements.
import { net } from './net.js';
import { runtime, adminOn } from './state.js';
import { sfx } from './audio.js';

export const LIVE = {
  double: { icon: '💰', name: 'Double Bolts', note: 'Every drive pays double' },
  rain: { icon: '🌧️', name: 'Bolt Rain', note: 'Bolt rushes and supply drops, nonstop' },
  crates: { icon: '📦', name: 'Crate Storm', note: 'Crates with free parts, one after another' },
  chaos: { icon: '🌪️', name: 'Chaos Road', note: 'A road event every few seconds' },
  moon: { icon: '🌙', name: 'Moon Night', note: 'Moon gravity on every drive' },
  turbo: { icon: '🔥', name: 'Turbo Party', note: 'Every engine makes double power' },
  triple: { icon: '💎', name: 'Triple Bolts', note: 'Every drive pays triple' },
  night: { icon: '🌌', name: 'Night Drive', note: 'Drive under the stars with headlights' },
  rushhour: { icon: '🚗', name: 'Rush Hour', note: 'Packed roads, near misses pay ×3' },
  iron: { icon: '🛡️', name: 'Iron Cars', note: 'No car takes damage' },
  fuel: { icon: '⛽', name: 'Free Fuel', note: 'Tanks and boost never run dry' },
  magnet: { icon: '🧲', name: 'Magnet Day', note: 'Everyone grabs bolts from 10 m away' },
};
// bolt magnet: the admin cheat or Magnet Day
export const magnetOn = () => adminOn('magnet') || liveEvent() === 'magnet';

const $ = (id) => document.getElementById(id);
let cur = null; // { kind, end, by } with `end` in this computer's Date.now() time
const listeners = new Set();
export const onLive = (fn) => listeners.add(fn);

// the event running right now, or null; races never see one
export function liveEvent() {
  if (!cur || Date.now() >= cur.end) return null;
  return runtime.racing ? null : cur.kind;
}
export const liveInfo = () => (cur && Date.now() < cur.end ? cur : null);

function set(ev, announce) {
  const was = liveInfo();
  cur = ev && LIVE[ev.kind] ? { kind: ev.kind, end: Date.now() + Math.max(0, +ev.left || 0), by: String(ev.by || '') } : null;
  render();
  if (announce && cur) { showAnnounce(`${LIVE[cur.kind].icon} ${LIVE[cur.kind].name.toUpperCase()}!`, `${LIVE[cur.kind].note} · started by ${cur.by}`); sfx('fanfare'); }
  else if (announce && was && !cur) { showAnnounce('Event over', `${LIVE[was.kind].name} has ended`); sfx('evend'); }
  for (const fn of listeners) fn(liveInfo());
}

// start (or stop, with kind null) an event: for the whole street when online
export function startLive(kind, secs) {
  if (net.online) { net.send({ t: 'aev', kind, secs }); return 'street'; }
  set(kind ? { kind, left: secs * 1000, by: 'you' } : null, true);
  return 'you';
}

net.on('aev', (ev) => set(ev, true));
net.on('welcome', () => set(net.aev || null, !!net.aev));
net.on('ann', (m) => { showAnnounce(m.text, `📢 ${m.from}`); sfx('announce'); });

// ---- the banner at the top of the screen with a countdown
function render() {
  const el = $('live-ev');
  if (!el) return;
  const c = liveInfo();
  if (!c) { el.className = 'live-ev'; return; }
  const L = LIVE[c.kind];
  const s = Math.ceil((c.end - Date.now()) / 1000);
  const t = s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  el.textContent = `${L.icon} ${L.name.toUpperCase()} · ${t}${runtime.racing ? ' · paused in races' : ''}`;
  el.className = 'live-ev show';
}
setInterval(() => {
  const was = cur;
  render();
  if (was && Date.now() >= was.end) { cur = null; render(); showAnnounce('Event over', `${LIVE[was.kind].name} has ended`); sfx('evend'); for (const fn of listeners) fn(null); }
}, 1000);

// ---- a big message across the screen for a few seconds
let annT = 0;
export function showAnnounce(title, sub = '') {
  const el = $('announce');
  if (!el) return;
  el.replaceChildren();
  const b = document.createElement('b'); b.textContent = title;
  el.append(b);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; el.append(s); }
  el.className = 'announce show';
  clearTimeout(annT);
  annT = setTimeout(() => (el.className = 'announce'), 6000);
}
