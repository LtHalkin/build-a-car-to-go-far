// Buildcar online server: accounts + cloud saves (Accounts) and the shared Garage Row (Room).
// Deployed as its own Worker; the Pages site forwards /api/* and /ws to it through a service binding.
import { DurableObject } from 'cloudflare:workers';

const MAX_SAVE = 400_000; // bytes of JSON
const ROOM_MAX = 16;
const RACE_LEN = 800; // metres
const LOBBY_MS = 20_000;
const GO_DELAY = 8_000; // time for everyone to load the road before the lights go green
const RACE_MAX_MS = 240_000;
const ADMIN_CODE = 'alan'; // the default; the master can change it (stored in Accounts)
const MASTER_CODE = 'alan1'; // only ever checked here on the server
const KICK_MS = 10 * 60_000;
// Bump when the room code changes: a room with people in it keeps running the old code until it
// empties, so new connections go to fresh rooms that run the new code.
const ROOM_VERSION = 5;
const LIVE_KINDS = new Set(['double', 'rain', 'crates', 'chaos', 'moon', 'turbo', 'triple', 'night', 'rushhour', 'iron', 'fuel', 'magnet']);
const PBKDF2_ITER = 100_000;
const SESSION_DAYS = 120;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function pbkdf2(pw, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: PBKDF2_ITER }, key, 256));
}
function sameHex(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// --- a light word filter for names and chat
const BAD = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'cock', 'whore', 'slut', 'bastard', 'nigger', 'nigga', 'faggot', 'fag', 'retard', 'rape', 'nazi', 'porn', 'penis', 'vagina', 'asshole', 'wank', 'twat', 'kys'];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const squash = (s) => s.toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c]).replace(/[^a-z]/g, '');
const hasBad = (s) => { const q = squash(s); return BAD.some((w) => q.includes(w)); };
function cleanChat(s) {
  return s.replace(/[A-Za-z0-9@$!]+/g, (w) => (hasBad(w) ? '*'.repeat(w.length) : w));
}
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;

// ---------------------------------------------------------------- Worker entry
// The game itself calls through its own site (same origin). Local test copies on localhost may call directly.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const r = await handle(req, env);
    if (!LOCAL.test(origin) || r.status === 101) return r;
    const h = new Headers(r.headers);
    h.set('Access-Control-Allow-Origin', origin);
    h.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    h.set('Vary', 'Origin');
    return new Response(r.body, { status: r.status, headers: h });
  },
};
async function handle(req, env) {
  {
    const url = new URL(req.url);
    const path = url.pathname;
    const ip = req.headers.get('CF-Connecting-IP') || req.headers.get('X-Real-IP') || 'local';
    const acc = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));
    const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const body = async () => {
      const t = await req.text();
      if (t.length > MAX_SAVE + 2000) throw Object.assign(new Error('too big'), { status: 413 });
      try { return JSON.parse(t || '{}'); } catch { throw Object.assign(new Error('bad json'), { status: 400 }); }
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
    try {
      if (path === '/api/health') return json({ ok: true, now: Date.now() });
      if (path === '/api/signup' && req.method === 'POST') { const b = await body(); return res(await acc.signup(String(b.name || ''), String(b.password || ''), b.save ?? null, ip)); }
      if (path === '/api/login' && req.method === 'POST') { const b = await body(); return res(await acc.login(String(b.name || ''), String(b.password || ''), ip)); }
      if (path === '/api/logout' && req.method === 'POST') return res(await acc.logout(bearer));
      if (path === '/api/save' && req.method === 'GET') return res(await acc.getSave(bearer));
      if (path === '/api/save' && (req.method === 'PUT' || req.method === 'POST')) { const b = await body(); return res(await acc.putSave(bearer, b.save)); }
      if (path === '/ws') {
        if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'Expected a WebSocket' }, 426);
        const token = url.searchParams.get('token') || '';
        const who = token ? await acc.verify(token) : null;
        const room = /^hub-\d{1,2}$/.test(url.searchParams.get('room') || '') ? url.searchParams.get('room') : 'hub-1';
        const h = new Headers(req.headers);
        h.set('X-Buildcar-User', who ? who.name : '');
        h.set('X-Buildcar-IP', ip);
        return env.ROOM.get(env.ROOM.idFromName(`${room}@${ROOM_VERSION}`)).fetch(new Request(req.url, { headers: h }));
      }
    } catch (e) {
      return json({ error: e.status ? e.message : 'Server error' }, e.status || 500);
    }
    return json({ error: 'Not found' }, 404);
  }
}
const res = (r) => json(r, r.status || 200);

// ---------------------------------------------------------------- Accounts
export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users (key TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, save TEXT, saved_at INTEGER, created INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (th TEXT PRIMARY KEY, key TEXT NOT NULL, expires INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    this.fails = new Map(); // name or ip -> [timestamps]
    this.signups = new Map(); // ip -> [timestamps]
  }
  recent(map, k, windowMs) {
    const now = Date.now();
    const list = (map.get(k) || []).filter((t) => now - t < windowMs);
    map.set(k, list);
    return list;
  }
  // the code that unlocks admin; the master code can change it
  adminCode() { const r = this.sql.exec("SELECT v FROM kv WHERE k = 'admin_code'").toArray()[0]; return r ? r.v : ADMIN_CODE; }
  setAdminCode(code) { this.sql.exec("INSERT INTO kv (k, v) VALUES ('admin_code', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", code); return code; }
  user(name) { return this.sql.exec('SELECT * FROM users WHERE key = ?', name.toLowerCase()).toArray()[0] || null; }
  async session(key) {
    const token = rand(32);
    this.sql.exec('INSERT INTO sessions (th, key, expires) VALUES (?, ?, ?)', await sha(token), key, Date.now() + SESSION_DAYS * 864e5);
    if (Math.random() < 0.05) this.sql.exec('DELETE FROM sessions WHERE expires < ?', Date.now());
    return token;
  }
  async who(token) {
    if (!token || token.length !== 64) return null;
    const s = this.sql.exec('SELECT key, expires FROM sessions WHERE th = ?', await sha(token)).toArray()[0];
    if (!s || s.expires < Date.now()) return null;
    return this.sql.exec('SELECT key, name, saved_at FROM users WHERE key = ?', s.key).toArray()[0] || null;
  }
  parseSave(save) {
    if (save == null) return { ok: true, text: null };
    const text = JSON.stringify(save);
    if (text.length > MAX_SAVE) return { ok: false };
    if (typeof save !== 'object' || Array.isArray(save)) return { ok: false };
    return { ok: true, text };
  }

  async signup(name, password, save, ip) {
    if (!NAME_RE.test(name)) return { status: 400, error: 'Names are 3–16 letters, numbers or _' };
    if (hasBad(name)) return { status: 400, error: 'Pick a different name' };
    if (password.length < 6 || password.length > 72) return { status: 400, error: 'Passwords need 6–72 characters' };
    if (this.recent(this.signups, ip, 3600e3).length >= 8) return { status: 429, error: 'Too many new accounts from here. Try later.' };
    if (this.user(name)) return { status: 409, error: 'That name is taken' };
    const sv = this.parseSave(save);
    if (!sv.ok) return { status: 413, error: 'Save is too big' };
    const salt = rand(16);
    const hash = await pbkdf2(password, salt);
    if (this.user(name)) return { status: 409, error: 'That name is taken' };
    this.sql.exec('INSERT INTO users (key, name, salt, hash, save, saved_at, created) VALUES (?, ?, ?, ?, ?, ?, ?)', name.toLowerCase(), name, salt, hash, sv.text, sv.text ? Date.now() : 0, Date.now());
    this.signups.get(ip).push(Date.now());
    return { ok: true, name, token: await this.session(name.toLowerCase()), save: save ?? null };
  }

  async login(name, password, ip) {
    const k = 'n:' + name.toLowerCase(), ki = 'i:' + ip;
    if (this.recent(this.fails, k, 600e3).length >= 6 || this.recent(this.fails, ki, 600e3).length >= 25) return { status: 429, error: 'Too many wrong tries. Wait a few minutes.' };
    const u = NAME_RE.test(name) ? this.user(name) : null;
    // hash even when the user is missing, so timing doesn't reveal which names exist
    const hash = await pbkdf2(password.slice(0, 72), u ? u.salt : '00'.repeat(16));
    if (!u || !sameHex(hash, u.hash)) {
      this.fails.get(k).push(Date.now());
      this.fails.get(ki).push(Date.now());
      return { status: 401, error: 'Wrong name or password' };
    }
    this.fails.delete(k);
    return { ok: true, name: u.name, token: await this.session(u.key), save: u.save ? JSON.parse(u.save) : null, savedAt: u.saved_at || 0 };
  }

  async logout(token) {
    if (token) this.sql.exec('DELETE FROM sessions WHERE th = ?', await sha(token));
    return { ok: true };
  }
  async verify(token) {
    const u = await this.who(token);
    return u ? { name: u.name } : null;
  }
  async getSave(token) {
    const u = await this.who(token);
    if (!u) return { status: 401, error: 'Signed out' };
    const row = this.sql.exec('SELECT save, saved_at FROM users WHERE key = ?', u.key).toArray()[0];
    return { ok: true, name: u.name, save: row.save ? JSON.parse(row.save) : null, savedAt: row.saved_at || 0 };
  }
  async putSave(token, save) {
    const u = await this.who(token);
    if (!u) return { status: 401, error: 'Signed out' };
    const sv = this.parseSave(save);
    if (!sv.ok || !sv.text) return { status: 400, error: 'Bad save' };
    const at = Date.now();
    this.sql.exec('UPDATE users SET save = ?, saved_at = ? WHERE key = ?', sv.text, at, u.key);
    return { ok: true, savedAt: at };
  }
}

// ---------------------------------------------------------------- Room (Garage Row)
const num = (v, lim = 1e5) => (Number.isFinite(v) ? Math.max(-lim, Math.min(lim, Math.round(v * 100) / 100)) : 0);
function cleanBuild(b) {
  if (!Array.isArray(b)) return [];
  const out = [];
  for (const p of b.slice(0, 900)) {
    if (!p || typeof p.id !== 'string' || p.id.length > 40) continue;
    const q = { x: num(p.x, 40) | 0, y: num(p.y, 40) | 0, z: num(p.z, 40) | 0, id: p.id, rot: num(p.rot, 3) | 0 };
    if (Number.isFinite(p.color)) q.color = p.color | 0;
    out.push(q);
  }
  return out;
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.players = new Map(); // id -> player
    this.nextId = 1;
    this.race = null;
    this.lastRace = null;
    this.bans = new Map(); // ip -> until (kicked players stay off this street for a while)
    this.code = null; this.codeAt = 0; // cached admin code
  }
  async adminCode(fresh) {
    if (fresh || !this.code || Date.now() - this.codeAt > 30_000) {
      this.code = await this.env.ACCOUNTS.get(this.env.ACCOUNTS.idFromName('accounts')).adminCode();
      this.codeAt = Date.now();
    }
    return this.code;
  }
  async checkAdmin(p, raw) {
    const code = String(raw || '').trim().toLowerCase().slice(0, 40);
    if (code === MASTER_CODE) { p.admin = p.master = true; this.send(p, { t: 'adminok', level: 'master', code: await this.adminCode(true) }); return; }
    p.master = false;
    if (code && code === (await this.adminCode())) { p.admin = true; this.send(p, { t: 'adminok', level: 'admin' }); return; }
    p.admin = false;
    this.send(p, { t: 'adminno' });
  }

  async fetch(req) {
    const pair = new WebSocketPair();
    const [client, ws] = Object.values(pair);
    ws.accept();
    const user = req.headers.get('X-Buildcar-User') || '';
    const ip = req.headers.get('X-Buildcar-IP') || '';
    const ban = ip && this.bans.get(ip);
    if (ban && ban > Date.now()) {
      ws.send(JSON.stringify({ t: 'kicked', kick: true, reason: `You were kicked from this street. Try again in ${Math.ceil((ban - Date.now()) / 60_000)} min, or pick another street` }));
      ws.close(4001, 'kicked');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (this.players.size >= ROOM_MAX) {
      ws.send(JSON.stringify({ t: 'full' }));
      ws.close(4000, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const p = { id: this.nextId++, ws, ip, name: user, account: !!user, slot: -1, build: [], s: null, mode: 'garage', ready: false, chat: [], msgs: [] };
    ws.addEventListener('message', (e) => { try { this.onMessage(p, e.data); } catch {} });
    const bye = () => this.drop(p);
    ws.addEventListener('close', bye);
    ws.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: client });
  }

  send(p, m) { try { p.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch {} }
  all(m, except) {
    const s = JSON.stringify(m);
    for (const q of this.players.values()) if (q !== except && q.ready) this.send(q, s);
  }
  pub(p) { return { id: p.id, name: p.name, slot: p.slot, build: p.build, s: p.s, mode: p.mode, account: p.account }; }
  // the admin event running on this street, if any
  aevView() {
    const e = this.aev, now = Date.now();
    if (!e || e.until <= now) return null;
    return { kind: e.kind, left: e.until - now, by: e.by };
  }
  raceView() {
    const r = this.race || this.lastRace;
    if (!r) return null;
    return { id: r.id, state: r.state, startAt: r.startAt, goAt: r.goAt || 0, length: r.length, host: r.host, hostId: r.hostId,
      racers: [...r.racers.values()].map((x) => ({ id: x.id, name: x.name, build: x.build, done: x.done, time: x.time, dist: x.dist, dnf: x.dnf })),
      results: r.results || null };
  }

  onMessage(p, raw) {
    if (typeof raw !== 'string' || raw.length > 80_000) return;
    // flood guard: at most 40 messages a second per player
    const now = Date.now();
    p.msgs = p.msgs.filter((t) => now - t < 1000);
    if (p.msgs.length > 40) return;
    p.msgs.push(now);
    const m = JSON.parse(raw);
    if (!p.ready) {
      if (m.t !== 'hello') return;
      if (p.account) { // one connection per account: the newest wins
        for (const q of this.players.values()) if (q.account && q.name.toLowerCase() === p.name.toLowerCase()) { this.send(q, { t: 'kicked', reason: 'You signed in somewhere else' }); this.drop(q); try { q.ws.close(4001, 'replaced'); } catch {} }
      } else {
        const taken = new Set([...this.players.values()].map((q) => q.name.toLowerCase()));
        do p.name = 'Guest' + String(1000 + Math.floor(Math.random() * 9000)); while (taken.has(p.name.toLowerCase()));
      }
      const used = new Set([...this.players.values()].map((q) => q.slot));
      p.slot = 0; while (used.has(p.slot)) p.slot++;
      p.build = cleanBuild(m.build);
      p.ready = true;
      this.players.set(p.id, p);
      this.send(p, { t: 'welcome', id: p.id, slot: p.slot, name: p.name, account: p.account, now: Date.now(), players: [...this.players.values()].filter((q) => q !== p).map((q) => this.pub(q)), race: this.raceView(), aev: this.aevView() });
      this.all({ t: 'join', p: this.pub(p) }, p);
      return;
    }
    switch (m.t) {
      case 's': // avatar state in the sender's own garage frame
        if (!Array.isArray(m.d)) return;
        p.s = m.d.slice(0, 8).map((v) => num(+v, 5000));
        this.all({ t: 's', id: p.id, d: p.s }, p);
        break;
      case 'mode':
        p.mode = m.m === 'drive' ? 'drive' : 'garage';
        this.all({ t: 'mode', id: p.id, m: p.mode }, p);
        break;
      case 'build':
        p.build = cleanBuild(m.build);
        this.all({ t: 'build', id: p.id, build: p.build }, p);
        break;
      case 'chat': {
        let text = String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!text) return;
        p.chat = p.chat.filter((t) => now - t < 8000);
        if (p.chat.length >= 4) { this.send(p, { t: 'sys', text: 'Slow down a bit before chatting again.' }); return; }
        p.chat.push(now);
        text = cleanChat(text);
        this.all({ t: 'chat', id: p.id, name: p.name, text, at: now });
        break;
      }
      case 'admin': // the code that unlocks the admin panel (or the master code)
        p.tries = (p.tries || []).filter((t) => now - t < 60_000);
        if (p.tries.length >= 8) { this.send(p, { t: 'adminno', slow: true }); return; }
        p.tries.push(now);
        this.checkAdmin(p, m.code).catch(() => this.send(p, { t: 'sys', text: 'Couldn’t check that code right now.' }));
        break;
      case 'setcode': { // master: change the admin code for everyone
        if (!p.master) { this.send(p, { t: 'sys', text: 'Only the master code can change the admin code.' }); return; }
        const code = String(m.code || '').trim().toLowerCase();
        if (!/^[a-z0-9]{3,20}$/.test(code) || code === MASTER_CODE) { this.send(p, { t: 'sys', text: 'Admin codes are 3-20 letters or numbers.' }); return; }
        this.env.ACCOUNTS.get(this.env.ACCOUNTS.idFromName('accounts')).setAdminCode(code).then(() => {
          this.code = code; this.codeAt = Date.now();
          // admins on this street with the old code lose admin straight away (other streets on their next check)
          for (const q of this.players.values()) if (q.admin && !q.master) { q.admin = false; this.send(q, { t: 'adminno', changed: true }); }
          this.send(p, { t: 'setcodeok', code });
        }).catch(() => this.send(p, { t: 'sys', text: 'Couldn’t save the new code. Try again.' }));
        break;
      }
      case 'kick': { // master: remove a player from the street for 10 minutes
        if (!p.master) { this.send(p, { t: 'sys', text: 'Only the master code can kick players.' }); return; }
        const q = this.players.get(+m.to);
        if (!q || q === p) return;
        if (q.master) { this.send(p, { t: 'sys', text: 'You can’t kick another master.' }); return; }
        if (q.ip) this.bans.set(q.ip, now + KICK_MS);
        this.send(q, { t: 'kicked', kick: true, reason: `You were kicked from this street by ${p.name}` });
        this.drop(q);
        try { q.ws.close(4001, 'kicked'); } catch {}
        this.all({ t: 'sys', text: `${q.name} was kicked by ${p.name}.` });
        this.send(p, { t: 'kickok', name: q.name });
        break;
      }
      case 'unadmin': { // master: take admin away from someone
        if (!p.master) return;
        const q = this.players.get(+m.to);
        if (!q || q.master || !q.admin) { this.send(p, { t: 'sys', text: 'That player isn’t an admin.' }); return; }
        q.admin = false;
        this.send(q, { t: 'adminno', removed: true, by: p.name });
        this.send(p, { t: 'sys', text: `${q.name} is no longer an admin.` });
        break;
      }
      case 'gift': { // admins hand out bolts and parts to one player or everyone
        if (!p.admin) { this.send(p, { t: 'sys', text: 'Only admins can send gifts.' }); return; }
        p.gifts = (p.gifts || []).filter((t) => now - t < 10_000);
        if (p.gifts.length >= 20) { this.send(p, { t: 'sys', text: 'Too many gifts at once: wait a few seconds.' }); return; }
        p.gifts.push(now);
        const bolts = Math.max(0, Math.min(1e12, Math.floor(+m.bolts || 0)));
        const item = typeof m.item === 'string' && /^[a-z0-9_]{1,40}$/.test(m.item) ? m.item : null;
        const n = item ? Math.max(1, Math.min(1000, Math.floor(+m.n || 1))) : 0;
        if (!bolts && !item) return;
        const targets = m.to === 'all' ? [...this.players.values()].filter((q) => q !== p) : [this.players.get(+m.to)].filter(Boolean);
        if (!targets.length) { this.send(p, { t: 'sys', text: 'Nobody to send that to.' }); return; }
        for (const q of targets) this.send(q, { t: 'gift', from: p.name, bolts, item, n });
        this.send(p, { t: 'giftok', count: targets.length, to: m.to === 'all' ? 'everyone' : targets[0].name, bolts, item, n });
        break;
      }
      case 'aev': { // admins start (or stop) an event for everyone on the street
        if (!p.admin) { this.send(p, { t: 'sys', text: 'Only admins can start events.' }); return; }
        p.aevs = (p.aevs || []).filter((t) => now - t < 10_000);
        if (p.aevs.length >= 6) { this.send(p, { t: 'sys', text: 'Wait a few seconds before changing the event again.' }); return; }
        p.aevs.push(now);
        if (m.kind == null) { this.aev = null; this.all({ t: 'aev', ev: null }); break; }
        if (!LIVE_KINDS.has(m.kind)) return;
        const secs = Math.max(30, Math.min(3600, Math.floor(+m.secs || 300)));
        this.aev = { kind: m.kind, until: now + secs * 1000, by: p.name };
        this.all({ t: 'aev', ev: this.aevView() });
        break;
      }
      case 'ann': { // admin announcement across everyone's screen
        if (!p.admin) { this.send(p, { t: 'sys', text: 'Only admins can make announcements.' }); return; }
        p.anns = (p.anns || []).filter((t) => now - t < 10_000);
        if (p.anns.length >= 3) { this.send(p, { t: 'sys', text: 'Wait a few seconds before announcing again.' }); return; }
        let text = String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!text) return;
        p.anns.push(now);
        this.all({ t: 'ann', from: p.name, text: cleanChat(text) });
        break;
      }
      case 'rst': { // admin restocks the shop for everyone on the street
        if (!p.admin) { this.send(p, { t: 'sys', text: 'Only admins can restock everyone.' }); return; }
        p.rsts = (p.rsts || []).filter((t) => now - t < 10_000);
        if (p.rsts.length >= 3) { this.send(p, { t: 'sys', text: 'Wait a few seconds before restocking again.' }); return; }
        p.rsts.push(now);
        const others = [...this.players.values()].filter((q) => q !== p && q.ready);
        for (const q of others) this.send(q, { t: 'rst', from: p.name });
        this.send(p, { t: 'rstok', count: others.length });
        break;
      }
      case 'rj': this.raceJoin(p); break;
      case 'rl': this.raceLeave(p, false); break;
      case 'rp': { // race position: relay to the other racers
        const r = this.race;
        if (!r || r.state !== 'run' || !r.racers.has(p.id) || !Array.isArray(m.d)) return;
        const d = m.d.slice(0, 9).map((v) => num(+v, 1e6));
        const me = r.racers.get(p.id);
        if (!me.done) me.dist = Math.max(me.dist, d[7] || 0);
        const s = JSON.stringify({ t: 'rp', id: p.id, d });
        for (const id of r.racers.keys()) if (id !== p.id) { const q = this.players.get(id); if (q) this.send(q, s); }
        break;
      }
      case 'rd': this.raceDone(p, m); break;
      case 'rs': { // the host doesn't want to wait out the lobby
        const r = this.race;
        if (r && r.state === 'lobby' && r.hostId === p.id) this.startRun();
        break;
      }
    }
  }

  drop(p) {
    if (!this.players.has(p.id)) return;
    this.players.delete(p.id);
    this.raceLeave(p, true);
    this.all({ t: 'leave', id: p.id });
  }

  // ---- races: anyone can open a lobby; it starts 20 s later with whoever joined
  raceJoin(p) {
    const now = Date.now();
    if (this.race && this.race.state === 'run') { this.send(p, { t: 'sys', text: 'A race is running. Join the next one!' }); return; }
    if (!this.race) {
      this.race = { id: now.toString(36), state: 'lobby', startAt: now + LOBBY_MS, length: RACE_LEN, host: p.name, hostId: p.id, racers: new Map() };
      this.ctx.storage.setAlarm(this.race.startAt);
      this.all({ t: 'sys', text: `${p.name} opened a race! Join at the race flag within 20 s.` });
    }
    if (this.race.racers.size >= 12) { this.send(p, { t: 'sys', text: 'This race is full.' }); return; }
    this.race.racers.set(p.id, { id: p.id, name: p.name, build: p.build, done: false, dnf: false, time: 0, dist: 0 });
    this.all({ t: 'race', race: this.raceView() });
  }
  raceLeave(p, gone) {
    const r = this.race;
    if (!r || !r.racers.has(p.id)) return;
    if (r.state === 'lobby') {
      r.racers.delete(p.id);
      if (!r.racers.size) { this.race = null; this.ctx.storage.deleteAlarm(); this.all({ t: 'race', race: this.lastRace ? this.raceView() : null }); return; }
      if (r.hostId === p.id) { const h = r.racers.values().next().value; r.hostId = h.id; r.host = h.name; }
    } else if (r.state === 'run') {
      const x = r.racers.get(p.id);
      if (!x.done) { x.done = true; x.dnf = true; }
      if (gone) x.left = true;
      this.raceCheck();
    }
    this.all({ t: 'race', race: this.raceView() });
  }
  raceDone(p, m) {
    const r = this.race;
    if (!r || r.state !== 'run' || !r.racers.has(p.id)) return;
    const x = r.racers.get(p.id);
    if (x.done) return;
    x.done = true;
    x.dist = Math.max(x.dist, num(+m.dist || 0, 1e6));
    if (m.dnf || x.dist < r.length - 1) { x.dnf = true; }
    else x.time = Math.max(1, Math.min(RACE_MAX_MS, Date.now() - r.goAt));
    this.raceCheck();
    this.all({ t: 'race', race: this.raceView() });
  }
  raceCheck() {
    const r = this.race;
    if (!r || r.state !== 'run') return;
    if ([...r.racers.values()].every((x) => x.done)) this.raceFinish();
  }
  raceFinish() {
    const r = this.race;
    for (const x of r.racers.values()) if (!x.done) { x.done = true; x.dnf = true; }
    const list = [...r.racers.values()].sort((a, b) => (a.dnf - b.dnf) || (a.dnf ? b.dist - a.dist : a.time - b.time));
    const many = list.length > 1;
    r.results = list.map((x, i) => ({ id: x.id, name: x.name, place: i + 1, time: x.time, dist: Math.round(x.dist), dnf: x.dnf, prize: x.dnf && x.dist < 50 ? 0 : many ? [2500, 1200, 600][i] || 300 : 400 }));
    r.state = 'done';
    this.lastRace = r;
    this.race = null;
    this.ctx.storage.deleteAlarm();
  }
  startRun() {
    const r = this.race;
    if (!r || r.state !== 'lobby') return;
    // drop racers who left in the meantime
    for (const id of [...r.racers.keys()]) if (!this.players.has(id)) r.racers.delete(id);
    if (!r.racers.size) { this.race = null; this.ctx.storage.deleteAlarm(); this.all({ t: 'race', race: this.lastRace ? this.raceView() : null }); return; }
    const now = Date.now();
    r.state = 'run';
    r.startAt = Math.min(r.startAt, now);
    r.goAt = now + GO_DELAY;
    this.ctx.storage.setAlarm(r.goAt + RACE_MAX_MS);
    this.all({ t: 'race', race: this.raceView() });
  }
  async alarm() {
    const r = this.race;
    if (!r) return;
    const now = Date.now();
    if (r.state === 'lobby' && now >= r.startAt - 50) {
      this.startRun();
    } else if (r.state === 'run' && now >= r.goAt + RACE_MAX_MS - 50) {
      this.raceFinish();
      this.all({ t: 'race', race: this.raceView() });
    } else {
      // woke up early: go back to sleep until it's really time (otherwise the race would hang)
      this.ctx.storage.setAlarm(r.state === 'lobby' ? r.startAt : r.goAt + RACE_MAX_MS);
    }
  }
}
