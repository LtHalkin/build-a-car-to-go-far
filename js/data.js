// All part, engine and crate definitions for Buildcar.
// Weight units are converted to kg with KG_PER_UNIT.

export const KG_PER_UNIT = 25;
export const RESTOCK_MS = 5 * 60 * 1000;

export const RARITIES = [
  { id: 'common', name: 'Common', color: '#b9c2cf', mult: 1.0, eff: 1.0 },
  { id: 'uncommon', name: 'Uncommon', color: '#62d26f', mult: 1.3, eff: 0.93 },
  { id: 'rare', name: 'Rare', color: '#4fa9ff', mult: 1.7, eff: 0.86 },
  { id: 'epic', name: 'Epic', color: '#bf73ff', mult: 2.2, eff: 0.78 },
  { id: 'legendary', name: 'Legendary', color: '#ffb224', mult: 3.0, eff: 0.7 },
];
export const RARITY_INDEX = Object.fromEntries(RARITIES.map((r, i) => [r.id, i]));

export const ENGINE_TYPES = [
  { id: 'mower', name: 'Mower Motor', hp: 8, w: 3, health: 50, color: 0xd9472b },
  { id: 'twin', name: 'Scooter Twin', hp: 18, w: 4, health: 70, color: 0x2b9fd9 },
  { id: 'four', name: 'Inline Four', hp: 45, w: 8, health: 110, color: 0x4a5668 },
  { id: 'boxer', name: 'Boxer Six', hp: 110, w: 12, health: 160, color: 0x6a4aa0 },
  { id: 'v8', name: 'Big V8', hp: 260, w: 18, health: 220, color: 0xa32424 },
  { id: 'v12', name: 'Turbo V12', hp: 600, w: 24, health: 300, color: 0x1f7a55 },
  { id: 'rotor', name: 'Rotor Jet', hp: 1400, w: 20, health: 360, color: 0x22252b },
];

const MATERIALS = [
  { id: 'pine', name: 'Pine', w: 1, hp: 40, price: 4, color: 0xd29a5c, tex: 'wood' },
  { id: 'iron', name: 'Scrap Iron', w: 3, hp: 130, price: 14, color: 0x7b6f68, tex: 'rust' },
  { id: 'alu', name: 'Aluminium', w: 1.4, hp: 160, price: 55, color: 0xcfd6de, tex: 'metal' },
  { id: 'carbon', name: 'Carbon', w: 0.7, hp: 220, price: 380, color: 0x34383f, tex: 'carbon' },
];
const SHAPES = [
  { id: 'cube', name: 'Block', w: 1, hp: 1, price: 1 },
  { id: 'slab', name: 'Slab', w: 0.5, hp: 0.6, price: 0.7 },
  { id: 'wedge', name: 'Nose Wedge', w: 0.6, hp: 0.7, price: 1.2 },
];

export const ITEMS = {};
const add = (def) => (ITEMS[def.id] = def);

for (const m of MATERIALS) {
  for (const s of SHAPES) {
    add({
      id: `${m.id}_${s.id}`, cat: 'frame', group: m.name, name: `${m.name} ${s.name}`,
      shape: s.id, mat: m.id, tex: m.tex, color: m.color,
      weight: +(m.w * s.w).toFixed(2), hp: Math.round(m.hp * s.hp),
      price: Math.max(2, Math.round(m.price * s.price)), paintable: true,
    });
  }
}

[
  ['caster', 'Caster Wheel', 0.4, 0.85, 0.8, 1, 30, 15, 0xc9ced6],
  ['street', 'Street Tyre', 0.5, 1.0, 0.8, 1.5, 50, 80, 0xe8e8e8],
  ['dune', 'Dune Paddle', 0.62, 0.95, 1.05, 2, 80, 450, 0xf2a23a],
  ['knobby', 'Knobby Tyre', 0.75, 1.1, 1.15, 2.6, 120, 1800, 0x7cc94a],
  ['slick', 'Racing Slick', 0.55, 1.4, 0.65, 1.6, 90, 7000, 0xe8463a],
  ['monster', 'Monster Tyre', 1.1, 1.2, 1.25, 5, 300, 20000, 0xffd23f],
].forEach(([id, name, r, grip, offroad, weight, hp, price, hub]) =>
  add({ id, cat: 'wheel', group: 'Wheels', name, r, grip, offroad, weight, hp, price, hub }));

[
  ['can', 'Jerry Can', 6, 1.2, 40, 25, 0xd8352a],
  ['tank', 'Fuel Tank', 20, 3.5, 70, 220, 0x5b7fb0],
  ['drum', 'Oil Drum', 60, 8, 110, 1400, 0x2e8a6a],
  ['bigtank', 'Tanker Cell', 180, 18, 180, 9000, 0xe0b33a],
  ['hydro', 'Hydrogen Pod', 600, 10, 220, 40000, 0x39d0d8],
].forEach(([id, name, cap, weight, hp, price, color]) =>
  add({ id, cat: 'fuel', group: 'Fuel', name, cap, weight, hp, price, color }));

[
  ['bench', 'Bench Seat', 2, 60, 30, 0x8a5a3a],
  ['bucket', 'Racing Bucket', 1.2, 90, 900, 0xe8463a],
  ['cage', 'Roll Cage Seat', 6, 450, 12000, 0xf0c419],
].forEach(([id, name, weight, hp, price, color]) =>
  add({ id, cat: 'seat', group: 'Seats', name, weight, hp, price, color, paintable: true }));

[
  ['bottle', 'Bottle Rocket', 2500, 2.5, 1, 30, 700, 0xe8463a],
  ['sled', 'Sled Rocket', 9000, 4, 3, 80, 7500, 0x3a7be8],
  ['after', 'Afterburner', 30000, 6, 6, 160, 35000, 0x9a9fa8],
].forEach(([id, name, thrust, burn, weight, hp, price, color]) =>
  add({ id, cat: 'booster', group: 'Boosters', name, thrust, burn, weight, hp, price, color }));

[
  ['kite', 'Kite Wing', 2, 0.8, 30, 1500, 0xf3e9d2],
  ['glider', 'Glider Wing', 4, 1.2, 60, 12000, 0x5ad1c4],
].forEach(([id, name, area, weight, hp, price, color]) =>
  add({ id, cat: 'wing', group: 'Wings', name, area, weight, hp, price, color, paintable: true }));

for (const t of ENGINE_TYPES) {
  for (const r of RARITIES) {
    const hp = Math.round(t.hp * r.mult);
    add({
      id: `eng_${t.id}_${r.id}`, cat: 'engine', group: 'Engines', type: t.id, rarity: r.id,
      name: `${r.name} ${t.name}`, shortName: t.name, hp,
      fuelUse: +(0.035 * Math.pow(t.hp * r.mult, 0.6) * r.eff).toFixed(3),
      weight: t.w, health: t.health, color: t.color, price: 0,
    });
  }
}
// Engines use `hp` for horsepower, so every item's durability lives in `dur`.
for (const def of Object.values(ITEMS)) def.dur = def.cat === 'engine' ? def.health : def.hp;

export const engineId = (type, rarity) => `eng_${type}_${rarity}`;

export const CRATES = [
  {
    id: 'rusty', name: 'Rusty Crate', price: 120, stock: 10, color: 0xb0703a,
    odds: [['mower', 'common', 60], ['mower', 'uncommon', 25], ['twin', 'common', 12], ['mower', 'rare', 3]],
  },
  {
    id: 'workshop', name: 'Workshop Crate', price: 900, stock: 6, color: 0x3f8fd0,
    odds: [['twin', 'common', 45], ['twin', 'uncommon', 25], ['mower', 'rare', 10], ['four', 'common', 15], ['twin', 'rare', 4], ['mower', 'epic', 1]],
  },
  {
    id: 'tuner', name: 'Tuner Crate', price: 6500, stock: 4, color: 0x52b45a,
    odds: [['four', 'common', 45], ['four', 'uncommon', 28], ['twin', 'epic', 8], ['boxer', 'common', 14], ['four', 'rare', 5]],
  },
  {
    id: 'pro', name: 'Pro Crate', price: 40000, stock: 3, color: 0x8a55d0,
    odds: [['boxer', 'common', 45], ['boxer', 'uncommon', 28], ['four', 'epic', 10], ['v8', 'common', 12], ['boxer', 'rare', 5]],
  },
  {
    id: 'racing', name: 'Racing Crate', price: 120000, stock: 2, color: 0xd03a3a,
    odds: [['v8', 'common', 45], ['v8', 'uncommon', 28], ['boxer', 'epic', 10], ['v12', 'common', 12], ['v8', 'rare', 5]],
  },
  {
    id: 'legend', name: 'Legend Crate', price: 600000, stock: 1, color: 0xe8a81a,
    odds: [['v12', 'common', 45], ['v12', 'uncommon', 25], ['v8', 'epic', 12], ['rotor', 'common', 12], ['v12', 'rare', 5], ['rotor', 'uncommon', 1]],
  },
];

export function rollCrate(crate, rnd = Math.random) {
  const total = crate.odds.reduce((s, o) => s + o[2], 0);
  let x = rnd() * total;
  for (const [type, rarity, w] of crate.odds) {
    x -= w;
    if (x <= 0) return engineId(type, rarity);
  }
  const last = crate.odds[crate.odds.length - 1];
  return engineId(last[0], last[1]);
}

export const SHOP_TABS = [
  { id: 'crates', name: 'Engine Crates' },
  { id: 'frame', name: 'Frame', cats: ['frame'] },
  { id: 'wheel', name: 'Wheels', cats: ['wheel'] },
  { id: 'fuel', name: 'Fuel', cats: ['fuel'] },
  { id: 'extras', name: 'Seats & Extras', cats: ['seat', 'booster', 'wing'] },
];

export const PAINTS = [
  0xd29a5c, 0x7b6f68, 0xcfd6de, 0x34383f, 0xf4efe6, 0x1d1f24,
  0xe8463a, 0xff7a1a, 0xffd23f, 0x7cc94a, 0x2ec4b6, 0x3a7be8,
  0x7a4ae0, 0xe04aa8, 0x8a5a3a, 0x9fd8ff,
];

// Bolts earned for a run of `d` metres.
export const earningsFor = (d) => Math.floor(0.3 * d + (d * d) / 4000);
