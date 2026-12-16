# Sparkloom (working title)

A browser sandbox for building logic circuits on a grid. You lay traces, drop in
springs, toggles and lamps, and watch the signal run along the wires. It's a
static site with no backend, no accounts and no third-party requests.

![Demo board with live traces](docs/screenshot-desktop.png)
![A wave of signal travelling toward a lamp after a toggle is flipped](docs/screenshot-wave.png)

## Run it

```sh
npm run serve      # python3 -m http.server 8080, then open http://localhost:8080
npm test           # node:test suite for the simulation core
```

ES modules need an HTTP origin, so opening `index.html` from `file://` won't work.
There's no build step and no dependencies.

## Name proposals

| Name | Why |
| --- | --- |
| **Sparkloom** | Sparks are woven across a grid, like threads on a loom. This is the current working title. |
| **Tracewright** | A maker of traces. It sounds a little like a craft guild. |
| **Glimmergrid** | Says what it is: a grid that glimmers as signals move. |

## Vocabulary

| Piece | What it does |
| --- | --- |
| **Trace** | A wire. It joins with orthogonal neighbours (never diagonals). |
| **Spring** | A source that is always on. |
| **Toggle** | A switch the player flips. Tap it with the Hand tool. |
| **Lamp** | Lights when any trace touching it is live. |

Gates, a delay element and a clock come in slice 2. Save/load and the adders
come in slice 3.

## Controls

| Input | Action |
| --- | --- |
| `1`–`6` or toolbar | Hand · Trace · Spring · Toggle · Lamp · Erase |
| Left drag | Use the current tool. Traces paint along the drag, and fast diagonal drags fill in orthogonal steps so the trace stays connected. |
| Hand: drag / tap | Pan / flip a toggle |
| Right or middle drag | Pan |
| Wheel, trackpad pinch | Zoom around the cursor. A two-finger trackpad scroll pans. |
| Touch | One finger uses the tool; two fingers pan and pinch-zoom |
| `Space` / `.` | Play-pause / single step |
| `F` | Fit the board to the screen |

## Design

### Simulation core (`src/core/`)

The core is pure and DOM-free, so `node:test` drives it directly.

- **Grid** (`grid.js`). A sparse `Map` keyed `"x,y"`. Every structural edit bumps
  a `version` so the engine knows when to rebuild.
- **Ports**. Each component exposes four ports (E, S, W, N), and each port is
  `out`, `in` or `none`. Springs and toggles are all-`out`, and lamps are all-`in`.
  Slice 2 gates use the same scheme with a facing direction: inputs at the back
  and sides, output at the front.
- **Nets**. Union-find joins each trace to its trace neighbours and to any port
  facing it. Ports that face each other directly also join. Each connected group
  is a net. A net is high when any `out` port in it is high (wired-OR). Traces
  have no delay: a net settles within the tick. Feedback can't "latch" a loop of
  bare trace, because a net with no live driver is low.
- **Ticks**. `tick()` is deterministic and order-independent. Every clocked
  component computes its next output from the current net values first, and only
  then do they all commit together. After that `settle()` re-derives the nets.
  One gate costs exactly one tick of delay, which keeps circuit timing easy to
  reason about and is what the slice-3 adder test will rely on. Edits and toggle
  flips call `settle()` without advancing time, so the board responds even when
  paused.
- **Waves**. A trace net logically changes all at once. The engine also records,
  for each trace cell, its BFS distance from the net's drivers, which side the
  signal entered from, and when it last changed. That data is only used for
  drawing.

### Rendering (`src/ui/`)

- One `<canvas>`, redrawn every `requestAnimationFrame`, sized for
  `devicePixelRatio`. Only visible cells are drawn, and traces are batched into a
  few `Path2D` strokes, so it holds 60fps.
- **Flow**. When a net changes, the change travels outwards from its driver as a
  wave. Each cell's incoming arm fills first, then its outgoing arms. While
  running, the wave gets about 80% of a tick to cross its net, capped at 45 ms
  per cell. While paused it gets a fixed beat, so edits still animate. Live
  traces also carry small sparks that drift away from the driver, so you can see
  the direction of flow at a glance. Sparks are off under
  `prefers-reduced-motion`.
- **Palette**. Night-workshop dark: slate board, amber for live current, mint for
  sources and on-states, rose for erase. All of it is drawn in code, so there are
  no image assets.
- **Mobile**. The tools move to a bottom dock and the canvas uses
  `touch-action: none`. The board supports two-finger pan and pinch.

### Layout

```
index.html, styles.css
src/main.js          app wiring, toolbar, main loop, demo board
src/core/grid.js     sparse grid
src/core/engine.js   nets + tick engine
src/core/layout.js   ASCII → grid helper (tests + demo)
src/ui/view.js       canvas renderer
src/ui/input.js      pointer / wheel / touch
test/engine.test.js  propagation, OR-ing, tick ordering, determinism
```

## Roadmap

1. **Slice 1** (this one): editor, spring/toggle/trace/lamp, tick engine, flow animation, play/pause/step.
2. **Slice 2**: NOT/AND/OR/XOR gates, a trace crossing, a delay, and a clock with a settable period.
3. **Slice 3**: save/load, share link, half and full adders, and the 4-bit adder demo with a test over all 256 input pairs.
