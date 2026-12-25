# Sparkloom (working title)

A browser sandbox for building logic circuits on a grid. You lay traces, drop in
springs, toggles, gates, delays and clocks, and watch the signal run along the
wires. It's a static site with no backend, no accounts and no third-party
requests.

![Level 3 in the 3D block world: two levers feed an AND block, the trace glows amber and the lamp block lights](docs/screenshot-3d.png)
![The 4-bit adder mid-calculation: 15 + 1, with the carry halfway through its ripple and the readout showing the interim 01100](docs/screenshot-adder-mid.png)
![The Board panel over the full adder: examples, save on this device, and the saved-boards list](docs/screenshot-board.png)
![A solved challenge: NOT built from an XOR and a Spring, graded by the engine](docs/screenshot-challenge.png)
![The first-run intro: place two toggles, then an AND gate and a lamp](docs/screenshot-tour.png)

## Run it

```sh
npm run serve      # python3 -m http.server 8080, then open http://localhost:8080
npm test           # node:test suite for the simulation core
npm run gallery    # regenerate gallery.json from src/core/gallery.js
npm run sw         # refresh sw.js (precache list + cache version) after changing app files
npm run test:ui    # browser: phone layouts, touch, share links, intro, offline, fps (needs Playwright)
```

ES modules need an HTTP origin, so opening `index.html` from `file://` won't work.
There's no build step and no dependencies.

**Offline.** `sw.js` is a service worker that precaches every app file on the
first visit, so the app and gallery open with no network. Everything is served
network-first with the cache as the offline fallback, so a page and its scripts
always come from the same deploy. (Cache-first scripts under a network-first
page once showed a new page with old code until a second reload.) When a new
worker takes over an open tab, the tab reloads once. The cache name is a hash
of the app files, so any change gets a fresh cache and the old one is deleted.
`npm test` fails if `sw.js` is stale; `npm run sw` fixes it.

## Name proposals

| Name | Why |
| --- | --- |
| **Sparkloom** | Sparks are woven across a grid, like threads on a loom. This is the current working title. |
| **Tracewright** | A maker of traces. It sounds a little like a craft guild. |
| **Glimmergrid** | Says what it is: a grid that glimmers as signals move. |

## Vocabulary

| Piece | What it does |
| --- | --- |
| **Trace** | A wire. It joins only what you draw it to (see *Drawing wires*), never diagonally. |
| **Spring** | A source that is always on. |
| **Toggle** | A switch the player flips. Tap it with the Hand tool. |
| **Lamp** | Lights when any trace joined to it is live. |
| **Bridge** | A crossing. East–west and north–south are two separate traces. |
| **NOT / AND / OR / XOR** | Gates. Each faces a direction and outputs from the front. |
| **Delay** | Repeats its back input after *N* ticks (1–16). |
| **Clock** | Drives all four sides. High for the first half of each period (2–64 ticks). |
| **SR latch** | S on its left sets it, R on its right resets it (R wins if both). Q comes out the front and Q̄ out the back. |
| **D flip-flop** | On a rising clock edge (left side), Q takes D (back). Q comes out the front and Q̄ out the right. |
| **Bus** | A wire that carries a number (up to 8 bits). Drawn like a trace. It only joins other buses and bus ports, never plain traces. |
| **Join** | Puts the bit at its front onto one chosen bit of the bus at its back. Takes one tick. |
| **Split** | Takes one chosen bit off the bus at its back and drives it out the front. Takes one tick. |
| **Display** | A 7-segment digit that shows the low 4 bits of any bus joined to it, in hex (0–F). It updates straight away, like a lamp. |
| **Label** | Text on the board. It connects to nothing. |

### Clock-edge rules

Every part answers one tick after its inputs change, and memory parts follow
the same rule:

- A flip-flop compares its clock input with the value it saw on the previous
  tick. Low then high is an edge, and only then does Q take D.
- D and the clock are read at the same moment, so a D that changes in the
  same tick as the edge is captured.
- Holding the clock high, or letting it fall, changes nothing.
- A flip-flop powers up at 0. Its first look at the clock only sets the
  baseline, so a clock that is already high when the part is placed is not
  an edge.
- The latch is level-triggered: S or R act whenever they're on.

`test/sequential.test.js` pins all of this down. It also covers the
**4-bit register** example (four flip-flops on one load line) and the
**4-bit counter** example (a ripple counter that wraps from 15 to 0, one step
per clock period).

## Drawing wires

![Three wires side by side: the lit one stays separate from the dark one, which branches at a joint, while a third is being drawn with mint rings where it will connect](docs/wiring-preview.png)

A trace or bus is a plan until you let go (`src/core/wiring.js`): the board
shows where it will run, and nothing changes underneath.

- It never replaces a part. It stops at one, carries on from the far side if you
  drag straight through a gate from input to output, and goes round the rest.
- Fast drags fill every cell and keep their corners. Drag back to shorten the
  wire; Escape drops it. One undo takes the whole wire away.
- **A wire connects along its path and at its two ends, and nowhere else.**
  Passing beside another wire, a lamp or a gate joins nothing. To join on
  purpose, start or end on the other wire or part, or drag across it. Mint
  rings show every connection before you let go.
- An end left on an empty cell joins what it points at, or else what it
  touches, but not a wire that only runs alongside. A tapped cell does the same.
- **Which pin**: over a gate, its free inputs show as dots and the one the wire
  will reach lights up. A wire coming from a source takes a free input, and
  doesn't run over a wire that's already on another pin to get there. A wire
  started on a gate leaves from its output when it ends on something that listens.
- A wire that goes round a gate never ties its output to its own input. The
  joint is refused and marked with a rose bar. For a loop on purpose, start and
  end on the gate itself. Memory parts aren't limited: flip-flops need it.
- **Erase** marks in rose what will go, and takes it when you let go (Escape
  calls it off). A drag that starts on a wire takes only wires.
- What you see is what is joined: wires side by side have a gap between them,
  and a branch has a solder dot.
- A part, bridge or IP block joins wires that end where it lands, not ones that
  pass. Turning or swapping a part keeps its wires.
- Other parts go down one per press, even if your finger slides.
- **Which way it faces**: an amber arrow on the tool, and by its name in the top
  bar, shows where the next part's output will point. **Rotate** turns the part
  you just placed. Pick the tool again (or press **R** over an empty cell) to
  turn the next one instead. Turning one never changes the other.
- In 3D, blocks can be aimed at anywhere you see them: a wire dragged to the top
  of a lamp ends at that lamp, not on the row behind it (`pick` in
  `src/ui/view3d.js`).

![Toggles are mint-rimmed switch boxes; every gate has dark input sockets and an arrow out of its front, in 3D and 2D](docs/parts-facing.png)

![Left: B is dragged to a gate that already has A on it; the pin it will reach lights up. Right: an erase drag, marked in rose before it happens](docs/pin-and-erase.png)

`test/wiring.test.js` covers the rules, and checks that the cues match the nets
the engine really joins. `test/ui/wiring.cjs` does it with a real mouse and
real touches, in both views.

**How it's stored.** Each drawn wire cell has a `mask`: one bit for each side it
connects on. Two neighbours join only if both allow it. A cell with no mask
allows every side, which is the old rule (wires that touch are one wire), so
boards, links, IP blocks and level files from before masks work exactly as they
did. Where old meets new, the new wire decides. In share links a masked trace is
`t` plus a hex digit (`t5`); old links just say `t`. `test/masks.test.js` checks
all this on hundreds of random boards and strokes against separate models.

## Examples, saving and sharing

- **Board → Examples** loads the Parts gallery, a Half adder, a Full adder or the
  **4-bit adder**. Boards that are examples show a live readout card with each
  row of switches or lamps in binary and decimal.
- **Board → Save on this device** keeps named boards in `localStorage`. The
  current board also autosaves after every change and comes back when you
  reload.
- **Share** copies a link with the whole circuit in the URL fragment: every
  part with its settings and labels, the live state of anything that
  remembers (flip-flops, latches, clock phases, delay pipelines, gate
  outputs), and the tick speed. A shared counter resumes at the same count.
  The autosave keeps the same live state, and it is also saved when the tab
  is hidden. The link itself is
  (`#b=…`): JSON, compressed with deflate-raw and base64url-encoded. The
  4-bit adder fits in about 1.4k characters. The fragment never reaches a
  server. On load the board is read, autosaved and the hash dropped, so later
  edits survive a reload. Unknown or malformed cells are skipped, not fatal.

## Career: run a chip company (the home screen)

On first run you found a company: you name it and yourself, then build a blocky
founder avatar from hair, colour, glasses, top and skin tone (`src/ui/avatar.js`,
drawn in code). The home screen is HQ. It shows your founder, one big
**next contract** card, and later more contracts, the **tech shop** and your
shipped work. Every company in the game is invented.

- **Progressive reveal** (`src/core/reveal.js`): the game starts small and adds
  things as you need them. First run shows one contract and one tool (trace).
  Each feature appears only once it's relevant: money after the first
  shipment, then undo, sound, save codes, speed, share, sandbox, daily puzzle,
  2D/3D toggle, gallery and level maker. The shop waits until you've shipped
  three contracts or have nothing else to do. Locked things are hidden, not
  greyed out. Each new thing glows with a short "new!" badge the first time it
  shows; `career.seen` records which ones you've seen. Older saves have no
  `seen` list, so `migrate` marks everything they've already earned as seen,
  and they skip the guided start (`career.guided`).
- **Guided first contracts** (`src/core/guide.js`): Signal pass-through,
  Inverter chip, Two-key interlock and Either-sensor wake-up walk you through
  a NAND-only build step by step. The cells still to place get pulsing
  outlines, a hand points at the next one, and the tool to pick (or Check,
  once you're done) pulses. The Hold-on latch is guided too; it needs the gate
  library, which is the first thing you buy. So is the Odd-one-out detector, the
  first big build. The guide never blocks you; ignore it and build your own way.
  `test/guide.test.js` checks that following each guide solves its level.
- **One-time tips** (`src/ui/coach.js`): the first time a wire, gate,
  toggle, lamp, clock, the shop, IP stamps or a process node appears, a
  bubble points at it for a few seconds, in six words or fewer. Any tap
  dismisses it, and a tap that closes a bubble, a card or the opening camera
  flight does only that: nothing is placed. A card that has just faded still
  catches a tap for a moment. You can still drag a wire straight
  through a bubble, or tap a cell the guide is pulsing. Old saves skip these.
- **Cards, not paragraphs**: each contract card has a tiny animated
  toggle-and-lamp demo (`src/ui/demo.js`), the pay as a coin chip and the
  targets as star chips. The brief, truth table, hint and "what you learned"
  sit behind the **?** button. Money is a coin counter in the top bar that
  ticks up as coins fly into it when you ship. Motion is skipped under
  `prefers-reduced-motion`.

![HQ with the next part as one big button, and a lit lamp](docs/hq-next-move.png)

- **Contracts** are the 36 campaign levels, posted as orders from fictional
  customers (Lumen Toys, Quill Calculators, Harbor Signal Co. and others). Each
  one pays a base fee, plus a bonus for each target you meet:
  - **area**: gates at or under par
  - **latency**: ticks to settle at or under par
  - **power**: output flips over the hidden test run at or under par
  The engine verifies the design against the level's test vectors. The base is
  paid once, and each bonus once, so going back to improve a design pays the
  difference.
- **Starting kit**: traces, toggles, lamps, labels and **NAND**. NAND is
  universal, so the early orders can be built from it alone.
- **Tech shop**: parts you can buy include
  - the gate library (NOT, AND, OR)
  - XOR and Spring
  - bridges
  - the timing kit (delay, clock)
  - memory cells (latch, flip-flop)
  - buses and displays
  You can also buy bigger **dies** (the grid area you may build on, drawn as a
  dashed outline) and better **test benches**. The basic bench shows only the
  first failing vector, Pro shows every vector plus your area, latency and power
  numbers, and Lab re-verifies live as you edit. A contract lists the shop items
  it needs.
- **Always a next move**: when no contract is left to take, HQ's big button buys
  the cheapest part that opens one (`nextBuy`). If you can't afford it, that
  customer pays the rest (`priceOf`), so you can't get stuck.
- **Locks**: while a contract is open, parts you don't own, and parts that order
  bans (`check.forbid`), are hidden from the
  toolbar and you can't build off the die: the outline under the pointer turns
  rose there, and aiming within a cell of the edge counts as the edge. The
  sandbox, its parts gallery and its examples show only parts you own or have
  unlocked. An example that is the finished answer to a contract (Half adder, for
  one) stays off the list until you've shipped it. The order's own
  toggles, lamps, displays and labels are fixed: Erase and Delete leave them
  alone.
- **Framing**: in 3D, opening a contract, or pressing **F**, frames the order at
  the standard angle: the whole small die, or that much of a bigger one, which
  you can pan into. On a tall screen the standard angle looks steeply down the
  length of the die, inputs at the top, so its cells are big enough for a
  finger. The fit avoids the cards, the hint line and the
  camera buttons, and uses the space beside the contract card on short, wide
  windows. After a turn or orbit, the board comes back on screen if it left;
  a zoom you chose yourself is kept.
- **Tuning**: `test/career.test.js` plays the game with a simulated player. A
  player who never earns a bonus still finishes every contract, and a typical
  player pays full price throughout and unlocks something every 1–3 contracts.
  Hundreds of random players, who build as badly as they can and buy whatever
  is on show, always have a next move too, as do saves that are already broke.
- **Saving**: your company lives in localStorage. **More → Save code** copies a
  code (`SLC1.…`), and pasting a code there moves a company between browsers.
  There are no accounts, no real money and no ads.
- **Start over**: the pencil by your company opens its dialog, and **Start over**
  there shows your save code to copy before anything is erased. It clears the
  company, best scores and daily streak; boards you saved by name stay.

### Process nodes and IP blocks

- **Process nodes** (SL-90 → SL-45 → SL-16 → SL-7, all made-up names) are the big
  tier above the shop.
  - **Fab cost**: each first production run is billed per block, capped at a
    quarter of the fee. SL-90 charges $8 a block, and each shrink lowers that
    ($4, $2, $1).
  - **More room**: each shrink also scales every die up, by 25%, 50% and then
    100%.
  - **New customers**: the chapter 2 customers (memory and timing) only order
    from SL-45 or finer.
  - **Celebration**: moving to a new node shows your founder in a small
    celebration.
- **IP blocks** (the IP library in the shop) are the depth mechanic.
  - **Saving**: Board → Save this board as an IP block saves the board's parts
    and traces, without the customer's toggles, lamps and labels. The library
    holds 8 blocks.
  - **Stamping**: the **IP** tool picks a block and shows its whole footprint
    as a ghost in both views. Clicking stamps it, with its top-left corner on
    the clicked cell. On a contract the stamp respects your unlocks and the
    die.
  - **Simulation**: stamped blocks are ordinary cells, so the engine simulates
    them as usual.

### The memory tier (chapter 3)

Customers who need the SL-16 process order memory. The new shop blocks are:

- **Register**: on a rising edge of its left side, it copies the bus at its
  back to the bus at its front.
- **RAM**: 16 words of 8 bits. The address bus goes at the back, the data bus on
  the left, write enable on the right, and the addressed word comes out the
  front. Address decoding is built in.
- **ROM**: 16 words that you program. Click a placed ROM with the ROM tool to
  type its words in hex.

The four contracts are a times-three lookup table in ROM, a bus register, a
scratchpad RAM and a two-deep audio FIFO. Each starter already has the
customer's toggles joined onto buses, so the job is the memory and its wiring.
RAM contents are part state, so they travel with share links and autosaves.
Reference solutions and unit tests for each block are in `test/chapter3.test.js`.

### The CPU tier, part 1 (chapter 4): LM-8

LM-8 is Sparkloom's own teaching instruction set (`src/core/isa.js`). Each
instruction is one byte: the opcode is the high nibble and the argument the low
nibble. There is one accumulator, 16 words of program ROM and 16 words of data
RAM. The instructions are:

- `NOP`
- `LDI n` and `LDA a` to load, `STA a` to store
- `ADD a`, `SUB a`, `AND a` and `ADDI n`
- `JMP a` and `JZ a` to jump
- `OUT` to show A
- `HALT`, which assembles to a jump to itself

The module includes an assembler (labels, comments, `DB`), a disassembler and
a reference interpreter. Clicking a ROM with the ROM tool now opens the
built-in **assembler and program viewer**. You type LM-8 assembly or hex words
and see the listing live, with errors as you type. A cheat sheet is included.

The shop sells the CPU kit: an **ALU** (pass, add, subtract, and), **Constant**
drivers (set with `[` and `]`) and a bus **Mux**. Registers also get an
optional enable input on their right side.

Contracts:

- a program counter (a register feeding itself plus one)
- the LM-8 instruction decoder (a ROM of control words)
- the accumulator datapath (ALU and register in a loop)

The full single-cycle CPU running a customer's test program comes in part 2.

### The CPU tier, part 2 (chapter 5): a whole LM-8

![A single-cycle LM-8 CPU in the 3D view: program cartridge, decoder ROMs, ALU, RAM and registers, with the buses lit](docs/screenshot-cpu.png)

Orbit Arcade sends a **program cartridge** (a ROM holding a boot test) and a
clock. You build a single-cycle LM-8 that runs it: one instruction per clock,
with OUT shown on the display. The check also runs two **hidden test
programs** on your design (Fibonacci in RAM, and a memory/ALU workout). It
compares your design to the reference interpreter cycle by cycle.

New parts make this possible:

- A **nibble splitter** turns an instruction byte into an opcode and an
  argument.
- The **bus crossings** pack adds a bus bridge (two buses cross) and a
  crossover (a trace crosses a bus). Without them, a CPU can't be laid out on a
  flat grid.

The reference CPU in `test/fixtures/lm8-cpu.json` has 24 blocks and 557 cells.
Its blocks were placed by hand and its wires laid by a one-off maze router.
The tests run all three programs on it, and check that a CPU with its JZ gate
removed fails.

### The GPU tier (chapter 6): lanes, chips and shaders

![The fractal shader: a scan counter walks the 16 × 16 screen while an ALU and a ROM colour each pixel; the screen shows the triangle fractal](docs/screenshot-gpu.png)

GPU customers (Prism Pixelworks) need the SL-7 process. The shop sells **Chip
packaging**:

- **Pins** mark a design's connections to the outside: back, left, right or
  front, each a bit or a bus. Set a pin with `[` and `]`.
- **Chips**: save a design with pins as an IP block, then pick **Chip** in the
  IP library. The whole design becomes one block, simulated as a unit.
- **Compiled chips**: a chip with no memory inside is compiled. Each input
  combination is worked out once and then looked up, so large stamped designs
  stay cheap. A benchmark checks 64 chips at well under 1 ms a tick.
- **Screen**: a 16 × 16 framebuffer, shown as a little monitor in both views.

Contracts:

- **Four SIMD lanes, one instruction.** Package a lane (an ALU and an
  accumulator) and drop it into four sockets that share the operation and
  Load lines.
- **Shaders.** A scan counter visits every pixel, one per clock, and you colour
  it from x and y. There are two shaders: x AND y, and the triangle fractal (an
  ALU, then a ROM).

The reference boards in `src/core/gpuboards.js` were laid out by the same maze
router as the CPU.

### Level intros and the solve moment

Opening a level shows a banner with its name (and its brief, if that's
short), and floating **GOAL**
tags over the lamps it wants lit. In 3D the camera starts close on those lamps
at a low angle, holds for a beat, then glides out to the whole board. Touching
the board or scrolling skips it. Shipping a contract (or solving any level) lights the goal lamps, throws
a spray of motes from them with a ring of light across the ground, and shows
your stars against par. A short synthesised chime plays too, but sound is
**off** until you turn it on under More → Sound. Under
`prefers-reduced-motion` there's no flyover and no motes. The shared state lives
in `src/ui/fx.js`, and both views draw it.

## Undo, tour and challenges

- **Undo / redo**: Ctrl/⌘+Z, and Shift+Ctrl/⌘+Z or Ctrl+Y to redo. There are
  also buttons in the top bar. A whole drag is one step, and loading an example
  or a challenge can be undone too. Flipping a toggle is play rather than
  editing, so it isn't a step, and toggles keep their live state when you undo
  around them. History holds up to 200 steps (`src/core/history.js`).
- **Intro**: about a minute on first visit, from an empty board to a working AND
  gate: place two toggles, an AND gate and a lamp, wire them, then flip both
  toggles on. Each step moves on by itself once the board does what it asks
  (`isAndCircuit` in `src/core/intro.js` runs all four toggle settings on a copy
  of the board). The last card offers **Start level 1**. Any step, or the whole
  intro, can be skipped, and clearing the board is undoable. The **?** button
  replays it (from More once the sandbox is revealed). It no longer starts by
  itself: a new player goes straight to contract 1. A board opened from a share
  link doesn't start it.
- **Gallery** (`gallery.html`, linked from Board → Examples): a static page
  of curated circuits. Each card has a drawn preview and opens in the sandbox
  as its own share link. The list lives in `gallery.json`, a static file
  generated from `src/core/gallery.js` with `npm run gallery`.
  `test/gallery.test.js` fails if the JSON drifts from the code. It also
  checks that every link opens as a working board.
- **Make a level** (Board → Make a level from this board):
  1. Build a working solution with toggles and lamps (or a display).
  2. Name the inputs and outputs.
  3. Pick a goal: a **truth table**, or a **sequence** of steps for circuits
     with memory, where each step sets some toggles and runs N ticks.
  4. Press **Fill from my board**, and the engine runs your solution to
     record the expected outputs. Any value can be clicked to change it.
  5. Add a brief and a hint, and tick any parts that aren't allowed.

  **Check my board** proves your own solution passes. **Copy level link**
  packs the whole level into a `#l=` link: name, brief, hint, the goal, banned
  parts, and a starter board. The starter keeps only the toggles, lamps,
  displays and labels unless you choose to keep your logic. Whoever opens the
  link gets the board, a level card with the goal table, and an engine-graded
  Check. There is no server. Level data from a link is cleaned before use.
  `test/custom.test.js` covers recording a table and a sequence (a latch),
  display outputs, banned parts, starters that fail while the author's board
  passes, link round trips, and junk input.
- **Puzzle of the day** (top of the Board panel): the local date seeds a small
  truth table with 2 or 3 inputs and one output. It is generated on the
  device, so everyone on the same date gets the same puzzle and nothing is
  fetched. It is never trivial: not constant, not a plain wire and not a
  single NOT. Build a circuit that matches every row in **par gates or fewer**.
  Par is the smallest formula using 2-input AND/OR/XOR plus NOT, worked out
  on the device. Three-input gates and shared wires can beat it. Your score
  is the number of logic parts used (wiring, toggles, lamps and labels are
  free), and lower is better. Your best score per day and your streak of
  consecutive days are kept in this browser. Daily boards keep their card
  when shared, so a friend can open your solution and press Check.
  `test/daily.test.js` covers determinism, a year of non-trivial puzzles,
  grading and scoring, and streaks across a year end.
- **Campaign** (Board → Campaign): 25 levels in two chapters, each graded by the
  engine. **Check** copies your board and runs the level's script from a
  fresh start, keeping state from step to step so memory levels can be graded.
  It lists failures first. A solved level earns a ★, kept in this browser, and
  offers the next level. Some levels forbid a part, so a working board that
  uses it doesn't count.

  | # | Level | Goal |
  | --- | --- | --- |
  | 1 | Light it up | Wire A to Q |
  | 2 | Opposite day | Q = NOT A |
  | 3 | Both | Q = A AND B |
  | 4 | Either | Q = A OR B |
  | 5 | One or the other | XOR, without the XOR gate |
  | 6 | NOT without NOT | Q = NOT A, without the NOT gate |
  | 7 | Half adder | Sum and Carry of two bits |
  | 8 | Full adder | A + B + Cin |
  | 9 | 2-bit adder | All 16 sums |
  | 10 | Blinker | 1 tick on, 3 off, forever |
  | 11 | Remember | An SR latch from gates (no latch or flip-flop part) |
  | 12 | On the edge | Q takes D on the clock's rising edge |
  | 13 | Four at once | A 4-bit register on a Load line |
  | 14 | Show a number | Toggles → bus → display, all 16 values |
  | 15 | Count to F | A 4-bit counter driving the display |
  | **Chapter 2** | **Memory & buses** | |
  | 16 | Echo | Q copies A three ticks later, with no delay part |
  | 17 | Rising edge | A one-tick flash each time A turns on |
  | 18 | Flip on press | A toggle flip-flop |
  | 19 | Count the presses | A 2-bit ripple counter on a button |
  | 20 | Bucket brigade | A 4-bit shift register |
  | 21 | Two-slot memory | Write D into the slot W picks (a tiny register file) |
  | 22 | Hold that number | Register → bus → display |
  | 23 | Bit reverser | Splits and joins rewire a bus |
  | 24 | Traffic light | A self-starting one-hot ring: red → green → amber |
  | 25 | Up and down | A 4-bit up/down counter on the display |

  Chapter 2 is graded by step scripts that keep state between steps. Levels
  that run by themselves (the traffic light and the up/down counter) are
  graded by watching them run, counting only values that hold long enough
  to ignore ripple flicker. `test/chapter2.test.js` has a reference solution
  for every level, plus near-misses that must fail: too few gates on Echo, a
  plain wire, a one-stage shift register, a bare clock, an up-only counter.

  **Scores**: a solved level shows how many gates you used (wiring, toggles,
  lamps and labels are free) and how many ticks its outputs take to settle
  in the worst case. The best of each is saved per level. Each campaign level
  then shows a one-line *what you learned*.

  `test/campaign.test.js` builds a reference solution for every level, then
  checks three things: each starter fails, each solution passes, and
  near-misses fail. The near-misses are a forbidden part, the wrong gate, a
  wire with no memory, and a display that only flickers. Level 15 only counts
  digits that hold for two ticks or more, so a ripple counter's one-tick
  carry flicker is allowed.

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
| `N` `A` `O` `X` `D` `C` | NOT · AND · OR · XOR · Delay · Clock |
| `J` `P` | SR latch · D flip-flop |
| `U` `I` `Y` `7` | Bus · Join · Split · Display (`[` `]` picks the bit for Join and Split) |
| `K` `E` | Label · Erase |
| `R` | Rotate the selected part or the part under the cursor. Otherwise it sets the facing for the next part placed. |
| Ctrl/⌘+Z · Shift+Ctrl/⌘+Z | Undo · redo |
| `[` / `]` | Lower or raise the selected part's delay or period, or the default for the next part placed |
| Hand: tap a part | Select it, so the inspector in the top bar can rotate it or change its number. `Esc` deselects and `Delete` removes it. |
| Click a part with its own tool | Toggle flips, gate turns |
| Left drag | Use the current tool. Traces paint along the drag, and fast diagonal drags fill in orthogonal steps so the trace stays connected. |
| Hand: drag / tap | Pan / flip a toggle |
| Right or middle drag | Pan |
| Wheel, trackpad pinch | Zoom around the cursor. A two-finger trackpad scroll pans. |
| Touch | One finger uses the tool; two fingers pan and pinch-zoom. A touch waits about 0.1 s (or a small drag) before painting, so starting a pinch never drops a part, and a stroke started just before a second finger lands is undone. |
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

- **Two views, one engine.** The default is a small voxel world
  (`src/ui/view3d.js`, WebGL2, no dependencies). The flat 2D board
  (`src/ui/view.js`) is a toggle (the **2D/3D** button or `V`). It's there for
  accessibility and low-power devices, and it's used automatically where WebGL2
  is missing. The choice is remembered. The simulation and input code are the
  same under both views.
- **Blocks.** Traces are low slabs. The lit part of a trace travels outward
  from the driver, and small motes drift along live wires. Gates are blocks
  with their name on the top face (turned with the camera so it stays
  readable) and a nub on the front that lights with the output. Toggles are
  levers that throw when flipped. Lamps are blocks that glow, and springs
  pulse. Bridges arch one trace over the other, and displays show their hex
  digit on top. The palette is our own: slate bodies, amber current, mint
  power, plus each gate's accent colour.
- **Camera.** Orthographic, orbiting a point on the ground. It snaps to
  isometric quarter turns (`Q` / `Shift+Q`, the turn buttons, or Alt- or
  middle-drag, which snaps back on release; hold Shift for a free angle). Two
  fingers twist it on touch. A top-down toggle is also available. Clicks and
  taps cast a ray onto the ground plane to pick a cell, so placing and erasing
  work as in 2D.
- **Speed.** Every block on screen goes into one instanced draw call (about
  1,400 boxes for the 200-gate stress board). Labels, lamp halos, hover and
  selection are drawn on the 2D canvas laid over the top, and the same adaptive
  resolution applies.

- One `<canvas>`, redrawn every `requestAnimationFrame`, sized for
  `devicePixelRatio`. Only visible cells are drawn, and traces are batched into a
  few `Path2D` strokes, so it holds 60fps.
- **Performance**. Parts are stamped from small cached sprites (keyed by their
  look, so a flickering gate swaps between two images), and part leads are
  batched into four paths. Past 250 visible traces the glow and sparks drop out.
  If frames keep running slower than ~30fps, the view lowers its render
  resolution a step at a time (down to 3/8 of 2×), and raises it again when
  there's headroom. Benchmarks: `test/perf.test.js` holds a 200-gate board
  (`stressBoard` in `examples.js`) under 1 ms a tick, and `npm run test:ui`
  checks it stays ≥30fps on a Pixel 7 profile with the CPU slowed 4×.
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
- **Phones**. Tap targets are at least 40 px on touch screens. The level card
  folds to its title on small screens. Landscape squeezes the top bar.
  `test/ui/smoke.cjs` checks four sizes (desktop, 360×640, iPhone 13, 844×390
  landscape): no sideways scroll, a one-row top bar, an on-screen dock, the
  dialog fits, and the board stays visible. It also drives real multi-touch
  events and a share round trip.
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
src/core/history.js  undo/redo over board snapshots
src/core/challenges.js grading helpers + three classic puzzles
src/core/grading.js  shared grading: starters, step scripts, part rules
src/core/campaign.js chapter 1 (15 levels) and the level list
src/core/career.js   contracts, customers, shop, payouts, save codes
src/ui/avatar.js     the founder's blocky avatar
src/core/chapter2.js chapter 2: memory and buses (10 levels)
src/core/chapter3.js chapter 3: register, RAM and ROM blocks (4 levels)
src/core/chapter4.js chapter 4: program counter, decoder, datapath
src/core/isa.js      LM-8: assembler, disassembler, reference interpreter
src/core/chapter5.js chapter 5: the whole CPU (cartridge + hidden test programs)
src/core/chapter6.js chapter 6: SIMD lanes as chips, framebuffer shaders
src/core/gpuboards.js generated reference boards for chapter 6
src/core/daily.js    puzzle of the day: seeded tables, par, grading, streaks
src/core/custom.js   player-made levels: spec, recording, grading
src/ui/maker.js      the level maker dialog
src/core/gallery.js  curated circuits for the gallery
gallery.html, src/gallery.js, gallery.json   the gallery page and its data
src/ui/storage.js    guarded localStorage (autosave + named saves)
src/core/reveal.js   progressive reveal: what HQ, the shop and the toolbar show
src/ui/demo.js       animated mini demos on contract cards
src/core/guide.js    step-by-step guides for the first contracts
src/core/names.js    display names for every part type
src/ui/coach.js      one-time tip bubbles for each new mechanic
src/core/intro.js    first-run intro checks (is it an AND gate yet?)
src/ui/tour.js       first-run intro
sw.js                offline service worker (npm run sw keeps it current)
src/ui/view.js       2D canvas renderer (fallback view)
src/ui/view3d.js     3D voxel renderer (WebGL2, instanced)
src/ui/fx.js         level intros, goal tags, solve burst, optional chime
src/ui/input.js      pointer / wheel / touch
test/engine.test.js  propagation, OR-ing, tick ordering, determinism
test/gates.test.js   truth tables, facing, delay, clock, bridge, feedback loops
test/adder.test.js   half/full adder tables, all 256 4-bit sums, ripple timing
test/serialize.test.js codes, round trips, share strings, bad input
test/sequential.test.js latch, flip-flop edges, register, counter
test/bus.test.js     bus values, join/split timing, kinds never mix, counter on a display
test/share.test.js   every part, example and level survives a link; state resumes
test/ui/smoke.cjs    browser: layouts, touch, share, first run, offline, fps (npm run test:ui;
                     screenshots in test/ui/shots/, or $SHOTS)
test/perf.test.js    benchmark: 200-gate board tick and rebuild time
test/intro.test.js   the intro's AND-gate detector
test/reveal.test.js  reveal gating (nothing locked shown) and old-save migration
test/guide.test.js   each guide solves its level using parts the player has
test/names.test.js   every part type has a name (no "New undefined")
test/sw.test.js      precache list and cache version are current
test/career.test.js  payouts, shop rules, save codes, economy tuning
test/history.test.js undo/redo, branch drop, toggle-only edits, cap
test/challenges.test.js starters fail, references pass, near-misses fail
test/campaign.test.js every level: starter fails, reference solution passes
```

## Roadmap

1. **Slice 1** (done): editor, spring/toggle/trace/lamp, tick engine, flow animation, play/pause/step.
2. **Slice 2** (done): NOT/AND/OR/XOR gates, a bridge crossing, a delay, a clock with a settable period, and the inspector.
3. **Slice 3** (done): save/load, autosave, share link, labels, half and full adders, and the 4-bit adder with a live readout and a test over all 256 input pairs.
4. **Polish** (this one): undo/redo, first-run tour, three graded challenges.
