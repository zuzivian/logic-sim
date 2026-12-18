// The level maker: turn the current board into a level anyone can play
// from a link. Build a working solution, name the toggles and lamps, pick a
// goal (truth table or a sequence of steps), record the expected outputs
// from your own board, and share.
import { detectIO, starterFrom, sanitizeSpec, customLevel, recordFrom, FORBIDDABLE, MAX_STEPS } from '../core/custom.js';
import { packBoard } from '../core/serialize.js';

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export class Maker {
  constructor({ dialog, grid, app, toast }) {
    this.dialog = dialog;
    this.grid = grid;
    this.app = app;
    this.toast = toast;
    this.q = (s) => dialog.querySelector(s);
    this.q('#mk-mode-table').addEventListener('change', () => this.setMode('table'));
    this.q('#mk-mode-steps').addEventListener('change', () => this.setMode('steps'));
    this.q('#mk-record').addEventListener('click', () => this.record());
    this.q('#mk-add-step').addEventListener('click', () => this.addStep());
    this.q('#mk-check').addEventListener('click', () => this.checkMine());
    this.q('#mk-play').addEventListener('click', () => this.play());
    this.q('#mk-link').addEventListener('click', () => this.copyLink());
  }

  open() {
    const io = detectIO(this.grid);
    if (!io.inputs.length && !io.outputs.length) {
      this.toast('Put some toggles (inputs) and lamps or a display (outputs) on the board first.');
      return;
    }
    this.io = io;
    this.mode = 'table';
    this.table = null;
    this.steps = [{ set: {}, ticks: 8, expect: {} }];
    this.q('#mk-name').value = this.app.meta.custom?.name || '';
    this.q('#mk-brief').value = this.app.meta.custom?.brief || '';
    this.q('#mk-hint').value = this.app.meta.custom?.hint || '';
    this.q('#mk-mode-table').checked = true;
    this.q('#mk-keep').checked = false;
    this.renderIO();
    this.renderForbid();
    this.setMode('table');
    this.q('#mk-status').textContent = 'Build a working solution on the board, then press Fill from my board.';
    this.dialog.showModal();
  }

  renderIO() {
    const list = (items, kind) =>
      items.map((item, i) => {
        const input = el('input', { type: 'text', value: item[0], maxLength: 8, ariaLabel: `${kind} ${i + 1} name` });
        input.addEventListener('input', () => {
          item[0] = input.value.replace(/[^\w ]/g, '').trim() || item[0];
          this.table = null;
          this.renderGoal();
        });
        return el('label', { className: 'mk-io' }, el('span', { textContent: `${kind === 'Input' ? 'toggle' : 'output'} at ${item[1]},${item[2]}` }), input);
      });
    this.q('#mk-inputs').replaceChildren(...list(this.io.inputs, 'Input'));
    this.q('#mk-outputs').replaceChildren(...list(this.io.outputs, 'Output'));
  }

  renderForbid() {
    this.q('#mk-forbid').replaceChildren(
      ...FORBIDDABLE.map((t) => el('label', { className: 'mk-chip' }, el('input', { type: 'checkbox', value: t }), ` ${t}`)),
    );
  }

  setMode(mode) {
    this.mode = mode;
    this.q('#mk-add-step').hidden = mode !== 'steps';
    if (mode === 'table' && this.io.inputs.length > 6) this.toast('Truth tables take up to 6 inputs.');
    this.renderGoal();
  }

  draft() {
    const forbid = [...this.dialog.querySelectorAll('#mk-forbid input:checked')].map((c) => c.value);
    return {
      v: 1,
      name: this.q('#mk-name').value.trim() || 'Custom level',
      brief: this.q('#mk-brief').value.trim(),
      hint: this.q('#mk-hint').value.trim(),
      inputs: this.io.inputs,
      outputs: this.io.outputs,
      goal: this.mode === 'table' ? { table: this.table || [] } : { steps: this.steps },
      forbid,
      starter: starterFrom(this.grid, this.q('#mk-keep').checked),
    };
  }

  record() {
    const spec = recordFrom(this.grid, sanitizeSpec(this.draft()));
    if (this.mode === 'table') this.table = spec.goal.table;
    else this.steps = spec.goal.steps;
    this.renderGoal();
    this.q('#mk-status').textContent = 'Expected outputs recorded from your board. You can still click a value to change it.';
  }

  addStep() {
    if (this.steps.length >= MAX_STEPS) return;
    const last = this.steps.at(-1);
    this.steps.push({ set: { ...(last ? last.set : {}) }, ticks: last ? last.ticks : 8, expect: {} });
    this.renderGoal();
  }

  renderGoal() {
    const ins = this.io.inputs.map((i) => i[0]);
    const outs = this.io.outputs.map((o) => o[0]);
    const cycle = (v, oi) => {
      const [, x, y] = this.io.outputs[oi];
      const max = this.grid.get(x, y)?.type === 'display' ? 16 : 2;
      return ((v | 0) + 1) % max;
    };
    const head = el('tr', {}, ...[...ins, '', ...outs].map((t) => el('th', { textContent: t })));
    let rows;
    if (this.mode === 'table') {
      const n = ins.length;
      rows = Array.from({ length: 1 << n }, (_, r) => {
        const vals = this.table?.[r] || outs.map(() => null);
        return el(
          'tr',
          {},
          ...ins.map((_, i) => el('td', { textContent: String((r >> (n - 1 - i)) & 1) })),
          el('td', { className: 'mk-sep', textContent: '→' }),
          ...outs.map((_, o) => {
            const b = el('button', { type: 'button', className: 'mk-val', textContent: vals[o] === null ? '?' : vals[o].toString(16).toUpperCase() });
            b.addEventListener('click', () => {
              this.table ||= Array.from({ length: 1 << n }, () => outs.map(() => 0));
              this.table[r][o] = cycle(this.table[r][o], o);
              this.renderGoal();
            });
            return el('td', {}, b);
          }),
        );
      });
    } else {
      head.prepend(el('th', { textContent: '#' }));
      head.append(el('th', { textContent: 'ticks' }), el('th'));
      rows = this.steps.map((s, si) => {
        const inCells = ins.map((nm) => {
          const b = el('button', { type: 'button', className: 'mk-val', textContent: nm in s.set ? String(s.set[nm]) : '·', title: '· = leave as is' });
          b.addEventListener('click', () => {
            s.set[nm] = nm in s.set ? (s.set[nm] ? undefined : 1) : 0;
            if (s.set[nm] === undefined) delete s.set[nm];
            this.renderGoal();
          });
          return el('td', {}, b);
        });
        const outCells = outs.map((nm, o) => {
          const b = el('button', { type: 'button', className: 'mk-val', textContent: nm in s.expect ? s.expect[nm].toString(16).toUpperCase() : '?' });
          b.addEventListener('click', () => {
            s.expect[nm] = cycle(s.expect[nm] ?? -1, o);
            this.renderGoal();
          });
          return el('td', {}, b);
        });
        const ticks = el('input', { type: 'number', min: 1, max: 64, value: s.ticks, className: 'mk-ticks', ariaLabel: `step ${si + 1} ticks` });
        ticks.addEventListener('change', () => (s.ticks = Math.max(1, Math.min(64, ticks.value | 0))));
        const del = el('button', { type: 'button', className: 'mk-del', textContent: '✕', ariaLabel: `remove step ${si + 1}` });
        del.addEventListener('click', () => {
          if (this.steps.length > 1) this.steps.splice(si, 1);
          this.renderGoal();
        });
        return el('tr', {}, el('td', { textContent: String(si + 1) }), ...inCells, el('td', { className: 'mk-sep', textContent: '→' }), ...outCells, el('td', {}, ticks), el('td', {}, del));
      });
    }
    this.q('#mk-goal').replaceChildren(head, ...rows);
  }

  spec() {
    if (this.mode === 'table' && !this.table) {
      this.q('#mk-status').textContent = 'Fill in the expected outputs first: press Fill from my board, or click the ? cells.';
      return null;
    }
    try {
      return sanitizeSpec(this.draft());
    } catch (err) {
      this.q('#mk-status').textContent = `Can't make this level yet: ${err.message}.`;
      return null;
    }
  }

  checkMine() {
    const spec = this.spec();
    if (!spec) return;
    const r = customLevel(spec).check(this.grid);
    this.q('#mk-status').textContent = r.pass
      ? `Your board passes your own level (${r.details.length} checks). Ready to share.`
      : `Your board fails its own level: ${r.details.find((d) => !d.ok)?.text}`;
  }

  play() {
    const spec = this.spec();
    if (!spec) return;
    this.dialog.close();
    this.app.loadCustom(spec);
  }

  async copyLink() {
    const spec = this.spec();
    if (!spec) return;
    let url;
    try {
      url = `${location.origin}${location.pathname}#l=${await packBoard(spec)}`;
      await navigator.clipboard.writeText(url);
      this.q('#mk-status').textContent = `Link copied (${url.length} characters). Anyone who opens it gets the level.`;
    } catch {
      if (url) this.toast('Copy this level link:', url);
    }
  }
}
