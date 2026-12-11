# FAuLLty — the showcase game (T3) — design

Status: approved by the user on 2026-12-11 ("LGTM"); every rule below not quoted from the user is Claude's call, for the user's review.

## Intent and why
The video's closing scene: a real-time game running on our simulator as if SIC/XE were the CPU of an NES-inspired console. It must make "we built a real machine and a real toolchain" obvious in seconds, and it exercises all four components: macros, the assembler (with literals), the linker (several modules) and the loader/executor (interrupts, devices, the PPU).

## Goals
- A complete, playable **classic 4-cell falling-block game** (the user chose classic pieces): 10×20 board, the 7 pieces, rotation both ways, left/right, soft drop, hard drop, line clears, score, lines, level and speed, next-piece preview, game over and restart.
- **Our own identity:** the name **FAuLLty** (written exactly like this), our own palette, our own scoring and our own title screen. **Not** the Tetris name, logo, music, the Tetris Guideline piece colours (cyan I, yellow O, purple T, green S, red Z, blue J, orange L), its scoring table, its 7-bag randomiser or its rotation system.
- Runs on the tools: Controller on device `10`, Clock on device `20` at 60 Hz, PPU with the "NES" preset; interrupts drive input and timing.
- Ships as a **third default project "FAuLLty"** with its tool setup, playable on the first visit.
- Deterministic under test: given a seed and a scripted controller sequence, the board, score and lines are predictable (an API test proves it).

## Non-goals
Sound, music, high-score persistence, two players, hold piece, ghost piece, wall-kick tables, animations beyond line-clear blinking.

## Game rules (our calls)
- **Board:** 10 columns × 20 visible rows; a piece spawns centred at the top (columns 3–6), rotation state 0.
- **Pieces:** I, O, T, S, Z, J, L as 4 cells in a 4×4 box; 4 rotation states each, stored as tables (cell offsets) in `pieces.asm`. Rotation: A = clockwise, B = counter-clockwise; if the rotated piece collides, try one column left, then one right; otherwise the rotation is refused (our simple kick).
- **Moves:** Left/Right move one column per press, and repeat every 6 frames after a 16-frame hold. Down = soft drop (one row per frame while held, 1 point per row). Up = hard drop (instant, 2 points per row).
- **Gravity:** frames per row = max(48 − 4 × level, 4) (our formula). A piece locks when it cannot fall at the next gravity step (no lock delay).
- **Lines:** full rows blink for 12 frames, then are removed and the rows above fall. Score per clear = lines² × 50 × (level + 1) (our table: 50, 200, 450, 800 at level 0). Level = lines ÷ 10 (starting at 0, maximum 15).
- **Randomiser:** a 16-bit Galois LFSR (taps 0xB400) advanced every frame, seeded by the frame counter when Start is pressed on the title screen; each new piece takes `LFSR mod 7` and rerolls once if it equals the previous piece (our call).
- **Screens:** title ("FAuLLty", "PRESS START"), playing, paused (Start toggles, "PAUSED"), game over ("GAME OVER", final score, "PRESS START" to return to the title).
- **Layout (32×30 tiles):** board at tile columns 11–20, rows 5–24 with a 1-tile frame; on the right, the next piece, SCORE (6 digits), LINES (3 digits), LEVEL (2 digits); the title at the top.
- **Look:** our own 8×8 tiles: a bevelled block in each of 4 background palettes (pieces map to 4 colour families of our palette, two pieces per family plus one alone, deliberately not the Guideline colours), a frame tile, a dark backdrop, and a font of 0–9, A–Z and a few symbols drawn by us. The tiles and palettes are data in the program (`ORG` into the pattern table and palettes), so the game is self-contained without a data preset.

## Program structure (the toolchain showcase)
Linked modules, each a control section with EXTDEF/EXTREF in both directions:
- `main.asm` (ENTRY): work areas (`ORG` at `0x190`, I/O new SW/PC), enabling interrupts with `LPS`, the frame loop (sleep in IDLE until an interrupt, then run one frame), the game state machine.
- `input.asm`: the I/O-interrupt handler, dispatching by ICODE (channel 1 = controller: `RD` device 10 into the button byte; channel 2 = clock: frame counter + 1); edge detection (pressed this frame) and auto-repeat.
- `board.asm`: the 10×20 board array, collision test, lock, full-row detection and removal.
- `pieces.asm`: the rotation tables and spawn.
- `render.asm`: writes only changed cells into the tile map and attributes; the score/lines/level digits; the screens' text.
- `gfx.asm`: the tile patterns and palettes (data placed by `ORG 0x82000` / `ORG 0x81000`); turns the PPU on (`0x83000`).
- `rng.asm`: the LFSR.
Macros (`MCDEFN`) for repeated idioms, e.g. setting a tile at (row, column), drawing a number; literals (`=X'…'`, `=C'…'`) for constants and text; `.SER` labels in macros with loops.

## Constraints
- Per-frame work stays under ~4,000 instructions in the worst case (a line clear redraws the board) and ~1,000 typically, so it runs at 60 frames/s with lean batches (tools design §4) on a local machine.
- Depends on: interrupts (A), Controller/Clock/PPU tools and the Screen tab (B), lean batches and the undo limit (A). Implemented after both branches are merged.

## Approaches
1. **Native SIC/XE game on our console (chosen; the user's direction).**
2. Emulating another console's CPU (CHIP-8): set aside by the user in favour of a native game.

## Left to the builder
Tile art details, exact text positions within the stated layout, internal data layouts, and macro names — as long as the rules above hold and the API test proves determinism.
