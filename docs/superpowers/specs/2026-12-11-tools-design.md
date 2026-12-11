# Tools (external devices), presets, PPU and speed — design

Status: written with the user on 2026-12-11 (requirements in the conversation and `resources/videos/tools-requirements.md`); calls marked "our call" were made by Claude under the user's overnight delegation and are listed for the user's review.

## Intent and why
The final showcase is **FAuLLty**, an original falling-block game running on a fictional NES-inspired console whose CPU is SIC/XE. The console's devices (controller, clock, picture processor) become **tools**: tabs in the right panel that the user adds, configures, saves with the project and reuses through presets. The same tools also make the "Interrupts" default project interactive. The game must run for minutes on a weak VPS, so speed and memory need work too.

## Goals
1. **Tools framework** (frontend): scrollable right-panel tabs, "+" add button, fuzzy finders, persistence per project, presets.
2. **Controller** and **Clock** tools, with a generic backend device API, raising I/O interrupts.
3. **PPU** tool and the **Screen** tab: an NES-inspired, memory-mapped picture processor, an "NES" preset, viewers and a tile editor with data presets.
4. **Speed and memory:** a lean batch mode for continuous runs, an undo limit set by environment variable, an optimised build.

## Non-goals
- Sound (APU), scrolling, 8×16 sprites, per-scanline effects, sprite-0 hit, DMA/channels.
- Sharing presets between machines or users (they live in the browser).
- A sprite editor beyond 8×8 tiles; animation tools.

## Anti-goals
- Anything that changes how existing programs behave when no tool is added.
- Copying a real console's branding or a real game's look.

## 1. Framework (frontend)

### Right panel
- The tab bar (`Tabs`, used by `ExecutionView`) scrolls horizontally when tabs overflow (wheel and drag; the selected tab is scrolled into view). A "+" button sits at its right end, outside the scroll area.
- Tabs: the **essentials** CPU, Assembler, Macros, Linker (always present, no ✕), then the project's tools in the order added, each with a ✕ next to its name (removing asks for confirmation when the tool has unsaved edits; our call: no confirmation otherwise).
- A tool tab's label is the tool name plus its device number when it has one: "Controller (10)", "Clock (20)", "PPU".

### Finders (cmdk, already used by the command palette)
- **Add Tool:** the "+" button and the palette command "Add Tool" (pt "Adicionar ferramenta") open a fuzzy finder grouped as a tree: group "Devices" (pt "Dispositivos") with Controller, Clock, PPU. Picking one adds it with defaults and selects its tab. Several Controllers/Clocks are allowed (different device numbers); one PPU per project (our call).
- **Ctrl+O:** a fuzzy finder over every right-panel tab (essentials and tools); picking one selects it. Also a palette command "Go to tab" (pt "Ir para aba"). Ctrl+O's browser default is prevented.

### Persistence
- Per project in `localStorage` key `sicxe.tools.<projectId>`: `[{ "id": string, "kind": "controller" | "clock" | "ppu", "config": {...} }]`. Restored when the project opens; malformed data reads as no tools.
- A default project can ship a tool setup: it is written to that key when the project is created (FAuLLty and Interrupts).

### Presets
- A reusable `PresetSelect` component: a dropdown listing built-in presets (locked: no ✕, no globe), project presets and global presets.
- Each non-built-in option has, on its right, a **globe** toggle (on = shared by every project, off = this project only) and a **delete** icon (with confirmation).
- Typing a name that does not exist shows "Save as preset “<name>”" (pt "Salvar como predefinição “<nome>”"); choosing it saves the current config under that name (project scope by default).
- Storage: `sicxe.presets.<kind>.<projectId>` and `sicxe.presets.<kind>.global`, each `[{ "name", "data" }]`. Kinds: `controller` (key maps), `ppu-hardware`, `ppu-data`.
- Selecting a preset applies it to the tool's config; editing afterwards marks it modified (an asterisk) until saved again.

## 2. Controller and Clock

### Backend device API (generic, in the DLL's `Devices`)
- New WebSocket commands (our call, text like the others):
  - `device attach <dev> latch|clock` — connects device `<dev>` (2 hex digits). `latch`: `RD` returns the latched byte without blocking, `TD` sets CC `<` (ready), `WD` stores into the latch. `clock`: `RD` returns 0, `TD` ready, `WD` ignored.
  - `device detach <dev>`; `device set <dev> <hh>` (latch value).
  - Errors: unknown kind, a device already attached, F1/05 (reserved for the terminal), bad hex: "device <dev> cannot be attached as <kind>" and similar exact messages chosen by the builder and tested.
- Attachments survive load/reset (they are hardware), are cleared by `clear` only if the frontend reattaches (our call: the frontend reattaches every tool after every successful Run, so the backend can simply clear them on load).
- Signals: the frontend raises interrupts with the interrupts feature's `interrupt <dev>` command (built on the other branch; until merged, the frontend's calls are mocked in tests and the command reports an error at runtime, which the tool shows as a warning).

### Controller tool
- Config: device number (default `10`), key map, trigger (`press` | `release` | `change`, default `change`).
- Buttons and bits (our call): A bit 0, B 1, Select 2, Start 3, Up 4, Down 5, Left 6, Right 7. Default keys: A = X, B = Z, Select = Shift, Start = Enter, the arrow keys. Esc cannot be mapped (reserved for leaving full screen). A key can map to one button only.
- Keys are captured while the **Screen** tab is focused (click on it) or maximised, so typing in the editor or terminal never moves the game.
- On a key event that matches the trigger, the frontend sends `device set <dev> <byte>` and `interrupt <dev>`. At most one pair per animation frame (coalesced to the latest byte).
- The tab shows the live button byte (8 lit boxes) and a "Press a key…" capture flow for remapping. Key maps use `PresetSelect` (kind `controller`).

### Clock tool
- Config: device number (default `20`), frequency in Hz (1–1000, default 60), on/off (default on).
- While the run loop is running or the CPU is idle (not paused), before each frame's batch the frontend sends `interrupt <dev>` if at least one tick is due by wall-clock time since the last one (several due ticks coalesce, as pending flags do).
- The tab shows ticks sent and the measured rate.

## 3. PPU and Screen

### Memory map (our call, NES-inspired, inside SIC/XE's 1 MB)
| Address | Size | Content |
|---|---|---|
| `80000`–`803BF` | 960 | tile map 32×30, one byte per cell = tile index, row-major |
| `80400`–`807BF` | 960 | attribute per cell: low 2 bits = background palette 0–3 |
| `80800`–`808FF` | 256 | 64 sprites × {Y, tile, attributes, X}; attributes bits 0–1 = sprite palette 0–3 (palettes 4–7), bit 6 = flip horizontally, bit 7 = flip vertically, bit 5 = behind background; Y ≥ `F0` hides the sprite |
| `81000`–`8101F` | 32 | 8 palettes × 4 colours (0–3 background, 4–7 sprites); each byte = index into the 64-colour master palette; colour 0 of palette 0 is the backdrop; colour 0 of sprite palettes is transparent |
| `82000`–`82FFF` | 4096 | 256 tiles × 16 bytes, NES 2-bit planar (8 bytes plane 0, 8 bytes plane 1), shared by background and sprites |
| `83000` | 1 | control: bit 0 show background, bit 1 show sprites (0 after load: the backdrop only) |

### "NES" hardware preset (built-in)
256×240, 8×8 tiles, the map above, and a 64-colour master palette approximating the NES 2C02 (hardware data, not a game's art). Custom hardware presets may change the base addresses and the master palette (validated: regions inside memory, non-overlapping).

### Screen tab
- A canvas, integer-scaled to fit, `image-rendering: pixelated`, redrawn at most once per animation frame when the memory map changed inside the PPU regions (the frontend already holds memory from `MemoryWrite` events and lean batches).
- Without a PPU tool, the existing placeholder stays.

### PPU tool tab
- Hardware `PresetSelect` (kind `ppu-hardware`; built-in "NES").
- Viewers: palettes (8×4 swatches), tile sheet (16×16 tiles drawn with a chosen palette).
- **Tile editor** (last task, done if time allows): pick a tile, an 8×8 grid, click to set the selected colour 0–3; edits go to a **data preset** (kind `ppu-data`: the 4096 pattern bytes + 32 palette bytes). A data preset marked "load at Run" is written into memory after every successful Run with a new command `poke <hex address> <hex bytes>` (our call; it emits `MemoryWrite` events and moves the Step Back floor after it).

## 4. Speed and memory (agent A's branch, after interrupts)
- **Lean batches:** `step <n> lean` returns, instead of every event, a summary: the final value of each register changed, the coalesced memory ranges changed (current bytes), and the events the frontend acts on (`DeviceWrite`, `InputRequested`, `ProgramHalted`, `BreakpointHit`, `InterruptTaken`, `CpuIdle`, errors). The run loop uses lean mode above 60 instructions/s (our call) and keeps full batches for single Step and slow speeds, so the trace still shows.
- **Undo limit:** environment variable `SICXE_UNDO_LIMIT` (whole number of instructions, default **100**, decided with the user for the weak VPS; 0 disables Step Back). Events older than the last N completed instructions are dropped; the Step Back floor moves with them. Memory stays bounded however long the program runs.
- **Build:** the backend is built with optimisation (`-DCMAKE_BUILD_TYPE=RelWithDebInfo` in the worktrees, Release on Render); document it. Target (our call): at least 200,000 instructions/s locally in lean mode at MAX.

## Approaches
1. **Frontend-configured tools, thin generic backend devices (chosen):** the UI, presets and timing live in the browser; the backend only knows "latch" and "clock" devices and interrupt signals. Keeps the DLL faithful and small.
2. Tools as backend plug-ins: rejected; more protocol, and the UI state (key maps, presets) belongs to the browser anyway.
3. PPU rendering in the backend (sending frames): rejected; the frontend already holds memory, and sending frames would cost more bandwidth than memory deltas.

## Left to the builder
Component structure, exact styling (zinc theme, like the speed panel), how the tile sheet is drawn, the exact error strings not fixed above (tested), the master palette's RGB values (any faithful 2C02 approximation).
