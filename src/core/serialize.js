// Board <-> plain data <-> compact share string.
//
// Board data: { v: 1, cells: [[x, y, code], ...], meta? }
// Cell codes are short strings so share links stay small:
//   t<m> trace   u<m> bus   m = the sides it connects on, one hex digit
//                (bit 0 E, 1 S, 2 W, 3 N); left out = every side it touches
//   b bridge   s spring   l lamp
//   g0 / g1   toggle off / on
//   n<d> a<d> o<d> x<d>   NOT / AND / OR / XOR facing d (0 E, 1 S, 2 W, 3 N)
//   q<d> f<d>             SR latch / D flip-flop facing d
//   7  7-segment display
//   i<d>.<k> / y<d>.<k>   join / split facing d, bus bit k
//   d<d>.<n>  delay facing d, n ticks
//   c<p>      clock with period p
//   L<align>:<text>   label (align: '' left, 'c' centre)
//
// Share string: '1' + base64url(deflate-raw(JSON)), or '0' + base64url(JSON)
// when the runtime has no CompressionStream.
import { Grid } from './grid.js';
import { parseKey } from './grid.js';
import { TYPES, DELAY_MAX, PERIOD_MIN, PERIOD_MAX, BUS_BITS, RAM_WORDS, clampInt } from './engine.js';

const GATE_CODE = { not: 'n', and: 'a', or: 'o', xor: 'x', nand: 'k', latch: 'q', dff: 'f' };
const CODE_GATE = { n: 'not', a: 'and', o: 'or', x: 'xor', k: 'nand', q: 'latch', f: 'dff' };

// ROM contents as 32 hex digits (16 bytes), and back.
export const romHex = (data) => Array.from({ length: RAM_WORDS }, (_, i) => ((Array.isArray(data) ? data[i] : 0) & 255).toString(16).padStart(2, '0')).join('');
export const romBytes = (hex) => Array.from({ length: RAM_WORDS }, (_, i) => parseInt(String(hex).slice(i * 2, i * 2 + 2), 16) & 255 || 0);

// Chips carry their whole design: base64url JSON of { id, name, depth,
// stateful, cells: [[x, y, code]] }.
const b64 = (s) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0)));
export function encodeChip(ip) {
  return b64(JSON.stringify({ id: ip.id, name: ip.name, depth: ip.depth, stateful: !!ip.stateful, cells: ip.cells.map(([x, y, c]) => [x, y, encodeCell(c)]) }));
}
export function decodeChip(text) {
  try {
    const raw = JSON.parse(unb64(text));
    if (!raw || !Array.isArray(raw.cells)) return null;
    const cells = raw.cells
      .filter((e) => Array.isArray(e) && Number.isInteger(e[0]) && Number.isInteger(e[1]))
      .slice(0, 4000)
      .map(([x, y, code]) => [x, y, decodeCell(code)])
      .filter(([, , c]) => c && c.type !== 'chip'); // one level of nesting
    return { id: String(raw.id || '').slice(0, 64), name: String(raw.name || 'Chip').slice(0, 40), depth: clampInt(raw.depth ?? 8, 1, 64), stateful: !!raw.stateful, cells };
  } catch {
    return null;
  }
}

const maskCode = (c) => (c.mask === undefined ? '' : (c.mask & 15).toString(16));
const withMask = (cell, m) => (/^[0-9a-f]$/.test(m) ? { ...cell, mask: parseInt(m, 16) } : cell);

export function encodeCell(c) {
  switch (c.type) {
    case 'trace': return `t${maskCode(c)}`;
    case 'bridge': return 'b';
    case 'busbridge': return 'B';
    case 'xover': return `X${c.dir & 3}`;
    case 'source': return 's';
    case 'lamp': return 'l';
    case 'switch': return c.on ? 'g1' : 'g0';
    case 'delay': return `d${c.dir & 3}.${c.delay ?? 2}`;
    case 'bus': return `u${maskCode(c)}`;
    case 'display': return '7';
    case 'join': return `i${c.dir & 3}.${c.bit ?? 0}`;
    case 'split': return `y${c.dir & 3}.${c.bit ?? 0}`;
    case 'clock': return `c${c.period ?? 8}`;
    case 'label': return `L${c.align === 'center' ? 'c' : ''}:${c.text ?? ''}`;
    case 'reg': return `e${c.dir & 3}`;
    case 'alu': return `A${c.dir & 3}`;
    case 'pin': return `I${{ front: 'f', back: 'b', left: 'l', right: 'r' }[c.side] || 'b'}${c.bus ? 'u' : ''}`;
    case 'screen': return `V${c.dir & 3}`;
    case 'chip': return `P${c.dir & 3}.${encodeChip(c.ip)}`;
    case 'nib': return `H${c.dir & 3}`;
    case 'mux': return `M${c.dir & 3}`;
    case 'const': return `K${clampInt(c.value ?? 0, 0, 255)}`;
    case 'ram': return `m${c.dir & 3}`;
    case 'rom': return `r${c.dir & 3}.${romHex(c.data)}`;
    default:
      if (GATE_CODE[c.type]) return `${GATE_CODE[c.type]}${c.dir & 3}`;
      throw new Error(`cannot encode cell type ${c.type}`);
  }
}

// Returns a cell, or null for anything unrecognised (so a bad or newer link
// degrades instead of crashing).
export function decodeCell(code) {
  if (typeof code !== 'string' || !code) return null;
  const head = code[0];
  const rest = code.slice(1);
  const dir = () => clampInt(rest[0] ?? 0, 0, 3);
  switch (head) {
    case 't': return withMask({ type: 'trace' }, rest);
    case 'b': return { type: 'bridge' };
    case 'B': return { type: 'busbridge' };
    case 'X': return { type: 'xover', dir: dir() };
    case 's': return { type: 'source' };
    case 'l': return { type: 'lamp' };
    case 'g': return { type: 'switch', on: rest === '1' };
    case 'd': return { type: 'delay', dir: dir(), delay: clampInt(rest.split('.')[1] ?? 2, 1, DELAY_MAX) };
    case 'u': return withMask({ type: 'bus' }, rest);
    case '7': return { type: 'display' };
    case 'i':
    case 'y':
      return { type: head === 'i' ? 'join' : 'split', dir: dir(), bit: clampInt(rest.split('.')[1] ?? 0, 0, BUS_BITS - 1) };
    case 'c': return { type: 'clock', period: clampInt(rest || 8, PERIOD_MIN, PERIOD_MAX) };
    case 'e': return { type: 'reg', dir: dir() };
    case 'A': return { type: 'alu', dir: dir() };
    case 'I': return { type: 'pin', side: { f: 'front', b: 'back', l: 'left', r: 'right' }[rest[0]] || 'back', bus: rest[1] === 'u' };
    case 'V': return { type: 'screen', dir: dir() };
    case 'P': {
      const ip = decodeChip(rest.slice(2));
      return ip ? { type: 'chip', dir: dir(), ip } : null;
    }
    case 'H': return { type: 'nib', dir: dir() };
    case 'M': return { type: 'mux', dir: dir() };
    case 'K': return { type: 'const', value: clampInt(rest || 0, 0, 255) };
    case 'm': return { type: 'ram', dir: dir() };
    case 'r': return { type: 'rom', dir: dir(), data: romBytes(rest.split('.')[1] || '') };
    case 'L': {
      const i = rest.indexOf(':');
      if (i < 0) return null;
      const cell = { type: 'label', text: rest.slice(i + 1).slice(0, 200) };
      if (rest.slice(0, i) === 'c') cell.align = 'center';
      return cell;
    }
    default:
      if (CODE_GATE[head]) return { type: CODE_GATE[head], dir: dir() };
      return null;
  }
}

// `extra` may carry { state, sim }: live part state from
// engine.snapshotState() and simulation settings ({ tps }).
export function boardToData(grid, meta, extra = {}) {
  const cells = [];
  for (const [k, c] of grid.cells) {
    const [x, y] = parseKey(k);
    cells.push([x, y, encodeCell(c)]);
  }
  cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const data = { v: 1, cells };
  if (meta && Object.keys(meta).length) data.meta = meta;
  if (extra.state && extra.state.length) data.state = extra.state;
  if (extra.sim) data.sim = extra.sim;
  return data;
}

const MAX_CELLS = 50000;

export function dataToBoard(data, grid = new Grid()) {
  if (!data || data.v !== 1 || !Array.isArray(data.cells)) throw new Error('not a Sparkloom board');
  grid.clear();
  for (const entry of data.cells.slice(0, MAX_CELLS)) {
    if (!Array.isArray(entry)) continue;
    const [x, y, code] = entry;
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    const cell = decodeCell(code);
    if (cell && TYPES[cell.type]) grid.set(x, y, cell);
  }
  const sim = {};
  if (data.sim && Number.isFinite(data.sim.tps)) sim.tps = clampInt(data.sim.tps, 1, 20);
  return {
    grid,
    meta: sanitizeMeta(data.meta),
    state: Array.isArray(data.state) ? data.state.slice(0, MAX_CELLS) : [],
    sim,
  };
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const out = {};
  if (typeof meta.title === 'string') out.title = meta.title.slice(0, 100);
  if (typeof meta.challenge === 'string') out.challenge = meta.challenge.slice(0, 40);
  // A player-made level rides along; custom.js validates it before use.
  if (meta.custom && typeof meta.custom === 'object' && JSON.stringify(meta.custom).length < 200000) out.custom = meta.custom;
  if (Array.isArray(meta.readouts)) {
    out.readouts = meta.readouts
      .filter((r) => r && Array.isArray(r.cells))
      .slice(0, 8)
      .map((r) => ({
        label: String(r.label ?? '').slice(0, 20),
        cells: r.cells.filter((c) => Array.isArray(c) && c.every(Number.isInteger)).slice(0, 16),
        ...(r.result ? { result: true } : {}),
      }));
  }
  return out;
}

// --- Share strings -------------------------------------------------------

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function packBoard(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (typeof CompressionStream === 'function') {
    return '1' + toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
  }
  return '0' + toBase64Url(bytes);
}

const MAX_PACKED = 2_000_000;

export async function unpackBoard(s) {
  if (typeof s !== 'string' || s.length < 2 || s.length > MAX_PACKED) throw new Error('bad share string');
  let bytes = fromBase64Url(s.slice(1));
  if (s[0] === '1') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  else if (s[0] !== '0') throw new Error('unknown share format');
  return JSON.parse(new TextDecoder().decode(bytes));
}
