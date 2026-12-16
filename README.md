# Sparkloom (working title)

A browser sandbox for building logic circuits on a grid. You lay traces, drop in
springs, toggles, gates, delays and clocks, and watch the signal run along the
wires. It's a static site with no backend, no accounts and no third-party
requests.

![The 4-bit adder mid-calculation: 15 + 1, with the carry halfway through its ripple and the readout showing the interim 01100](docs/screenshot-adder-mid.png)
![The Board panel over the full adder: examples, save on this device, and the saved-boards list](docs/screenshot-board.png)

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
| **Bridge** | A crossing. East–west and north–south are two separate traces. |
| **NOT / AND / OR / XOR** | Gates. Each faces a direction and outputs from the front. |
| **Delay** | Repeats its back input after *N* ticks (1–16). |
| **Clock** | Drives all four sides. High for the first half of each period (2–64 ticks). |
| **Label** | Text on the board. It connects to nothing. |

## Examples, saving and sharing

- **Board → Examples** loads the Parts gallery, a Half adder, a Full adder or the
  **4-bit adder**. Boards that are examples show a live readout card with each
  row of switches or lamps in binary and decimal.
- **Board → Save on this device** keeps named boards in `localStorage`. The
  current board also autosaves after every change and comes back when you
  reload.
- **Share** copies a link with the whole board in the URL fragment
  (`#b=…`): JSON, compressed with deflate-raw and base64url-encoded. The
  4-bit adder fits in about 1.4k characters. The fragment never reaches a
  server. On load the board is read, autosaved and the hash dropped, so later
  edits survive a reload. Unknown or malformed cells are skipped, not fatal.

### How the 4-bit adder works

Each bit is one hand-routed full-adder block. A and B drop onto horizontal
*rails* (A, B, carry-in), with a blank row between rails so they don't touch.
Vertical *taps* carry each rail down to the gates and cross the other rails on
bridges. Four gates, all facing south, sit in one row:

- **sum = XOR(A, B, Cin)**. XOR is parity, so one three-input gate does it.
- **carry = AND(A,B) | AND(A,Cin) | AND(B,Cin)**. The three AND outputs share one
  net, and nets are wired-OR, so no OR gate is needed.

Every gate is one tick, so the carry ripples one stage per tick. The result
is final 5 ticks after the inputs change. At 2–4 ticks per second you can
watch the lamps and readout pass through wrong interim values (15 + 1 reads
01000 and 01100 before it lands on 10000). `test/adder.test.js` checks all 256
input pairs after 5 ticks, and also checks that the carry ripples and that
the result then holds steady.

### Why four gates, not one universal gate

Every circuit could be built from NAND alone, but that turns a single XOR into
four parts and a tangle of trace, and the 4-bit adder would be roughly four
times bigger. Sparkloom is meant to be fun to read at a glance, so it ships the
four gates people think in. Each gate is one cell with one tick of delay.

- **Inputs**: a gate takes input from its back and both sides. It combines
  **only the sides that are wired**, so a two-input gate can take its pair from
  any two of those three sides. An AND with one wired input acts as a buffer.
- **NOT** reads only its back side. An unwired NOT outputs 1.
- **XOR** is parity: on when an odd number of wired inputs are on. That makes a
  three-input XOR the sum bit of a full adder, which slice 3 will use.
- **Output** goes from the front only. The other sides don't connect at all, so
  a trace that runs past a gate's side stays separate from its output.

## Controls

| Input | Action |
| --- | --- |
| `H` `T` `B` `S` `G` `L` | Hand · Trace · Bridge · Spring · Toggle · Lamp |
| `N` `A` `O` `X` `D` `C` `K` `E` | NOT · AND · OR · XOR · Delay · Clock · Label · Erase |
| `R` | Rotate the selected part or the part under the cursor. Otherwise it sets the facing for the next part placed. |
| `[` / `]` | Lower or raise the selected part's delay or period, or the default for the next part placed |
| Hand: tap a part | Select it, so the inspector in the top bar can rotate it or change its number. `Esc` deselects and `Delete` removes it. |
| Click a part with its own tool | Toggle flips, gate turns |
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
  Gates and delays use a facing direction: output at the front, inputs at the
  back and sides (back only for NOT and delay), and `none` elsewhere. The clock
  is all-`out`.
- **Bridge**. A bridge cell holds two trace nodes, one east–west and one
  north–south. Each joins only neighbours on its own axis.
- **Nets**. Union-find joins each trace to its trace neighbours and to any port
  facing it. Ports that face each other directly also join. Each connected group
  is a net. A net is high when any `out` port in it is high (wired-OR). Traces
  have no delay: a net settles within the tick. Feedback can't "latch" a loop of
  bare trace, because a net with no live driver is low.
- **Ticks**. `tick()` is deterministic and order-independent. Every clocked
  component computes its next output from the current net values first, and only
  then do they all commit together. After that `settle()` re-derives the nets.
  One gate costs exactly one tick of delay, which keeps circuit timing easy to
  reason about and is what the slice-3 adder test will rely on.
  Because every gate samples before any gate commits, feedback loops are well
  defined. A ring of three NOTs oscillates with period 6, and two buffers in a
  ring swap values on every tick; both cases are tested.
- **Delay** is a shift register of length *N*, so *N* = 1 behaves like a plain
  buffer. **Clock** keeps a phase counter. Changing either number takes effect
  on the next tick without resetting anything. Edits and toggle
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
  sources and on-states, rose for erase. Each gate has its own accent colour.
  Gate bodies rotate with their facing, and a nub on the front lights with the
  output. A delay shows its pipeline as dots, and a clock shows a sweep through
  its period. On a bridge the north–south trace draws over the east–west one
  with a small gap. All of it is drawn in code, so there are no image assets.
- **Tools**. On desktop the tools sit in a column on the left. On phones they
  move to a dock along the bottom that scrolls sideways.
- **Mobile**. The tools move to a bottom dock and the canvas uses
  `touch-action: none`. The board supports two-finger pan and pinch.

### Layout

```
index.html, styles.css
src/main.js          app wiring, toolbar, main loop, demo board
src/core/grid.js     sparse grid
src/core/engine.js   nets + tick engine
src/core/layout.js   ASCII → grid helper (tests + demo)
src/core/examples.js gallery, half adder, full adder, 4-bit adder
src/core/serialize.js board ⇄ data ⇄ share string
src/ui/storage.js    guarded localStorage (autosave + named saves)
src/ui/view.js       canvas renderer
src/ui/input.js      pointer / wheel / touch
test/engine.test.js  propagation, OR-ing, tick ordering, determinism
test/gates.test.js   truth tables, facing, delay, clock, bridge, feedback loops
test/adder.test.js   half/full adder tables, all 256 4-bit sums, ripple timing
test/serialize.test.js codes, round trips, share strings, bad input
```

## Roadmap

1. **Slice 1** (done): editor, spring/toggle/trace/lamp, tick engine, flow animation, play/pause/step.
2. **Slice 2** (done): NOT/AND/OR/XOR gates, a bridge crossing, a delay, a clock with a settable period, and the inspector.
3. **Slice 3** (this one): save/load, autosave, share link, labels, half and full adders, and the 4-bit adder with a live readout and a test over all 256 input pairs.
4. **Polish, if wanted**: undo/redo, and a gentle first-run tutorial.
