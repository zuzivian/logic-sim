// Career mode: you found a chip company. Fictional customers post contracts
// (the campaign levels), you design and verify each chip, they pay you, and
// you spend the money in the tech shop on new part types, bigger dies and
// better test benches. Pure data and rules here; the UI lives in main.js.
// All company names are invented.
import { LEVELS } from './campaign.js';

export const START_PARTS = ['trace', 'switch', 'lamp', 'label', 'nand'];

// Grid area you may build in, centred on the contract's starter board.
export const DIES = [
  { name: 'Small die', w: 20, h: 14 },
  { name: 'Medium die', w: 32, h: 24 },
  { name: 'Large die', w: 48, h: 36 },
];

// Process nodes: the big progression tier. Each shrink makes every block
// cheaper to fabricate and smaller (so more fits on a die), and opens
// tougher, better-paying customers. Fictional node names.
export const NODES = [
  { name: 'SL-90', fab: 8, scale: 1 },
  { name: 'SL-45', fab: 4, scale: 1.25 },
  { name: 'SL-16', fab: 2, scale: 1.5 },
  { name: 'SL-7', fab: 1, scale: 2 },
];

export const SHOP = [
  { id: 'gates', name: 'Gate library', desc: 'NOT, AND and OR blocks. No more building everything from NAND.', parts: ['not', 'and', 'or'], cost: 250 },
  { id: 'xor', name: 'XOR and Spring', desc: 'An XOR block and an always-on power source.', parts: ['xor', 'source'], cost: 300 },
  { id: 'die-m', name: 'Medium die', desc: '32 × 24 cells of room. Adders need the space.', die: 1, cost: 350 },
  { id: 'bridge', name: 'Bridges', desc: 'Let two traces cross without joining.', parts: ['bridge'], cost: 250 },
  { id: 'bench-pro', name: 'Pro test bench', desc: 'See every test vector, plus area, latency and power, before you ship.', bench: 1, cost: 400 },
  { id: 'timing', name: 'Timing kit', desc: 'Delay lines and clocks.', parts: ['delay', 'clock'], cost: 550 },
  { id: 'memory', name: 'Memory cells', desc: 'SR latches and D flip-flops.', parts: ['latch', 'dff'], cost: 550 },
  { id: 'bus', name: 'Buses and displays', desc: 'Multi-bit buses, join and split taps, hex displays.', parts: ['bus', 'join', 'split', 'display'], cost: 900 },
  { id: 'bench-lab', name: 'Lab test bench', desc: 'Your design is re-verified live on every edit.', bench: 2, cost: 1400, requires: 'bench-pro' },
  { id: 'die-l', name: 'Large die', desc: '48 × 36 cells for the big designs.', die: 2, cost: 2000, requires: 'die-m' },
  { id: 'registers', name: 'Register blocks', desc: 'A whole bus captured on one clock edge, in a single block.', parts: ['reg'], cost: 1500 },
  { id: 'rom', name: 'ROM blocks', desc: '16 words you program yourself: a lookup table in one block.', parts: ['rom'], cost: 1400 },
  { id: 'crossings', name: 'Bus crossings', desc: 'A bus bridge (two buses cross) and a crossover (a trace crosses a bus): room to route a whole CPU.', parts: ['busbridge', 'xover'], cost: 1800, requires: 'bus' },
  { id: 'alu', name: 'ALU, Constant and Mux', desc: 'An 8-bit ALU (pass, add, subtract, and), constant drivers, bus multiplexers and a nibble splitter: the CPU kit.', parts: ['alu', 'const', 'mux', 'nib'], cost: 2600, requires: 'registers' },
  { id: 'ram', name: 'RAM blocks', desc: '16 words of read/write memory with the address decoder built in.', parts: ['ram'], cost: 2200, requires: 'registers' },
  { id: 'chips', name: 'Chip packaging', desc: 'Pins, and the Chip tool: a saved design with pins becomes one block, simulated as a unit. Also the 16 × 16 screen.', parts: ['pin', 'screen', 'chip'], cost: 3200, requires: 'ip' },
  { id: 'ip', name: 'IP library', desc: 'Save any design as a reusable IP block and stamp it into later chips.', ip: true, cost: 600 },
  { id: 'node-45', name: 'SL-45 process', desc: 'Half the fab cost per block, 25% more room per die, and the memory and timing customers.', node: 1, cost: 800 },
  { id: 'node-16', name: 'SL-16 process', desc: 'Fab cost down again, 50% more room per die, and the memory-block customers.', node: 2, cost: 3500, requires: 'node-45' },
  { id: 'node-7', name: 'SL-7 process', desc: 'The leading edge: fab cost of $1 a block, twice the room, and the graphics customers.', node: 3, cost: 8000, requires: 'node-16' },
];

export const CUSTOMERS = {
  lumen: { name: 'Lumen Toys', tag: 'blinky toys for small hands', color: '#ffb547' },
  orchard: { name: 'Orchard Robotics', tag: 'garden robots', color: '#6ff0c0' },
  quill: { name: 'Quill Calculators', tag: 'pocket arithmetic', color: '#8fb8ff' },
  harbor: { name: 'Harbor Signal Co.', tag: 'lights for ports and rails', color: '#ff8fa3' },
  nimbus: { name: 'Nimbus Audio', tag: 'pedals and synths', color: '#c49bff' },
  kestrel: { name: 'Kestrel Instruments', tag: 'lab gear and meters', color: '#7fe0ff' },
  ferrous: { name: 'Ferrous Motors', tag: 'dashboards and controllers', color: '#f2c46d' },
  orbit: { name: 'Orbit Arcade', tag: 'handheld game consoles', color: '#9be37a' },
  prism: { name: 'Prism Pixelworks', tag: 'graphics boards', color: '#ff9d5c' },
};

// One contract per campaign level: who orders it, what it needs from the
// shop, the order name, and the bonus targets (area = gates, latency = ticks,
// power = output flips over the hidden test run).
const ORDERS = {
  wire: ['lumen', [], 'Signal pass-through'],
  not: ['lumen', [], 'Inverter chip'],
  and: ['orchard', [], 'Two-key safety interlock'],
  or: ['orchard', [], 'Either-sensor wake-up'],
  'xor-build': ['quill', ['bridge', 'die-m'], 'Odd-one-out detector'],
  'not-without-not': ['quill', ['xor'], 'Inverter from parts'],
  'half-adder': ['quill', ['xor', 'bridge'], 'Half adder'],
  'full-adder': ['quill', ['bridge', 'die-m'], 'Full adder'],
  'adder-2': ['quill', ['bridge', 'die-m'], '2-bit adder'],
  blinker: ['lumen', ['timing'], 'Pattern blinker'],
  'latch-build': ['harbor', ['gates'], 'Hold-on latch'],
  edge: ['harbor', ['memory'], 'Edge detector'],
  register: ['kestrel', ['memory', 'die-m'], '4-bit register'],
  'show-number': ['kestrel', ['bus'], '7-seg driver'],
  'counter-display': ['kestrel', ['memory', 'bus', 'timing'], 'Counter on a display'],
  echo: ['nimbus', [], 'Echo delay'],
  pulse: ['nimbus', [], 'Pulse shaper'],
  'toggle-ff': ['harbor', ['memory'], 'Push-on, push-off'],
  presses: ['ferrous', ['memory'], 'Button press counter'],
  shift: ['ferrous', ['memory', 'die-m'], 'Shift register'],
  slots: ['kestrel', ['memory', 'bridge', 'die-m'], 'Two-slot memory'],
  hold: ['kestrel', ['memory', 'bus', 'die-m'], 'Sample and hold'],
  reverse: ['quill', ['bus', 'die-m'], 'Bit reverser'],
  traffic: ['harbor', ['memory', 'timing'], 'Traffic light controller'],
  updown: ['ferrous', ['memory', 'timing', 'bus', 'bridge', 'die-m'], 'Up/down counter'],
  lut: ['quill', ['rom'], 'Lookup-table ROM'],
  'bus-reg': ['ferrous', ['registers'], 'Bus register'],
  ram16: ['kestrel', ['ram'], 'Scratchpad RAM'],
  fifo2: ['nimbus', ['registers'], 'Audio FIFO buffer'],
  pc4: ['ferrous', ['registers', 'alu'], 'Program counter'],
  decoder: ['kestrel', ['rom'], 'LM-8 instruction decoder'],
  datapath: ['quill', ['registers', 'alu'], 'Accumulator datapath'],
  lanes4: ['prism', ['chips', 'ip', 'registers', 'alu', 'bus'], 'Four-lane SIMD array'],
  'shade-and': ['prism', ['alu', 'bus'], 'Bit-pattern shader'],
  'shade-sier': ['prism', ['alu', 'rom', 'bus'], 'Fractal shader'],
  cpu8: ['orbit', ['registers', 'alu', 'rom', 'ram', 'bus', 'crossings', 'bridge', 'die-l'], 'LM-8 game console CPU'],
};

// NAND is universal: anything made of NOT, AND, OR and XOR can be rebuilt
// from NANDs, so most contracts don't *need* the gate library; it makes
// small-area designs (and the area bonus) possible. The latch does ask for it:
// from NANDs alone its wires have to loop right round the board.
export const NAND_BUILDS = ['not', 'and', 'or', 'xor'];

// Power par (output flips) from the reference solutions; see the tests.
const POWER = {
  not: 2, and: 1, or: 1, 'xor-build': 6, 'half-adder': 3, 'full-adder': 12, 'latch-build': 20, edge: 2, register: 6,
  'show-number': 52, echo: 9, 'toggle-ff': 4, presses: 7, shift: 12, slots: 14, hold: 16, reverse: 78,
  lut: 41, 'bus-reg': 8, ram16: 49, fifo2: 18, pc4: 37, decoder: 51, datapath: 44, cpu8: 1228, lanes4: 62, 'shade-and': 1452, 'shade-sier': 1533,
};

export const basePay = (n) => Math.round((100 * 1.15 ** (n - 1)) / 10) * 10;

export const CONTRACTS = LEVELS.map((l) => {
  const [customer, orderNeeds, order] = ORDERS[l.id];
  // chapter 2 customers want the finer process
  // memory, CPU and GPU customers want ever finer processes
  const node = l.chapter === 2 ? 'node-45' : l.chapter >= 6 ? 'node-7' : l.chapter >= 3 ? 'node-16' : null;
  const needs = node ? [...orderNeeds, node] : orderNeeds;
  const base = basePay(l.number);
  const bonus = Math.round(base * 0.25 / 10) * 10;
  const targets = { area: l.par.gates };
  if (l.par.ticks) targets.latency = l.par.ticks;
  if (POWER[l.id] !== undefined) targets.power = POWER[l.id];
  return { id: l.id, number: l.number, level: l, customer, needs, order, base, bonus, targets };
});
export const contractById = (id) => CONTRACTS.find((c) => c.id === id);

// The smallest die a board fits in, with a cell of margin all round.
export function dieFor(bounds) {
  if (!bounds) return 0;
  const w = bounds.maxX - bounds.minX + 3, h = bounds.maxY - bounds.minY + 3;
  const i = DIES.findIndex((d) => d.w >= w && d.h >= h);
  return i < 0 ? DIES.length - 1 : i;
}

// The die rectangle for a starter board, in cells (inclusive).
export function dieRect(bounds, size, node = 0) {
  const k = NODES[node].scale;
  const d = { w: Math.round(DIES[size].w * k), h: Math.round(DIES[size].h * k) };
  const cx = bounds ? Math.floor((bounds.minX + bounds.maxX) / 2) : 0;
  const cy = bounds ? Math.floor((bounds.minY + bounds.maxY) / 2) : 0;
  const x0 = cx - Math.floor((d.w - 1) / 2), y0 = cy - Math.floor((d.h - 1) / 2);
  return { x0, y0, x1: x0 + d.w - 1, y1: y0 + d.h - 1 };
}

export function newCareer() {
  return {
    v: 1,
    company: '',
    founder: '',
    avatar: { hair: 0, hairColor: 1, glasses: 0, top: 2, skin: 2 },
    money: 0,
    earned: 0,
    owned: [], // shop item ids
    seen: [], // features and tools that have had their "new!" moment (reveal.js)
    guided: true, // the first contracts come with a guide
    ip: [], // saved IP blocks
    done: {}, // contract id -> { paid, metrics: {area, latency, power} }
  };
}

export const ownedParts = (c) => [...START_PARTS, ...SHOP.filter((s) => c.owned.includes(s.id)).flatMap((s) => s.parts || [])];
export const dieSize = (c) => Math.max(0, ...SHOP.filter((s) => c.owned.includes(s.id) && s.die).map((s) => s.die));
export const nodeLevel = (c) => Math.max(0, ...SHOP.filter((s) => c.owned.includes(s.id) && s.node).map((s) => s.node));
export const hasIP = (c) => c.owned.includes('ip');
export const benchLevel = (c) => Math.max(0, ...SHOP.filter((s) => c.owned.includes(s.id) && s.bench).map((s) => s.bench));

export const missing = (c, contract) => contract.needs.filter((id) => !c.owned.includes(id));
export const isOpen = (c, contract) => missing(c, contract).length === 0;

// The cheapest shop items that open another contract, in buying order
// (prerequisites first): { contract, items }. Null once nothing is locked.
export function nextUnlock(c) {
  let best = null;
  for (const k of CONTRACTS) {
    if (c.done[k.id] || isOpen(c, k)) continue;
    const items = [];
    const add = (id) => {
      const item = SHOP.find((s) => s.id === id);
      if (c.owned.includes(id) || items.includes(item)) return;
      if (item.requires) add(item.requires);
      items.push(item);
    };
    k.needs.forEach(add);
    const cost = items.reduce((t, s) => t + s.cost, 0);
    const rank = SHOP.indexOf(items[0]); // same price: the shop's order decides
    if (!best || cost < best.cost || (cost === best.cost && rank < best.rank)) best = { contract: k, items, cost, rank };
  }
  return best;
}

// The one item to buy next when there is no contract left to take.
export function nextBuy(c) {
  if (CONTRACTS.some((k) => !c.done[k.id] && isOpen(c, k))) return null;
  const u = nextUnlock(c);
  return u && { item: u.items[0], contract: u.contract };
}

// What an item costs you now. With no contract left to earn from, the next
// customer covers whatever you're short of, so nobody is ever stuck.
export function priceOf(c, item) {
  if (c.money >= item.cost) return item.cost;
  return nextBuy(c)?.item === item ? c.money : item.cost;
}

export function canBuy(c, item) {
  if (c.owned.includes(item.id)) return false;
  if (item.requires && !c.owned.includes(item.requires)) return false;
  return c.money >= priceOf(c, item);
}

export function buy(c, id) {
  const item = SHOP.find((s) => s.id === id);
  if (!item || !canBuy(c, item)) return false;
  c.money -= priceOf(c, item);
  c.owned.push(id);
  return true;
}

// Which bonus targets a result meets.
export function metricsFor(contract, { parts, ticks, power }) {
  const t = contract.targets;
  return {
    area: parts <= t.area,
    latency: t.latency === undefined ? undefined : ticks !== undefined && ticks <= t.latency,
    power: t.power === undefined ? undefined : power !== undefined && power <= t.power,
  };
}

export const valueOf = (contract, m) => contract.base + contract.bonus * ['area', 'latency', 'power'].filter((k) => m[k]).length;

// Fabricating the first production run costs per block, cheaper on finer nodes.
export const fabCost = (c, parts) => parts * NODES[nodeLevel(c)].fab;

// What a shipped contract really added to the balance.
export const netPaid = (d) => d.paid - (d.fab || 0);

// Ship a passing design: pays the base the first time (less the fab cost),
// and any newly met bonuses (each bonus is paid once). Returns what was paid now.
// done[id].paid is the full fee so far; what reached the balance is netPaid().
export function deliver(c, contract, result) {
  const m = metricsFor(contract, result);
  const prev = c.done[contract.id];
  const best = prev ? { ...prev.metrics } : {};
  for (const k of ['area', 'latency', 'power']) if (m[k]) best[k] = true;
  const total = valueOf(contract, best);
  const fab = prev ? 0 : Math.min(fabCost(c, result.parts || 0), Math.round(contract.base / 4));
  const paid = total - (prev ? prev.paid : 0) - fab;
  c.done[contract.id] = { paid: total, metrics: best, ...(fab || prev?.fab ? { fab: fab || prev.fab } : {}) };
  c.money += paid;
  c.earned += paid;
  return { paid, fab, metrics: m, first: !prev };
}

// IP blocks: your own designs, saved as cells relative to their top-left.
export const IP_SLOTS = 8;
export const IP_IO = ['switch', 'lamp', 'display', 'label'];
export function makeIP(name, grid, encode) {
  const cells = [...grid.cells].filter(([, c]) => !IP_IO.includes(c.type)).map(([k, c]) => [...k.split(',').map(Number), c]);
  if (!cells.length) return null;
  const x0 = Math.min(...cells.map((c) => c[0])), y0 = Math.min(...cells.map((c) => c[1]));
  return { name: String(name).slice(0, 40) || 'IP block', cells: cells.map(([x, y, c]) => [x - x0, y - y0, encode(c)]) };
}

// Save codes: base64url JSON, for moving a career between browsers.
export function exportCode(c) {
  const bytes = new TextEncoder().encode(JSON.stringify(c));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return 'SLC1.' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function importCode(code) {
  const m = /^SLC1\.([A-Za-z0-9_-]+)$/.exec(String(code).trim());
  if (!m) throw new Error('not a save code');
  const s = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
  const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (ch) => ch.charCodeAt(0))));
  return sanitize(c);
}

// Accept only the fields we know, with sane types.
export function sanitize(raw) {
  const c = newCareer();
  if (!raw || typeof raw !== 'object') return c;
  const str = (v, n = 40) => (typeof v === 'string' ? v.slice(0, n) : '');
  c.company = str(raw.company);
  c.founder = str(raw.founder);
  const a = raw.avatar || {};
  for (const [k, max] of [['hair', 4], ['hairColor', 4], ['glasses', 3], ['top', 4], ['skin', 6]]) {
    if (Number.isInteger(a[k]) && a[k] >= 0 && a[k] < max) c.avatar[k] = a[k];
  }
  c.money = Number.isFinite(raw.money) ? Math.max(0, Math.round(raw.money)) : 0;
  // saves from before the reveal pass have no `seen`; reveal.migrate fills it
  if (Array.isArray(raw.seen)) c.seen = raw.seen.filter((k) => typeof k === 'string').slice(0, 300);
  else delete c.seen;
  c.guided = raw.guided === undefined ? !Array.isArray(raw.seen) && !raw.done ? true : false : !!raw.guided;
  c.earned = Number.isFinite(raw.earned) ? Math.max(0, Math.round(raw.earned)) : c.money;
  c.owned = Array.isArray(raw.owned) ? raw.owned.filter((id) => SHOP.some((s) => s.id === id)) : [];
  if (Array.isArray(raw.ip)) {
    c.ip = raw.ip.slice(0, IP_SLOTS).filter((b) => b && Array.isArray(b.cells)).map((b) => ({
      name: str(b.name) || 'IP block',
      cells: b.cells.filter((e) => Array.isArray(e) && Number.isInteger(e[0]) && Number.isInteger(e[1]) && e[0] >= 0 && e[1] >= 0 && e[0] < 64 && e[1] < 64 && typeof e[2] === 'string').slice(0, 2000),
    }));
  }
  if (raw.done && typeof raw.done === 'object') {
    for (const [id, d] of Object.entries(raw.done)) {
      if (!contractById(id) || !d || typeof d !== 'object') continue;
      const metrics = {};
      for (const k of ['area', 'latency', 'power']) if (d.metrics && d.metrics[k] === true) metrics[k] = true;
      c.done[id] = { paid: Number.isFinite(d.paid) ? d.paid : 0, metrics, ...(Number.isFinite(d.fab) && d.fab > 0 ? { fab: d.fab } : {}) };
    }
  }
  return c;
}
