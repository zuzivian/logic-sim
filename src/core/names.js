// Display names for every part type (inspector, tooltips, status lines).
import { TYPES } from './engine.js';

export const PART_NAMES = {
  trace: 'Trace', bridge: 'Bridge', busbridge: 'Bus bridge', xover: 'Crossover', source: 'Spring', switch: 'Toggle', lamp: 'Lamp', label: 'Label',
  not: 'NOT', and: 'AND', or: 'OR', xor: 'XOR', nand: 'NAND', delay: 'Delay', latch: 'SR latch', dff: 'D flip-flop',
  bus: 'Bus', join: 'Join', split: 'Split', reg: 'Register', ram: 'RAM', rom: 'ROM', alu: 'ALU', nib: 'Nibble splitter',
  pin: 'Pin', chip: 'Chip', screen: 'Screen', const: 'Constant', mux: 'Mux', display: 'Display', clock: 'Clock',
};

// Never "undefined": unknown types fall back to a capitalised id.
export function partName(type) {
  if (PART_NAMES[type]) return PART_NAMES[type];
  const s = String(type ?? 'part');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const missingNames = () => Object.keys(TYPES).filter((t) => !PART_NAMES[t]);
