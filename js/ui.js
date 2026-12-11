import { ITEMS, CRATES, SHOP_TABS, RARITIES, RARITY_INDEX, PAINTS, ENGINE_TYPES, rollCrate } from './data.js';
import { state, count, addItem, removeItem, spend, commit, checkRestock, nextRarity, offlineRate, resetSave, redeemCode, adminOn, ADMIN_DEFAULTS, ADMIN_CODE, restockNow, save, isBoltCode } from './state.js';
import * as THREE from 'three';
import { partIcon, makePart } from './models.js';
import { crateIcon, makeCrate, Stage } from './crates.js';
import { sfx } from './audio.js';
import { net } from './net.js';
import { ZONES, zoneAt } from './terrain.js';
import { LIVE, liveInfo, startLive, onLive, showAnnounce } from './liveevent.js';
import { EVENTS as ROAD_EVENTS } from './events.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
const CAT_ORDER = ['frame', 'wheel', 'engine', 'fuel', 'seat', 'booster', 'wing'];
const CAT_NAME = { frame: 'Frame', wheel: 'Wheel', engine: 'Engine', fuel: 'Fuel', seat: 'Seat', booster: 'Booster', wing: 'Wing' };
const rarityOf = (d) => RARITIES[RARITY_INDEX[d.rarity]];

export function toast(msg, good = false) {
  const t = document.createElement('div');
  t.className = `toast${good ? ' good' : ''}`;
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), 2700);
}

let openModal = null;
export function closeModal() {
  if (openModal) { openModal.remove(); openModal = null; }
}
export const modalOpen = () => !!openModal;
function modal(html, { cls = '', onClose, dismiss = true } = {}) {
  closeModal();
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  bd.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  if (dismiss) bd.addEventListener('pointerdown', (e) => { if (e.target === bd) { closeModal(); onClose && onClose(); } });
  bd.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { closeModal(); onClose && onClose(); }));
  $('modal-root').appendChild(bd);
  openModal = bd;
  return bd;
}
const head = (title, extra = '') => `<div class="mhead"><h2>${title}</h2><div class="grow"></div>${extra}<div class="pill bolts"><i class="bolt-ico"></i><span>${fmt(state.bolts)}</span></div><button class="xbtn" data-close>×</button></div>`;

// ---------------------------------------------------------------- SHOP
const TAB_ICON = { crates: '📦', frame: '🧱', wheel: '🛞', fuel: '⛽', extras: '🚀' };
const TAB_BLURB = {
  crates: 'Every engine comes out of a crate. Rarer crates hold bigger engines.',
  frame: 'Blocks hold your car together. Heavier metals take more punishment.',
  wheel: 'Bigger wheels roll over rough ground. Grip decides how hard you can corner.',
  fuel: 'More fuel means a longer run, but every litre adds weight.',
  extras: 'Seats, rockets and wings for the serious distance chaser.',
};
const CRATE_FLAVOR = {
  rusty: 'Pulled out of a ditch. Smells of oil and old lawnmowers.',
  workshop: 'A tidy steel toolbox from the corner garage.',
  tuner: 'Carbon case with neon trim. Street racers swear by it.',
  pro: 'Armoured shipping crate for race-team hardware.',
  racing: 'Flight case straight off a pit-lane trolley.',
  legend: 'A gold-banded chest. Nobody knows who packed it.',
};
const tierOf = (d) => {
  if (d.cat === 'engine') return RARITY_INDEX[d.rarity];
  const p = d.price;
  return p < 60 ? 0 : p < 800 ? 1 : p < 6000 ? 2 : p < 25000 ? 3 : 4;
};
// stat bars: value, max across the category, label, display
const STAT_DEFS = {
  frame: [['hp', 'Toughness'], ['weight', 'Weight', true]],
  wheel: [['grip', 'Road grip'], ['offroad', 'Sand grip'], ['r', 'Size'], ['hp', 'Toughness']],
  fuel: [['cap', 'Capacity'], ['weight', 'Weight', true], ['hp', 'Toughness']],
  seat: [['hp', 'Toughness'], ['weight', 'Weight', true]],
  booster: [['thrust', 'Thrust'], ['burn', 'Burn time'], ['weight', 'Weight', true]],
  wing: [['area', 'Lift'], ['weight', 'Weight', true], ['hp', 'Toughness']],
  engine: [['hp', 'Power'], ['fuelUse', 'Thirst', true], ['weight', 'Weight', true]],
};
const catMax = {};
function maxOf(cat, k) {
  const key = cat + k;
  if (!(key in catMax)) catMax[key] = Math.max(...Object.values(ITEMS).filter((d) => d.cat === cat).map((d) => d[k] || 0));
  return catMax[key] || 1;
}
function statBars(d) {
  const defs = STAT_DEFS[d.cat] || [];
  return `<div class="sbars">${defs.map(([k, label, inv]) => {
    const v = d[k] || 0;
    const m = maxOf(d.cat, k);
    const pct = d.cat === 'engine' && k === 'hp' ? Math.sqrt(v / m) : v / m;
    const shown = k === 'thrust' ? `${fmt(v / 1000)} kN` : k === 'cap' ? `${v} L` : k === 'r' ? `${(v * 2).toFixed(1)} m` : k === 'burn' ? `${v}s` : k === 'area' ? `${v} m²` : k === 'fuelUse' ? `${v} L/s` : k === 'grip' || k === 'offroad' ? v.toFixed(2) : fmt(v);
    return `<div class="sbar ${inv ? 'inv' : ''}"><span>${label}</span><div class="tr"><i style="width:${Math.max(4, Math.min(100, pct * 100)).toFixed(0)}%"></i></div><b>${shown}</b></div>`;
  }).join('')}</div>`;
}

let shopTab = 'crates';
let shopSel = null;
let shopQty = 1;
let shopEl = null;
let stage = null;
let stageKey = '';
export function openShop(tab, sel) {
  if (tab) { shopTab = tab; shopSel = sel || null; shopQty = 1; }
  renderShop();
}
function restockText() {
  if (adminOn('noTimers')) return '∞';
  const left = Math.max(0, state.restockAt - Date.now());
  return `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
}
function renderShop() {
  checkRestock();
  if (!shopEl || !shopEl.isConnected) {
    shopEl = modal(`${head('Parts Shop', `<div class="restock-pill">${adminOn('noTimers') ? 'Stock' : 'Restock in'} <b id="restock">0:00</b></div>`)}
      <div class="shop">
        <nav class="rail" id="shop-rail"></nav>
        <div class="grid-scroll" id="shop-grid"></div>
        <div class="detail" id="shop-detail"><div class="stagebox" id="stagebox"><canvas id="stage"></canvas><div class="rar-tag" id="rar-tag"></div></div><div id="detail-info" class="detail-info"></div></div>
      </div>`, { cls: 'shop-modal' });
    stage = new Stage($('stage'));
    stageKey = '';
    stage.start();
    $('restock').textContent = restockText();
  }
  shopEl.querySelector('.mhead .bolts span').textContent = fmt(state.bolts);
  $('shop-rail').innerHTML = SHOP_TABS.map((t) => `<button class="rail-btn ${t.id === shopTab ? 'on' : ''}" data-tab="${t.id}"><span class="ico">${TAB_ICON[t.id] || '•'}</span><span>${t.name}</span></button>`).join('');
  shopEl.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { shopTab = b.dataset.tab; shopSel = null; shopQty = 1; sfx('click'); renderShop(); $('shop-grid').scrollTop = 0; }));
  let grid = `<div class="blurb">${TAB_BLURB[shopTab] || ''}</div>`;
  if (shopTab === 'crates') {
    if (!shopSel || !CRATES.find((c) => c.id === shopSel)) shopSel = CRATES[0].id;
    grid += '<div class="crate-cards">';
    for (const c of CRATES) {
      const stock = state.crates[c.id];
      const col = hex(c.color);
      const best = c.odds.reduce((a, o) => (ENGINE_TYPES.findIndex((t) => t.id === o[0]) * 5 + RARITY_INDEX[o[1]] > ENGINE_TYPES.findIndex((t) => t.id === a[0]) * 5 + RARITY_INDEX[a[1]] ? o : a));
      const bt = ENGINE_TYPES.find((t) => t.id === best[0]), br = RARITIES[RARITY_INDEX[best[1]]];
      grid += `<button class="ccard ${c.id === shopSel ? 'sel' : ''} ${state.bolts < c.price ? 'cant' : ''} ${stock ? '' : 'out'}" data-sel="${c.id}" style="--c:${col}">
        <div class="glow"></div><img src="${crateIcon(c)}" alt="">
        <div class="nm">${c.name}</div>
        <div class="best">up to <b style="color:${br.color}">${br.name} ${bt.name}</b></div>
        <div class="stock"><i style="width:${(stock / c.stock) * 100}%"></i></div>
        <div class="foot"><span class="price"><i class="bolt-ico"></i>${fmt(c.price)}</span><span class="sub">${stock ? `${stock}/${c.stock} left` : 'SOLD OUT'}</span></div></button>`;
    }
    grid += '</div>';
  } else {
    const t = SHOP_TABS.find((x) => x.id === shopTab);
    const items = Object.values(ITEMS).filter((d) => t.cats.includes(d.cat));
    if (!shopSel || !ITEMS[shopSel] || !t.cats.includes(ITEMS[shopSel].cat)) shopSel = items[0].id;
    const groups = [...new Set(items.map((d) => d.group))];
    for (const g of groups) {
      grid += `<h4>${g}</h4><div class="cards">`;
      for (const d of items.filter((x) => x.group === g)) {
        const tr = RARITIES[tierOf(d)];
        grid += `<button class="card tier${tierOf(d)} ${d.id === shopSel ? 'sel' : ''} ${state.bolts < d.price ? 'cant' : ''}" data-sel="${d.id}" style="--c:${tr.color}">
          ${count(d.id) ? `<span class="owned">×${count(d.id)}</span>` : ''}
          <img src="${partIcon(d.id)}" alt="" loading="lazy"><div class="nm">${esc(d.name)}</div>
          <div class="foot"><span class="price"><i class="bolt-ico"></i>${fmt(d.price)}</span></div></button>`;
      }
      grid += '</div>';
    }
  }
  const gridEl = $('shop-grid');
  gridEl.innerHTML = grid;
  gridEl.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => {
    shopSel = b.dataset.sel; shopQty = 1; sfx('click');
    gridEl.querySelectorAll('[data-sel]').forEach((x) => x.classList.toggle('sel', x === b));
    renderDetail();
  }));
  renderDetail();
}

function maxAffordable(price, cap = 999) {
  return Math.max(1, Math.min(cap, Math.floor(state.bolts / Math.max(1, price))));
}

function showOnStage(k, make, opts) {
  if (!stage || stageKey === k) return;
  stageKey = k;
  stage.endSequence();
  stage.setObject(make(), opts);
}

function renderDetail() {
  const el = $('detail-info');
  if (!el) return;
  const tag = $('rar-tag');
  if (shopTab === 'crates') {
    const c = CRATES.find((x) => x.id === shopSel);
    showOnStage(`crate:${c.id}`, () => makeCrate(c), { zoom: 4.2, y: 0.55, ring: c.color });
    tag.textContent = 'ENGINE CRATE'; tag.style.background = hex(c.color);
    const stock = state.crates[c.id];
    const total = c.odds.reduce((s, o) => s + o[2], 0);
    const odds = [...c.odds].sort((a, b) => b[2] - a[2]).map(([t, r, w]) => {
      const rr = RARITIES[RARITY_INDEX[r]];
      const tt = ENGINE_TYPES.find((x) => x.id === t);
      const pct = (w / total) * 100;
      return `<div class="odd" style="--c:${rr.color}"><i style="width:${Math.max(2, pct)}%"></i><span>${rr.name} ${tt.name}</span><b>${pct.toFixed(pct < 2 ? 1 : 0)}%</b></div>`;
    }).join('');
    const maxQ = Math.min(stock, Math.floor(state.bolts / c.price));
    if (shopQty === 'max') shopQty = Math.max(1, maxQ);
    const q = Math.max(1, Math.min(shopQty, Math.max(1, stock)));
    const canBuy = stock >= q && state.bolts >= c.price * q && stock > 0;
    el.innerHTML = `<h3>${c.name}</h3><div class="flavor">${CRATE_FLAVOR[c.id] || ''}</div>
      <div class="odds">${odds}</div>
      <div class="qty">${[1, 3, 5].map((n) => `<button data-q="${n}" class="${q === n ? 'on' : ''}" ${n > stock ? 'disabled' : ''}>×${n}</button>`).join('')}<button data-q="max">Max</button></div>
      <button class="buy" id="buy" ${canBuy ? '' : 'disabled'}>${stock ? `Open ${q > 1 ? q : ''}` : 'Sold out'} <i class="bolt-ico"></i>${fmt(c.price * q)}</button>
      ${!canBuy && stock ? `<div class="short">Need ${fmt(c.price * q - state.bolts)} more bolts</div>` : ''}`;
    el.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => { shopQty = b.dataset.q === 'max' ? Math.max(1, maxQ) : +b.dataset.q; sfx('click'); renderDetail(); }));
    $('buy').addEventListener('click', () => buyCrate(c, q));
    return;
  }
  const d = ITEMS[shopSel];
  const tr = RARITIES[tierOf(d)];
  showOnStage(`part:${d.id}`, () => makePart(d.id), { zoom: d.cat === 'wing' ? 5.4 : d.cat === 'wheel' && d.r > 0.8 ? 4.6 : 3.4, y: d.cat === 'wheel' ? 0.55 : 0.5, ring: new THREE.Color(tr.color).getHex() });
  tag.textContent = `${tr.name.toUpperCase()} · ${CAT_NAME[d.cat].toUpperCase()}`; tag.style.background = tr.color;
  if (shopQty === 'max') shopQty = maxAffordable(d.price);
  const q = shopQty;
  const can = state.bolts >= d.price * q;
  el.innerHTML = `<h3>${esc(d.name)}</h3><div class="flavor">${d.group} · you own <b>${count(d.id) + state.build.filter((p) => p.id === d.id).length}</b></div>
    ${statBars(d)}
    <div class="qty">${[1, 10, 50].map((n) => `<button data-q="${n}" class="${q === n ? 'on' : ''}">×${n}</button>`).join('')}<button data-q="max">Max</button></div>
    <button class="buy" id="buy" ${can ? '' : 'disabled'}>Buy ${q > 1 ? q : ''} <i class="bolt-ico"></i>${fmt(d.price * q)}</button>
    ${!can ? `<div class="short">Need ${fmt(d.price * q - state.bolts)} more bolts</div>` : ''}`;
  el.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => { shopQty = b.dataset.q === 'max' ? maxAffordable(d.price) : +b.dataset.q; sfx('click'); renderDetail(); }));
  $('buy').addEventListener('click', () => {
    if (!spend(d.price * q)) { sfx('error'); toast('Not enough bolts'); return; }
    addItem(d.id, q);
    commit();
    sfx('buy');
    toast(`Bought ${q} × ${d.name}`, true);
    const btn = $('buy'); btn.classList.add('bought');
    renderShop();
  });
}

function buyCrate(c, q) {
  checkRestock();
  if (state.crates[c.id] < q) { toast('Not enough stock'); sfx('error'); return; }
  if (!spend(c.price * q)) { toast('Not enough bolts'); sfx('error'); return; }
  if (!adminOn('noTimers')) state.crates[c.id] -= q;
  const got = [];
  for (let i = 0; i < q; i++) { const id = rollCrate(c); addItem(id, 1); got.push(id); }
  commit();
  showReveal(c, got);
}

function revealItems(got) {
  return got.map((id, i) => {
    const d = ITEMS[id];
    const r = rarityOf(d);
    return `<div class="ritem" style="--c:${r.color};animation-delay:${i * 0.12}s"><img src="${partIcon(id)}" alt=""><div class="rar">${r.name}</div><div class="nm">${d.shortName}</div><div class="note">${fmt(d.hp)} hp</div></div>`;
  }).join('');
}

function showReveal(c, got) {
  const best = got.reduce((a, b) => (RARITY_INDEX[ITEMS[b].rarity] > RARITY_INDEX[ITEMS[a].rarity] || (RARITY_INDEX[ITEMS[b].rarity] === RARITY_INDEX[ITEMS[a].rarity] && ITEMS[b].hp > ITEMS[a].hp) ? b : a), got[0]);
  const bd = modal(`${head(c.name)}<div class="reveal">
      <div class="open-stage"><canvas id="open-stage"></canvas><div class="open-title" id="open-title"></div></div>
      <div class="items" id="rv-items" hidden>${revealItems(got)}</div>
      <div class="rv-btns" id="rv-btns" hidden><button class="btn" id="rv-shop">Back to shop</button><button class="btn primary" id="rv-done">Fit it now</button></div>
    </div>`, { cls: 'reveal-modal', dismiss: false });
  void bd;
  const st = new Stage($('open-stage'));
  sfx('click');
  const finish = (b) => {
    const d = ITEMS[b], r = rarityOf(d);
    sfx(RARITY_INDEX[d.rarity] >= 3 ? 'legendary' : 'reveal');
    const t = $('open-title'); if (!t) return;
    t.innerHTML = `<span style="color:${r.color}">${r.name}</span> ${esc(d.shortName)}<small>${fmt(d.hp)} hp</small>`;
    t.classList.add('show');
    $('rv-items').hidden = got.length < 2;
    $('rv-btns').hidden = false;
  };
  if (c.id && !adminOn('instantCrates')) st.openCrate(c, got, finish);
  else { // merge result: no crate, just present the engine
    st.setObject(makePart(best), { zoom: 3.4, y: 0.5, ring: new THREE.Color(rarityOf(ITEMS[best]).color).getHex() });
    st.start();
    setTimeout(() => finish(best), c.id ? 0 : 250);
  }
  $('rv-shop').addEventListener('click', () => { st.dispose(); shopEl = null; renderShop(); });
  $('rv-done').addEventListener('click', () => { st.dispose(); closeModal(); hooks.selectItem(best); });
}

// ---------------------------------------------------------------- INVENTORY
export function openInventory() {
  const owned = Object.keys(state.inventory).filter((id) => count(id) > 0).map((id) => ITEMS[id]);
  owned.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat) || (b.hp || 0) - (a.hp || 0));
  let html = '';
  for (const cat of CAT_ORDER) {
    const list = owned.filter((d) => d.cat === cat);
    if (!list.length) continue;
    html += `<h4>${CAT_NAME[cat]}s</h4><div class="cards">`;
    for (const d of list) {
      const r = d.cat === 'engine' ? rarityOf(d) : null;
      html += `<button class="card" data-pick="${d.id}"><span class="owned">×${count(d.id)}</span><img src="${partIcon(d.id)}" alt="">
        ${r ? `<div class="rar" style="color:${r.color}">${r.name}</div>` : ''}<div class="nm">${esc(d.shortName || d.name)}</div>
        <div class="foot"><span class="sub">${d.cat === 'engine' ? `${d.hp} hp` : `w ${d.weight}`}</span><span class="sub">${d.dur} dur</span></div></button>`;
    }
    html += '</div>';
  }
  if (!html) html = '<p class="note">Your inventory is empty. Everything you own is on the car, or visit the Shop.</p>';
  const bd = modal(`${head('Parts')}<div class="mbody"><div class="grid-scroll">${html}<p class="note">Parts placed on the car are not listed. Remove a part to return it here.</p></div></div>`);
  bd.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { closeModal(); hooks.selectItem(b.dataset.pick); }));
}

// ---------------------------------------------------------------- MERGE
export function openMerge() {
  const engines = Object.keys(state.inventory).filter((id) => ITEMS[id]?.cat === 'engine' && count(id) > 0).map((id) => ITEMS[id]);
  engines.sort((a, b) => b.hp - a.hp);
  let rows = '';
  for (const d of engines) {
    const nx = nextRarity(d.id);
    const r = rarityOf(d);
    const nd = nx && ITEMS[nx];
    rows += `<div class="merge-row"><img src="${partIcon(d.id)}" alt=""><div class="nm"><span style="color:${r.color}">${r.name}</span> ${d.shortName} ×${count(d.id)}<small>${d.hp} hp</small></div>
      ${nd ? `<span class="arrow">3 → 1</span><img src="${partIcon(nx)}" alt=""><div class="nm"><span style="color:${rarityOf(nd).color}">${rarityOf(nd).name}</span><small>${nd.hp} hp</small></div>
      <button class="btn ${count(d.id) >= 3 ? 'primary' : ''}" data-merge="${d.id}" ${count(d.id) >= 3 ? '' : 'disabled style="opacity:.4"'}>Merge</button>` : '<span class="note">Max rarity</span>'}</div>`;
  }
  if (!rows) rows = '<p class="note">No spare engines. Open engine crates in the Shop, then merge three identical engines into one of the next rarity.</p>';
  const bd = modal(`${head('Merge engines')}<div class="mbody"><div class="grid-scroll"><div class="merge-list">${rows}</div><p class="note">Merging uses engines in your inventory only, not ones fitted to the car.</p></div></div>`, { cls: '' });
  bd.querySelector('.modal').style.width = 'min(760px, calc(100vw - 24px))';
  bd.querySelectorAll('[data-merge]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.merge;
    const nx = nextRarity(id);
    if (!nx || !removeItem(id, 3)) { sfx('error'); return; }
    addItem(nx, 1);
    commit();
    showReveal({ name: 'Merged!' }, [nx]);
  }));
}

// ---------------------------------------------------------------- RESULTS / HELP / OFFLINE
export function showResults(r, { newBest, onGarage, onAgain, race, onShown }) {
  const bd = modal(`<div class="results">
    <div class="reason">${esc(r.reason)}</div>
    <div class="big">${fmt(r.distance)} m</div>
    ${newBest ? '<div class="newbest">NEW BEST!</div>' : `<div class="note">Best: ${fmt(state.best)} m</div>`}
    <div class="earned"><i class="bolt-ico"></i>Earned <b>${fmt(r.earned)}</b>${r.mult > 1 ? ' <span class="x2">×2 DOUBLE BOLTS</span>' : ''}</div>
    ${r.bonus ? `<div class="bonus-row"><span>Distance <b>${fmt(r.earned / (r.mult || 1) - r.bonus)}</b></span><span>Pickups <b>${fmt(r.bolts * 10)}</b></span>${r.stunts ? `<span>Stunts &amp; events <b>${fmt(r.stunts)}</b></span>` : ''}${r.found && r.found.length ? `<span>Discoveries <b>${fmt(r.bonus - r.bolts * 10 - (r.stunts || 0))}</b></span>` : ''}</div>` : ''}
    ${r.loot && r.loot.length ? `<div class="found">📦 ${r.loot.map(esc).join(' · ')}</div>` : ''}
    ${r.found && r.found.length ? `<div class="found">★ ${r.found.map(esc).join(' · ')}</div>` : ''}
    ${race ? '<div class="race-res" id="race-res"></div>' : ''}
    <div class="sub"><span>Top speed <b>${fmt(r.maxSpeed * 3.6)} km/h</b></span><span>Longest jump <b>${r.bestAir.toFixed(1)}s</b></span></div>
    <div class="btns"><button class="btn" id="res-garage">Back to garage</button><button class="btn primary" id="res-again">Drive again</button></div>
  </div>`, { cls: 'small', dismiss: false });
  void bd;
  $('res-garage').addEventListener('click', () => { closeModal(); onGarage(); });
  $('res-again').addEventListener('click', () => { closeModal(); onAgain(); });
  if (race) $('res-again').textContent = 'Drive solo';
  sfx('coin');
  if (onShown) onShown();
}

export function openHelp() {
  modal(`${head('How to play')}<div class="help">
    <ol>
      <li><b>Walk the garage.</b> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk, <kbd>Shift</kbd> run, <kbd>Space</kbd> jump. Drag (or <kbd>Q</kbd>/<kbd>Z</kbd>) to turn the camera, scroll to zoom. Walk up to the shop counter, crates, merge bench or car and press <kbd>E</kbd>.</li>
      <li><b>Build.</b> Pick a part in the hotbar (<kbd>1</kbd>–<kbd>9</kbd>) and click the build pad to bolt it on. <kbd>R</kbd> rotates, <kbd>B</kbd> builds, <kbd>F</kbd> or right-click removes, <kbd>P</kbd> paints. Parts must touch each other, starting from the seat.</li>
      <li><b>Every car needs</b> a seat, an engine, fuel and wheels. Wheels ahead of the centre of the car steer.</li>
      <li><b>Drive.</b> <kbd>W</kbd> gas, <kbd>S</kbd> brake / reverse, <kbd>A</kbd><kbd>D</kbd> steer, <kbd>Space</kbd> handbrake drift, <kbd>Shift</kbd> boosters, <kbd>C</kbd> camera, <kbd>R</kbd> flip back over. The run ends when the tank is dry, the hull is wrecked, you sink, or you stay flipped.</li>
      <li><b>The long road.</b> One road runs north through zone after zone: dust flats, red mesas, meadows, pine forest, lake country, frost peaks and beyond. Your distance is how far along the road you get. There's no fuel on the road, so the tank you build with is all you get. Grab bolts on the way, find landmarks (<b>?</b> on the map) for +300, and mind the traffic.</li>
      <li><b>Road events.</b> Every half a minute or so something happens up ahead: a bolt rush, boost pads, a supply drop with bolts or a free part inside, a rockslide to dodge, a checkpoint dash against the clock, or a storm to push through. Big air and near misses with traffic pay extra too.</li>
      <li><b>Earn bolts</b> for every metre. Longer runs pay more per metre.</li>
      <li><b>Upgrade.</b> Buy frames, wheels, fuel and boosters in the Shop. Engines come from crates; merge three of a kind into a rarer, stronger one.</li>
      <li>Your garage crew earns bolts while you’re away, based on your best distance (${fmt(offlineRate())} / hour right now).</li>
    </ol>
    <p class="note">Progress saves in this browser, or online if you make an account in ⚙ Settings. Walk out of your gate onto <b>Garage Row</b> to meet other players, press <kbd>T</kbd> to chat, and start a race at the race flag. <button class="btn" id="reset-save" style="padding:4px 10px;margin-left:6px">Reset save</button></p>
  </div>`, { cls: 'small' });
  $('reset-save').addEventListener('click', () => { if (confirm('Erase all progress and start over?')) resetSave(); });
}

export function openCodes() {
  const bd = modal(`${head('Codes')}<div class="codes">
    <p>Got a code? Type it in to claim your reward.</p>
    <form id="code-form" class="code-row" autocomplete="off">
      <input id="code-input" type="text" maxlength="32" placeholder="Enter code" spellcheck="false" autocapitalize="off">
      <button class="btn primary" type="submit">Redeem</button>
    </form>
    <div class="code-msg" id="code-msg"></div>
  </div>`, { cls: 'small' });
  const input = $('code-input');
  setTimeout(() => input.focus(), 50);
  $('code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    // online, anything that isn't a bolts code goes to the server: admin codes can be changed there
    const typed = input.value.trim().toLowerCase();
    if (typed && net.online && !isBoltCode(typed)) {
      const msg = $('code-msg');
      msg.className = 'code-msg'; msg.textContent = 'Checking…';
      pendingCode = typed;
      net.send({ t: 'admin', code: typed });
      return;
    }
    const r = redeemCode(input.value);
    const msg = $('code-msg');
    msg.className = 'code-msg ' + (r.ok ? 'good' : 'bad');
    if (r.ok && r.admin) {
      sfx('legendary');
      state.adminCode = ADMIN_CODE; commit();
      sfx('adminon');
      refreshAdminBtn();
      openAdmin();
      return;
    }
    if (r.ok) {
      msg.innerHTML = `<i class="bolt-ico"></i> +${fmt(r.bolts)} bolts!`;
      input.value = '';
      bd.querySelectorAll('.mhead .bolts span').forEach((el) => (el.textContent = fmt(state.bolts)));
      sfx('coin');
    } else {
      msg.textContent = r.msg;
      sfx('erase');
    }
  });
}

// ---------------------------------------------------------------- ADMIN
export function refreshAdminBtn() {
  for (const id of ['btn-admin', 'btn-adm-drive']) { const b = $(id); if (b) b.hidden = !state.admin; }
}
const SPEEDS = [0.5, 1, 2, 3, 5];
const POWERS = [1, 2, 5, 10];
const GIVE_N = [1, 10, 100, 1000];
let admSel = { item: null, n: 10, bolts: 1000000, secs: 300 };
const LIVE_SECS = [[60, '1 min'], [300, '5 min'], [900, '15 min'], [3600, '1 hour']];
export function openAdmin() {
  if (!state.admin) return;
  const o = (state.adminOpts = { ...ADMIN_DEFAULTS, ...(state.adminOpts || {}) });
  if ('noTraffic' in o) { if (o.noTraffic) o.traffic = 0; delete o.noTraffic; } // older saves
  if (net.online && !net.admin) net.send({ t: 'admin', code: state.adminCode || ADMIN_CODE });
  const tog = (k, name, note) => `<button class="adm-tog ${o[k] ? 'on' : ''}" data-tog="${k}"><span class="sw"><i></i></span><span><b>${name}</b><small>${note}</small></span></button>`;
  const segL = (k, vals, name) => `<div class="adm-seg"><b>${name}</b><div>${vals.map(([v, label]) => `<button class="${o[k] === v ? 'on' : ''}" data-seg="${k}" data-v="${v}">${label}</button>`).join('')}</div></div>`;
  const seg = (k, vals, name) => `<div class="adm-seg"><b>${name}</b><div>${vals.map((v) => `<button class="${o[k] === v ? 'on' : ''}" data-seg="${k}" data-v="${v}">${v}×</button>`).join('')}</div></div>`;
  // every part, grouped like the shop
  const groups = new Map();
  for (const d of Object.values(ITEMS)) { if (!groups.has(d.group)) groups.set(d.group, []); groups.get(d.group).push(d); }
  if (!admSel.item || !ITEMS[admSel.item]) admSel.item = Object.keys(ITEMS)[0];
  const itemOpts = [...groups].map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((d) => `<option value="${d.id}" ${d.id === admSel.item ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</optgroup>`).join('');
  const zones = []; for (let i = 0; i < 12; i++) { const z = zoneAt(i ? ZONES[i - 1].end + 1 : 0); zones.push(z); }
  modal(`${head('Admin Panel', '<div class="adm-badge">ADMIN</div>')}<div class="admin">
    <h4 class="adm-h">Cheats</h4>
    <div class="adm-grid">
      ${tog('noTimers', 'No timers', 'Shop never runs out, no restock wait')}
      ${tog('instantCrates', 'Instant crates', 'Skip the crate opening animation')}
      ${tog('infFuel', 'Infinite fuel', 'Tank and boost never empty')}
      ${tog('god', 'God mode', 'Your car takes no damage')}
      ${tog('lowGrav', 'Moon gravity', 'Huge floaty jumps on the road')}
      ${tog('flips', 'Unlimited flips', 'Flip back over as often as you like')}
      ${tog('magnet', 'Bolt magnet', 'Grab bolts from 10 m away')}
      ${tog('jump', 'Rocket jump', 'Press J while driving to launch')}
    </div>
    ${segL('traffic', [[0, 'None'], [1, 'Normal'], [3, 'Heavy']], 'Traffic')}
    ${segL('tod', [[0, '☀️ Day'], [1, '🌅 Sunset'], [2, '🌙 Night']], 'Time of day')}
    ${seg('speed', SPEEDS, 'Game speed')}
    ${seg('power', POWERS, 'Engine power')}
    <h4 class="adm-h">Admin events</h4>
    <p class="note" id="adm-live-who">${net.online ? 'Runs for everyone on your street. Races aren’t affected.' : 'You’re offline, so this runs just for you.'}</p>
    <div id="adm-live" class="adm-live"></div>
    <div class="adm-evs">${Object.entries(LIVE).map(([k, L]) => `<button class="adm-ev" data-live="${k}"><i>${L.icon}</i><b>${L.name}</b><small>${L.note}</small></button>`).join('')}</div>
    <div class="adm-row"><span class="adm-lbl">Lasts</span><select id="adm-secs" aria-label="How long">${LIVE_SECS.map(([v, n]) => `<option value="${v}" ${v === admSel.secs ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <h4 class="adm-h">Announce</h4>
    <div class="adm-row">
      <input id="adm-ann" type="text" maxlength="120" placeholder="${net.online ? 'A message for everyone on your street' : 'Go online to announce'}" aria-label="Announcement" ${net.online ? '' : 'disabled'}>
      <button class="btn primary" data-act="ann" ${net.online ? '' : 'disabled'}>Announce</button>
    </div>
    <div class="adm-acts">
      <button class="btn" data-act="callrace" ${net.online ? '' : 'disabled'}>🏁 Call a race for everyone</button>
    </div>
    <h4 class="adm-h">Road events</h4>
    ${seg('evRate', [1, 2, 4], 'How often')}
    <div class="adm-evs road">${Object.entries(ROAD_EVENTS).map(([k, E]) => `<button class="adm-ev" data-road="${k}"><i>${E.icon}</i><b>${E.name}</b></button>`).join('')}</div>
    <p class="note">Starts that event on the road ahead (starts a drive if you’re in the garage).</p>
    <h4 class="adm-h">Bolts</h4>
    <div class="adm-row">
      <input id="adm-bolts" type="number" min="0" step="1" value="${admSel.bolts}" aria-label="Amount of bolts">
      <button class="btn" data-act="addb">Add</button><button class="btn" data-act="setb">Set to</button>
    </div>
    <div class="adm-acts">
      <button class="btn" data-act="m">+1M bolts</button>
      <button class="btn" data-act="b">+1B bolts</button>
    </div>
    <h4 class="adm-h">Parts</h4>
    <div class="adm-row">
      <select id="adm-item" aria-label="Part">${itemOpts}</select>
      <select id="adm-n" aria-label="How many">${GIVE_N.map((n) => `<option value="${n}" ${n === admSel.n ? 'selected' : ''}>×${n}</option>`).join('')}</select>
      <button class="btn primary" data-act="give">Give me</button>
    </div>
    <div class="adm-acts">
      <button class="btn" data-act="parts">+10 of every part</button>
      <button class="btn" data-act="restock">Restock my shop</button>
      <button class="btn" data-act="restockall" ${net.online ? '' : 'disabled title="Go online to restock everyone"'}>🛒 Restock everyone’s shop</button>
    </div>
    <h4 class="adm-h">Drive</h4>
    <div class="adm-row">
      <select id="adm-zone" aria-label="Zone">${zones.map((z) => `<option value="${z.start}">${esc(z.name)} · ${fmt(z.start)} m</option>`).join('')}</select>
      <button class="btn primary" data-act="zone">Start a drive here</button>
    </div>
    <div class="adm-row">
      <input id="adm-dist" type="number" min="0" max="200000" step="100" placeholder="Any distance, in metres" aria-label="Distance in metres">
      <button class="btn" data-act="dist">Jump there</button>
    </div>
    <div class="adm-acts">
      <button class="btn" data-act="fix">🔧 Repair, refuel &amp; reset flips</button>
    </div>
    ${net.master ? `<h4 class="adm-h">👑 Master</h4>
    <p class="note">The admin code right now: <b id="adm-code-cur">${esc(net.adminCode || '')}</b>. Changing it locks everyone who used the old one.</p>
    <div class="adm-row">
      <input id="adm-newcode" type="text" maxlength="20" placeholder="New admin code (3-20 letters or numbers)" aria-label="New admin code">
      <button class="btn primary" data-act="setcode">Change code</button>
    </div>
    <p class="note">Kick and Take admin buttons are next to each player below. A kicked player can’t come back to this street for 10 minutes.</p>` : ''}
    <h4 class="adm-h">Players</h4>
    <div id="adm-players" class="adm-players"></div>
    <div class="adm-foot"><button class="btn ghost" data-act="lock">Lock admin</button><button class="btn primary" data-close>Done</button></div>
  </div>`, { cls: 'small admin-modal' });
  const bd = openModal;
  const bolts = () => bd.querySelectorAll('.mhead .bolts span').forEach((el) => (el.textContent = fmt(state.bolts)));
  const done = (m) => { commit(); bolts(); toast(m, true); sfx('coin'); };
  const amount = () => { const v = Math.floor(+$('adm-bolts').value || 0); admSel.bolts = Math.max(0, Math.min(1e15, v)); return admSel.bolts; };
  $('adm-item').addEventListener('change', (e) => { admSel.item = e.target.value; });
  $('adm-n').addEventListener('change', (e) => { admSel.n = +e.target.value; });
  bd.querySelectorAll('[data-tog]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.tog;
    o[k] = !o[k];
    b.classList.toggle('on', o[k]);
    sfx(o[k] ? 'powerup' : 'powerdown');
    if (k === 'noTimers' && !o[k]) restockNow();
    commit();
  }));
  bd.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.seg;
    o[k] = +b.dataset.v;
    bd.querySelectorAll(`[data-seg="${k}"]`).forEach((x) => x.classList.toggle('on', x === b));
    commit(); sfx('zap');
  }));
  bd.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.act;
    if (a === 'restock') { restockNow(); done('Shop restocked'); sfx('register'); }
    else if (a === 'restockall') { restockNow(); commit(); net.send({ t: 'rst' }); sfx('register'); }
    else if (a === 'm') { state.bolts += 1e6; done('+1,000,000 bolts'); }
    else if (a === 'b') { state.bolts += 1e9; done('+1,000,000,000 bolts'); }
    else if (a === 'addb') { const v = amount(); state.bolts += v; done(`+${fmt(v)} bolts`); }
    else if (a === 'setb') { const v = amount(); state.bolts = v; done(`Bolts set to ${fmt(v)}`); }
    else if (a === 'give') { addItem(admSel.item, admSel.n); done(`+${admSel.n} ${ITEMS[admSel.item].name}`); }
    else if (a === 'parts') { for (const id of Object.keys(ITEMS)) addItem(id, 10); done('+10 of every part'); }
    else if (a === 'zone') { const z = +$('adm-zone').value || 0; closeModal(); if (hooks.driveAt) hooks.driveAt(z); }
    else if (a === 'lock') { state.admin = false; commit(); refreshAdminBtn(); closeModal(); toast('Admin locked. Type the code again to unlock.'); }
    else if (a === 'dist') { const m = Math.max(0, Math.min(200000, Math.floor(+$('adm-dist').value || 0))); closeModal(); if (hooks.driveAt) hooks.driveAt(m); }
    else if (a === 'fix') { if (hooks.fixCar && hooks.fixCar()) { toast('Car repaired and refuelled', true); sfx('refuel'); } else toast('Only during a solo drive'); }
    else if (a === 'callrace') {
      net.send({ t: 'rj' });
      net.send({ t: 'ann', text: '🏁 Race lobby open! Press Race to join' });
      closeModal(); toast('Race lobby opened for the street', true);
    }
    else if (a === 'setcode') {
      const c = $('adm-newcode').value.trim().toLowerCase();
      if (!/^[a-z0-9]{3,20}$/.test(c)) { toast('Use 3-20 letters or numbers'); sfx('error'); return; }
      net.send({ t: 'setcode', code: c }); sfx('click');
    }
    else if (a === 'ann') {
      const t = $('adm-ann').value.trim();
      if (!t) { toast('Type a message first'); return; }
      net.send({ t: 'ann', text: t }); $('adm-ann').value = ''; toast('Announced to the street', true);
    }
  }));
  $('adm-secs').addEventListener('change', (e) => { admSel.secs = +e.target.value; });
  bd.querySelectorAll('[data-live]').forEach((b) => b.addEventListener('click', () => {
    const who = startLive(b.dataset.live, admSel.secs);
    toast(`${LIVE[b.dataset.live].name} started ${who === 'street' ? 'for the whole street' : 'for you'}`, true);
  }));
  bd.querySelectorAll('[data-road]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.road;
    closeModal();
    if (hooks.roadEvent) hooks.roadEvent(k);
  }));
  renderAdminLive();
  renderAdminPlayers();
}
// what's running right now, with a stop button
function renderAdminLive() {
  const el = $('adm-live');
  if (!el) return;
  const c = liveInfo();
  el.innerHTML = c ? `<span>${LIVE[c.kind].icon} <b>${LIVE[c.kind].name}</b> is on · ${Math.ceil((c.end - Date.now()) / 60000)} min left · by ${esc(c.by)}</span><button class="btn" data-act2="stop">Stop it</button>` : '<span>No event running.</span>';
  const st = el.querySelector('[data-act2="stop"]');
  if (st) st.addEventListener('click', () => { startLive(null); sfx('click'); });
  document.querySelectorAll('[data-live]').forEach((b) => b.classList.toggle('on', !!c && b.dataset.live === c.kind));
}
onLive(renderAdminLive);
// the Players section: send bolts or the chosen part to anyone on Garage Row
function renderAdminPlayers() {
  const el = $('adm-players');
  if (!el) return;
  if (!net.online) { el.innerHTML = '<p class="note">Players on Garage Row show up here when you’re online.</p>'; return; }
  const list = [...net.players.values()];
  const row = (id, name) => `<div class="adm-pl"><span>${esc(name)}</span><button class="btn" data-gift="bolts" data-to="${id}">Send bolts</button><button class="btn" data-gift="item" data-to="${id}">Send part</button>${net.master && id !== 'all' ? `<button class="btn" data-unadmin="${id}">Take admin</button><button class="btn danger" data-kick="${id}" data-name="${esc(name)}">Kick</button>` : ''}</div>`;
  el.innerHTML = (list.length ? list.map((p) => row(p.id, p.name)).join('') + row('all', 'Everyone') : '<p class="note">Nobody else is on Garage Row right now.</p>')
    + '<p class="note">Sends the bolts amount or the part and count chosen above.</p>';
  el.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`Kick ${b.dataset.name} off the street for 10 minutes?`)) return;
    net.send({ t: 'kick', to: +b.dataset.kick }); sfx('kick');
  }));
  el.querySelectorAll('[data-unadmin]').forEach((b) => b.addEventListener('click', () => { net.send({ t: 'unadmin', to: +b.dataset.unadmin }); sfx('powerdown'); }));
  el.querySelectorAll('[data-gift]').forEach((b) => b.addEventListener('click', () => {
    const to = b.dataset.to === 'all' ? 'all' : +b.dataset.to;
    const v = Math.floor(+$('adm-bolts').value || 0);
    if (b.dataset.gift === 'bolts') { if (v <= 0) { toast('Type an amount of bolts first'); return; } net.send({ t: 'gift', to, bolts: Math.min(1e12, v) }); }
    else net.send({ t: 'gift', to, item: admSel.item, n: admSel.n });
    sfx('click');
  }));
}
// admin code answers from the server
let pendingCode = null;
const adminPanelOpen = () => !!(openModal && openModal.querySelector('.admin'));
net.on('adminok', (m) => {
  if (pendingCode) {
    state.admin = true;
    state.adminCode = pendingCode;
    state.adminOpts = { ...ADMIN_DEFAULTS, ...(state.adminOpts || {}) };
    pendingCode = null;
    commit();
    refreshAdminBtn();
    sfx('adminon');
    if (m.level === 'master') showAnnounce('👑 MASTER ADMIN', 'You can change the admin code and kick players');
    openAdmin();
  } else if (adminPanelOpen() && m.level === 'master') openAdmin(); // show the master tools
});
net.on('adminno', (m) => {
  if (pendingCode) {
    pendingCode = null;
    const msg = $('code-msg');
    if (msg) { msg.className = 'code-msg bad'; msg.textContent = m.slow ? 'Too many tries. Wait a minute.' : 'That code doesn’t exist.'; }
    sfx('erase');
    return;
  }
  if (!state.admin || m.slow) return;
  // the code we unlocked with no longer works, or a master took admin away
  state.admin = false;
  commit();
  refreshAdminBtn();
  if (adminPanelOpen()) closeModal();
  showAnnounce('Admin locked', m.removed ? `${m.by} took your admin away` : 'The admin code was changed. Ask for the new one.');
  sfx('powerdown');
});
net.on('setcodeok', (m) => {
  toast(`Admin code changed to “${m.code}”`, true); sfx('adminon');
  const cur = $('adm-code-cur'); if (cur) cur.textContent = m.code;
  const inp = $('adm-newcode'); if (inp) inp.value = '';
});
net.on('kickok', (m) => toast(`${m.name} was kicked for 10 minutes`, true));
net.on('kicked', (reason) => { showAnnounce('Kicked', reason); toast(reason); sfx('kick'); });
net.on('join', renderAdminPlayers);
net.on('leave', renderAdminPlayers);
net.on('status', renderAdminPlayers);
net.on('giftok', (m) => sfx('coin') || toast(`Sent ${m.bolts ? `${fmt(m.bolts)} bolts` : `${m.n} × ${ITEMS[m.item] ? ITEMS[m.item].name : m.item}`} to ${m.to}`, true));
net.on('rstok', (m) => toast(`Restocked the shop for ${m.count ? `you and ${m.count} other${m.count > 1 ? 's' : ''}` : 'you (nobody else is on the street)'}`, true));
// an admin restocked everyone's shop: every crate back to full, restock timer reset
net.on('rst', (m) => {
  restockNow();
  commit();
  if (openModal && $('restock')) renderShop();
  showAnnounce('🛒 SHOP RESTOCKED!', `${m.from} filled every crate back up`);
  sfx('register');
});
// receiving a gift from an admin
net.on('gift', (m) => {
  const got = [];
  if (m.bolts > 0) { state.bolts += m.bolts; got.push(`${fmt(m.bolts)} bolts`); }
  if (m.item && ITEMS[m.item]) { addItem(m.item, m.n); got.push(`${m.n} × ${ITEMS[m.item].name}`); }
  if (!got.length) return;
  commit();
  toast(`🎁 ${m.from} sent you ${got.join(' and ')}!`, true);
  sfx('gift');
});

export function showOffline(amount) {
  modal(`<div class="results"><div class="reason">While you were away</div><div class="big" style="font-size:40px">Your crew hauled scrap</div>
    <div class="earned"><i class="bolt-ico"></i>Collected <b>${fmt(amount)}</b></div>
    <div class="btns" style="grid-template-columns:1fr"><button class="btn primary" data-close>Nice</button></div></div>`, { cls: 'small' });
  sfx('coin');
}

// ---------------------------------------------------------------- GARAGE HUD
let hooks = {};
export function initGarageUi(h) {
  hooks = h;
  $('btn-shop').addEventListener('click', () => { sfx('click'); openShop(); });
  $('btn-inv').addEventListener('click', () => { sfx('click'); openInventory(); });
  $('btn-merge').addEventListener('click', () => { sfx('click'); openMerge(); });
  $('btn-help').addEventListener('click', () => { sfx('click'); openHelp(); });
  $('btn-codes').addEventListener('click', () => { sfx('click'); openCodes(); });
  $('btn-admin').addEventListener('click', () => { sfx('click'); openAdmin(); });
  refreshAdminBtn();
  $('btn-rotate').addEventListener('click', () => h.rotate());
  $('btn-clear').addEventListener('click', () => { if (state.build.length && confirm('Take every part off the car?')) h.clear(); });
  document.querySelectorAll('.side-btn.tool').forEach((b) => b.addEventListener('click', () => { sfx('click'); h.setTool(b.dataset.tool); }));
  const pb = $('paintbar');
  pb.innerHTML = `<button class="swatch none sel" data-paint="none" title="Original colour"></button>` + PAINTS.map((c) => `<button class="swatch" data-paint="${c}" style="background:${hex(c)}"></button>`).join('');
  pb.querySelectorAll('[data-paint]').forEach((b) => b.addEventListener('click', () => {
    pb.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('sel', x === b));
    h.setPaint(b.dataset.paint === 'none' ? null : +b.dataset.paint);
  }));
  setInterval(() => {
    if (openModal && $('restock')) {
      if (checkRestock()) { commit(); renderShop(); return; }
      $('restock').textContent = restockText();
    }
  }, 1000);
}

export function setToolUi(tool) {
  document.querySelectorAll('.side-btn.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  $('paintbar').hidden = tool !== 'paint';
  $('hint').textContent = tool === 'erase' ? 'Click a part to take it off · B to build again' : tool === 'paint' ? 'Pick a colour, then click frame, seats or wings' : 'WASD walk · click to place · B build · F remove · R rotates · E interact';
}

export function renderTopbar(spec) {
  $('bolts').textContent = fmt(state.bolts);
  $('best').textContent = `${fmt(state.best)} m`;
  const drive = $('btn-drive');
  drive.classList.toggle('blocked', !spec.canDrive);
}

export function renderHotbar(selected) {
  const ids = Object.keys(state.inventory).filter((id) => count(id) > 0 && ITEMS[id]);
  if (selected && ITEMS[selected] && !ids.includes(selected)) ids.push(selected);
  ids.sort((a, b) => CAT_ORDER.indexOf(ITEMS[a].cat) - CAT_ORDER.indexOf(ITEMS[b].cat) || ITEMS[a].price - ITEMS[b].price || (ITEMS[b].hp || 0) - (ITEMS[a].hp || 0));
  const el = $('hotbar');
  if (!ids.length) { el.innerHTML = '<div class="empty-hot">No spare parts. Open the Shop to buy more.</div>'; return []; }
  el.innerHTML = ids.map((id, i) => {
    const d = ITEMS[id];
    const r = d.cat === 'engine' ? rarityOf(d) : null;
    return `<button class="slot ${id === selected ? 'sel' : ''} ${count(id) ? '' : 'zero'}" data-id="${id}" title="${esc(d.name)}">
      ${i < 9 ? `<span class="kb">${i + 1}</span>` : ''}<span class="ct">${count(id)}</span><img src="${partIcon(id)}" alt="">
      <span class="nm" ${r ? `style="color:${r.color}"` : ''}>${esc(d.shortName || d.name)}</span></button>`;
  }).join('');
  el.querySelectorAll('.slot').forEach((b) => b.addEventListener('click', () => { sfx('click'); hooks.selectItem(b.dataset.id); }));
  const s = el.querySelector('.slot.sel');
  if (s) s.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return ids;
}

export function renderStats(spec) {
  const kmh = spec.topSpeed * 3.6;
  const range = spec.topSpeed * spec.runtime;
  const rows = [
    ['Parts', spec.parts.length],
    ['Mass', `${fmt(spec.mass)} kg`],
    ['Power', `${fmt(spec.hp)} hp`],
    ['Power / tonne', spec.mass ? `${(spec.hp / (spec.mass / 1000)).toFixed(0)} hp` : '–'],
    ['Top speed', kmh ? `~${fmt(kmh)} km/h` : '–'],
    ['Fuel', `${spec.fuelCap} L`],
    ['Burn time', spec.runtime ? `${fmt(spec.runtime)} s` : '–'],
    ['Flat range', range ? `~${fmt(range)} m` : '–'],
    ['Hull', fmt(spec.health)],
    ['Wheels', spec.wheels.length],
  ];
  if (spec.thrust) rows.push(['Boost', `${fmt(spec.thrust / 1000)} kN · ${(spec.boostImpulse / spec.thrust).toFixed(1)} s`]);
  if (spec.wingArea) rows.push(['Wing area', `${spec.wingArea} m²`]);
  $('stats').innerHTML = `<h3>Your car</h3>${rows.map(([a, b]) => `<div class="row"><span>${a}</span><b>${b}</b></div>`).join('')}
    ${spec.warnings.length ? `<div class="warn">${spec.warnings.map((w) => `<div>${esc(w)}</div>`).join('')}</div>` : '<div class="ok">Ready to roll</div>'}
    ${state.best ? `<div class="offline">Crew earns ${fmt(offlineRate())} bolts/hour while you’re away</div>` : ''}`;
}

export { modal, head, fmt, esc };
