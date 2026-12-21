// Progressive disclosure: what the player can see right now. Everything is
// worked out from progress (contracts shipped, items owned), so old saves
// need no conversion. Locked things are never shown; a feature appears when
// it first becomes useful, and `seen` remembers which ones have had their
// one-time "new!" moment.
import { CONTRACTS, SHOP, isOpen, missing, ownedParts } from './career.js';

export const shipped = (c) => Object.keys(c.done || {}).length;

// When each optional shop item shows up (contracts shipped). Items a contract
// needs show up as soon as the next contracts ask for them.
const OPTIONAL_AFTER = { gates: 2, 'bench-pro': 4, ip: 6, 'bench-lab': 9, chips: 99, 'die-l': 99, 'node-16': 99, 'node-7': 99 };

// Tools that appear with the first contracts, before any are bought.
const TOOL_AFTER = { trace: 0, hand: 1, erase: 1, nand: 1, switch: 4, lamp: 4, label: 6 };

// Features and the progress they need.
export const FEATURES = {
  money: (c) => shipped(c) >= 1 || c.money > 0,
  shop: (c) => visibleShop(c).length > 0,
  undo: (c) => shipped(c) >= 1,
  speed: (c) => shipped(c) >= 3,
  share: (c) => shipped(c) >= 3,
  sandbox: (c) => shipped(c) >= 3,
  daily: (c) => shipped(c) >= 4,
  savecode: (c) => shipped(c) >= 2,
  gallery: (c) => shipped(c) >= 5,
  maker: (c) => shipped(c) >= 8,
  views: (c) => shipped(c) >= 5,
  ip: (c) => c.owned.includes('ip'),
  nodes: (c) => c.owned.some((id) => id.startsWith('node-')),
  sound: (c) => shipped(c) >= 2,
};

export function reveals(c) {
  return new Set(Object.keys(FEATURES).filter((k) => FEATURES[k](c)));
}

// Contracts you can take now (open, not shipped), in order; locked ones stay hidden.
export const openContracts = (c) => CONTRACTS.filter((k) => !c.done[k.id] && isOpen(c, k));
// What HQ offers: one contract at a time while you learn, then a few at once.
export function offered(c) {
  const open = openContracts(c);
  const n = shipped(c);
  return open.slice(0, n < 3 ? 1 : n < 8 ? 3 : 5);
}
export const shippedContracts = (c) => CONTRACTS.filter((k) => c.done[k.id]);

// The next contracts that are still locked: what the shop should offer.
function wanted(c) {
  const locked = CONTRACTS.filter((k) => !c.done[k.id] && !isOpen(c, k)).slice(0, 2);
  return new Set(locked.flatMap((k) => missing(c, k)));
}

// Shop items worth showing: not owned, prerequisites met, and either needed
// by the next locked contracts or an optional upgrade whose time has come.
export function visibleShop(c) {
  if (shipped(c) < 3 && openContracts(c).length) return []; // learn the basics first
  const want = wanted(c);
  return SHOP.filter((s) => {
    if (c.owned.includes(s.id)) return false;
    if (s.requires && !c.owned.includes(s.requires)) return false;
    return want.has(s.id) || shipped(c) >= (OPTIONAL_AFTER[s.id] ?? 99);
  });
}

// Tools in the toolbar: parts you own (or the contract's starter gives you)
// that have been introduced. Hand and erase are tools, not parts.
export function visibleTools(c, starterTypes = []) {
  const owned = new Set([...ownedParts(c), ...starterTypes, 'hand', 'erase']);
  const n = shipped(c);
  const out = new Set();
  for (const t of owned) {
    const after = TOOL_AFTER[t];
    if (after === undefined || n >= after) out.add(t);
  }
  if (c.owned.includes('ip')) out.add('ip');
  return out;
}

// Things revealed now that haven't had their "new!" moment yet.
export function fresh(c) {
  const seen = new Set(c.seen || []);
  const now = [...reveals(c)].filter((k) => !seen.has(`f:${k}`)).map((k) => `f:${k}`);
  const tools = [...visibleTools(c)].filter((t) => !seen.has(`t:${t}`)).map((t) => `t:${t}`);
  return [...now, ...tools];
}

// Saves from before this pass have no `seen`: everything they can already
// see counts as seen (no flood of "new!"), and they skip the guided start.
// One-time mechanic bubbles (src/ui/coach.js), keyed m:<name> in `seen`.
export const MOMENT_KEYS = ['wire', 'gate', 'switch', 'lamp', 'clock', 'shop', 'ip', 'node'];

export function migrate(c) {
  if (Array.isArray(c.seen)) return false;
  c.seen = [];
  c.seen = fresh(c);
  if (shipped(c) > 0) {
    c.guided = false;
    // they've played: skip the one-time mechanic bubbles too
    c.seen.push(...MOMENT_KEYS.map((k) => `m:${k}`));
  }
  return true;
}
