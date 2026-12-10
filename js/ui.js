import { ITEMS, CRATES, SHOP_TABS, RARITIES, RARITY_INDEX, PAINTS, ENGINE_TYPES, rollCrate } from './data.js';
import { state, count, addItem, removeItem, spend, commit, checkRestock, nextRarity, offlineRate, resetSave } from './state.js';
import { partIcon, crateIcon } from './models.js';
import { sfx } from './audio.js';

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

function statsFor(d) {
  const s = [];
  if (d.cat === 'engine') s.push([fmt(d.hp), 'horsepower'], [`${d.fuelUse}`, 'L / sec'], [d.weight, 'weight']);
  else if (d.cat === 'wheel') s.push([d.grip.toFixed(2), 'road grip'], [d.offroad.toFixed(2), 'sand grip'], [`${(d.r * 2).toFixed(1)}m`, 'diameter']);
  else if (d.cat === 'fuel') s.push([`${d.cap} L`, 'capacity'], [d.weight, 'weight'], [d.dur, 'durability']);
  else if (d.cat === 'booster') s.push([`${fmt(d.thrust / 1000)} kN`, 'thrust'], [`${d.burn}s`, 'burn'], [d.weight, 'weight']);
  else if (d.cat === 'wing') s.push([`${d.area} m²`, 'lift area'], [d.weight, 'weight'], [d.dur, 'durability']);
  else s.push([count(d.id), 'owned'], [d.weight, 'weight'], [d.dur, 'durability']);
  if (d.cat !== 'frame' && d.cat !== 'seat') s.push([count(d.id), 'owned']);
  return `<div class="statgrid">${s.slice(0, 6).map(([b, l]) => `<div><b>${b}</b><span>${l}</span></div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- SHOP
let shopTab = 'crates';
let shopSel = null;
let shopQty = 1;
export function openShop(tab) {
  if (tab) shopTab = tab;
  renderShop();
}
function renderShop() {
  checkRestock();
  const tabs = SHOP_TABS.map((t) => `<button class="tab ${t.id === shopTab ? 'on' : ''}" data-tab="${t.id}">${t.name}</button>`).join('');
  let grid = '';
  if (shopTab === 'crates') {
    if (!shopSel || !CRATES.find((c) => c.id === shopSel)) shopSel = CRATES[0].id;
    const left = Math.max(0, state.restockAt - Date.now());
    grid += `<h4>Engine crates <span class="restock" id="restock">Restock ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}</span></h4><div class="cards">`;
    for (const c of CRATES) {
      const stock = state.crates[c.id];
      grid += `<button class="card ${c.id === shopSel ? 'sel' : ''} ${state.bolts < c.price ? 'cant' : ''}" data-sel="${c.id}">
        <img src="${crateIcon(c)}" alt=""><div class="nm">${c.name}</div>
        <div class="foot"><span class="price"><i class="bolt-ico"></i>${fmt(c.price)}</span><span class="sub ${stock ? '' : 'stock-out'}">${stock} left</span></div></button>`;
    }
    grid += '</div><p class="note">Crates contain one random engine. Stock refills every 5 minutes. Got three of the same engine? Merge them into a rarer one.</p>';
  } else {
    const t = SHOP_TABS.find((x) => x.id === shopTab);
    const items = Object.values(ITEMS).filter((d) => t.cats.includes(d.cat));
    if (!shopSel || !ITEMS[shopSel] || !t.cats.includes(ITEMS[shopSel].cat)) shopSel = items[0].id;
    const groups = [...new Set(items.map((d) => d.group))];
    for (const g of groups) {
      grid += `<h4>${g}</h4><div class="cards">`;
      for (const d of items.filter((x) => x.group === g)) {
        grid += `<button class="card ${d.id === shopSel ? 'sel' : ''} ${state.bolts < d.price ? 'cant' : ''}" data-sel="${d.id}">
          ${count(d.id) ? `<span class="owned">×${count(d.id)}</span>` : ''}
          <img src="${partIcon(d.id)}" alt=""><div class="nm">${d.name}</div>
          <div class="foot"><span class="price"><i class="bolt-ico"></i>${fmt(d.price)}</span></div></button>`;
      }
      grid += '</div>';
    }
  }
  const bd = modal(`${head('Shop')}<div class="tabs">${tabs}</div><div class="mbody"><div class="grid-scroll" id="shop-grid">${grid}</div><div class="detail" id="shop-detail"></div></div>`);
  bd.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { shopTab = b.dataset.tab; shopSel = null; shopQty = 1; sfx('click'); renderShop(); }));
  bd.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => {
    shopSel = b.dataset.sel; shopQty = 1; sfx('click');
    bd.querySelectorAll('[data-sel]').forEach((x) => x.classList.toggle('sel', x === b));
    renderDetail();
  }));
  const gridEl = $('shop-grid');
  if (renderShop._scroll && renderShop._tab === shopTab) gridEl.scrollTop = renderShop._scroll;
  gridEl.addEventListener('scroll', () => { renderShop._scroll = gridEl.scrollTop; renderShop._tab = shopTab; });
  renderDetail();
}

function maxAffordable(price, cap = 999) {
  return Math.max(1, Math.min(cap, Math.floor(state.bolts / Math.max(1, price))));
}

function renderDetail() {
  const el = $('shop-detail');
  if (!el) return;
  if (shopTab === 'crates') {
    const c = CRATES.find((x) => x.id === shopSel);
    const stock = state.crates[c.id];
    const total = c.odds.reduce((s, o) => s + o[2], 0);
    const odds = c.odds.map(([t, r, w]) => {
      const rr = RARITIES[RARITY_INDEX[r]];
      const tt = ENGINE_TYPES.find((x) => x.id === t);
      return `<div><span style="color:${rr.color}">${rr.name} ${tt.name}</span><b>${((w / total) * 100).toFixed(w / total < 0.02 ? 1 : 0)}%</b></div>`;
    }).join('');
    const qOpts = [1, 3, 5];
    const maxQ = Math.min(stock, Math.floor(state.bolts / c.price));
    if (shopQty === 'max') shopQty = Math.max(1, maxQ);
    const q = Math.max(1, Math.min(shopQty, Math.max(1, stock)));
    const canBuy = stock >= q && state.bolts >= c.price * q && stock > 0;
    el.innerHTML = `<img src="${crateIcon(c)}" alt=""><h3>${c.name}</h3><div class="cat">Engine crate · ${stock} in stock</div>
      <div class="odds">${odds}</div>
      <div class="qty">${qOpts.map((n) => `<button data-q="${n}" class="${q === n ? 'on' : ''}">×${n}</button>`).join('')}<button data-q="max">Max</button></div>
      <div class="qty-show">${q}</div>
      <button class="buy" id="buy" ${canBuy ? '' : 'disabled'}>${stock ? `Open ${q}` : 'Sold out'} <i class="bolt-ico"></i>${fmt(c.price * q)}</button>`;
    el.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => { shopQty = b.dataset.q === 'max' ? Math.max(1, maxQ) : +b.dataset.q; renderDetail(); }));
    $('buy').addEventListener('click', () => buyCrate(c, q));
    return;
  }
  const d = ITEMS[shopSel];
  if (shopQty === 'max') shopQty = maxAffordable(d.price);
  const q = shopQty;
  const can = state.bolts >= d.price * q;
  el.innerHTML = `<img src="${partIcon(d.id)}" alt=""><h3>${esc(d.name)}</h3><div class="cat">${d.group} · ${CAT_NAME[d.cat]}</div>
    ${statsFor(d)}
    <div class="qty">${[1, 10, 100].map((n) => `<button data-q="${n}" class="${q === n ? 'on' : ''}">×${n}</button>`).join('')}<button data-q="max">Max</button></div>
    <div class="qty-show">${q}</div>
    <button class="buy" id="buy" ${can ? '' : 'disabled'}>Buy ${q} <i class="bolt-ico"></i>${fmt(d.price * q)}</button>`;
  el.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => { shopQty = b.dataset.q === 'max' ? maxAffordable(d.price) : +b.dataset.q; sfx('click'); renderDetail(); }));
  $('buy').addEventListener('click', () => {
    if (!spend(d.price * q)) { sfx('error'); toast('Not enough bolts'); return; }
    addItem(d.id, q);
    commit();
    sfx('buy');
    toast(`Bought ${q} × ${d.name}`, true);
    renderShop();
  });
}

function buyCrate(c, q) {
  checkRestock();
  if (state.crates[c.id] < q) { toast('Not enough stock'); sfx('error'); return; }
  if (!spend(c.price * q)) { toast('Not enough bolts'); sfx('error'); return; }
  state.crates[c.id] -= q;
  const got = [];
  for (let i = 0; i < q; i++) { const id = rollCrate(c); addItem(id, 1); got.push(id); }
  commit();
  showReveal(c, got);
}

function showReveal(c, got) {
  const best = Math.max(...got.map((id) => RARITY_INDEX[ITEMS[id].rarity]));
  sfx(best >= 3 ? 'legendary' : 'reveal');
  const items = got.map((id, i) => {
    const d = ITEMS[id];
    const r = rarityOf(d);
    return `<div class="ritem" style="--c:${r.color};animation-delay:${i * 0.15}s"><img src="${partIcon(id)}" alt=""><div class="rar">${r.name}</div><div class="nm">${d.shortName}</div><div class="note">${d.hp} hp</div></div>`;
  }).join('');
  const bd = modal(`${head(c.name)}<div class="reveal"><div class="items">${items}</div>
    <div style="display:flex;gap:10px"><button class="btn" id="rv-shop">Back to shop</button><button class="btn primary" id="rv-done">Go build</button></div></div>`, { cls: 'small' });
  bd.querySelector('.modal').style.width = got.length > 2 ? 'min(760px, calc(100vw - 24px))' : '';
  $('rv-shop').addEventListener('click', () => renderShop());
  $('rv-done').addEventListener('click', () => { closeModal(); hooks.selectItem(got[0]); });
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
export function showResults(r, { newBest, onGarage, onAgain }) {
  const bd = modal(`<div class="results">
    <div class="reason">${esc(r.reason)}</div>
    <div class="big">${fmt(r.distance)} m</div>
    ${newBest ? '<div class="newbest">NEW BEST!</div>' : `<div class="note">Best: ${fmt(state.best)} m</div>`}
    <div class="earned"><i class="bolt-ico"></i>Earned <b>${fmt(r.earned)}</b></div>
    <div class="sub"><span>Top speed <b>${fmt(r.maxSpeed * 3.6)} km/h</b></span><span>Longest jump <b>${r.bestAir.toFixed(1)}s</b></span></div>
    <div class="btns"><button class="btn" id="res-garage">Back to garage</button><button class="btn primary" id="res-again">Drive again</button></div>
  </div>`, { cls: 'small', dismiss: false });
  void bd;
  $('res-garage').addEventListener('click', () => { closeModal(); onGarage(); });
  $('res-again').addEventListener('click', () => { closeModal(); onAgain(); });
  sfx('coin');
}

export function openHelp() {
  modal(`${head('How to play')}<div class="help">
    <ol>
      <li><b>Build.</b> Pick a part in the hotbar and click the lift to bolt it on. Parts must touch each other, starting from the seat. Right-click or use <b>Remove</b> to take parts off.</li>
      <li><b>Every car needs</b> a seat, an engine, fuel and wheels. Wheels ahead of the centre of the car steer.</li>
      <li><b>Drive.</b> <kbd>W</kbd> gas, <kbd>S</kbd> brake / reverse, <kbd>A</kbd><kbd>D</kbd> steer, <kbd>Shift</kbd> fire boosters, <kbd>R</kbd> flip back over. The run ends when the tank is dry, the hull is wrecked or you flip for good.</li>
      <li><b>Earn bolts</b> for every metre. Longer runs pay more per metre.</li>
      <li><b>Upgrade.</b> Buy frame, wheels, fuel and boosters in the Shop. Engines come from crates; merge three of a kind into a rarer, stronger one.</li>
      <li><b>Ramps</b> appear on the road every few hundred metres. Wings turn jumps into glides.</li>
      <li>Your garage crew earns bolts while you’re away, based on your best distance (${fmt(offlineRate())} / hour right now).</li>
    </ol>
    <p class="note">Progress saves in this browser. <button class="btn" id="reset-save" style="padding:4px 10px;margin-left:6px">Reset save</button></p>
  </div>`, { cls: 'small' });
  $('reset-save').addEventListener('click', () => { if (confirm('Erase all progress and start over?')) resetSave(); });
}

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
      const left = Math.max(0, state.restockAt - Date.now());
      $('restock').textContent = `Restock ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    }
  }, 1000);
}

export function setToolUi(tool) {
  document.querySelectorAll('.side-btn.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  $('paintbar').hidden = tool !== 'paint';
  $('hint').textContent = tool === 'erase' ? 'Click a part to take it off' : tool === 'paint' ? 'Pick a colour, then click frame, seats or wings' : 'Click to place · right-click to remove · drag to orbit · R rotates';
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
