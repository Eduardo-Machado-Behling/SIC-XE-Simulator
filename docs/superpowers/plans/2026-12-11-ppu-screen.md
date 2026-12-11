# PPU Tool and Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An NES-inspired, memory-mapped picture processor: the Screen tab draws it from SIC/XE memory, the PPU tool shows its hardware preset, palettes and tiles, and (last task, if time allows) an 8×8 tile editor saves data presets that can be written into memory after every Run.

**Architecture:** Pure rendering in the frontend. `lib/ppu/render.ts` turns the memory map (the page's `Map<number, number>`) plus a hardware config into RGBA pixels; `ScreenView` paints them on a canvas once per animation frame when PPU memory changed. The PPU tool is one more registry kind (single instance). The only backend change is a `poke` command used by data presets.

**Tech Stack:** React 19 / TypeScript, Canvas 2D (`ImageData`), Vitest (jsdom: test the pure renderer, stub the canvas), C++ for `poke`.

**Spec:** [2026-12-11-tools-design.md](../specs/2026-12-11-tools-design.md), section 3. Depends on the tools framework and bottom-panel plans (on this branch).

## Global Constraints

- Memory map, attribute and sprite formats, palette rules, control register: **exactly** the spec's table (tile map `80000`, attributes `80400`, sprites `80800`, palettes `81000`, patterns `82000`, control `83000`).
- Tile pixel (x, y) of tile t: plane 0 byte `pat + 16t + y`, plane 1 byte `pat + 16t + 8 + y`; bit `7 − x` of each; colour index = plane0bit | plane1bit << 1 (NES 2bpp planar).
- Draw order: backdrop (palette 0 colour 0) → background tiles (colour 0 of a tile shows the backdrop) → sprites in table order with lower index on top (draw from 63 down to 0); "behind background" sprites appear only where the background pixel is colour 0; sprite colour 0 is transparent. Control bit 0 off → no background; bit 1 off → no sprites. Missing memory bytes read as 0.
- Built-in hardware preset "NES": width 256, height 240, the addresses above, `master: string[64]` of `#rrggbb` approximating the 2C02 (any faithful published approximation; cite the source in a comment).
- Screen: canvas sized 256×240, CSS-scaled by the largest integer that fits the panel (minimum 1), centred, `image-rendering: pixelated`, black letterbox; `tabIndex=0` so it can take focus for the controller; a focus ring.
- Redraw throttling: at most once per animation frame, and only when a memory write touched a PPU region since the last frame (or the hardware config changed).
- PPU tool: single instance; tab shows the hardware `PresetSelect` (kind `ppu-hardware`), the 8 palettes as swatches with their master indices, the tile sheet (16×16 tiles, palette chooser), and (Task 3) the tile editor.
- `poke` command: `poke <hex address> <hex bytes>` (address 1–6 hex digits inside memory, bytes an even number of hex digits, 1–8192 bytes); writes with `MemoryWrite` events; result = the batch's events; then moves the Step Back floor to after it if the step-back feature is present (on this branch it is not; leave a TODO comment naming `m_stepBackFloor`). Errors (exact): `poke takes an address and an even number of hex digits`, `poke goes past the end of memory`.
- UI strings in both languages; no new dependencies; commits `[Feat]/[Test]`, **no Co-Authored-By or any Claude attribution line**. Agent B's worktree and ports; stock `api.exe`.

## Baseline
The end of the Controller/Clock plan.

## Review Focus
1. **Renderer correctness:** a known tile (checkerboard of the 4 colour indices) at map cell (0,0) with palette 1 renders the exact RGBA expected; a flipped sprite and a "behind background" sprite render as specified. Task 1.
2. **Performance:** a full-screen tile-map change (960 writes) renders in under 8 ms in the unit benchmark (jsdom timing is indicative; record the number). Task 1.
3. **No PPU tool:** the Screen tab keeps the placeholder; adding the tool shows the canvas without a reload. Task 2.
4. **Load at Run:** a data preset marked "load at Run" is poked after every successful Run, before the first Step/Continue. Task 3.
5. **Editor edits never touch memory directly** — only through the preset and `poke`. Task 3.

---

### Task 1: Renderer and the "NES" preset
**Files:** create `frontend/src/lib/ppu/hardware.ts` (types + the NES built-in), `frontend/src/lib/ppu/render.ts` (`renderFrame(memory: ReadonlyMap<number, number>, hw: PpuHardware, out: Uint8ClampedArray): void`) + `render.test.ts`.
- [ ] Failing tests for every rule in Global Constraints (backdrop, tile colours, attribute palette, sprite flip H/V, transparency, behind-background, control bits, hidden sprite Y ≥ F0, missing bytes = 0) and the timing check → implement → commit `[Feat]: Render the NES-inspired PPU from memory`.

### Task 2: Screen tab and the PPU tool
**Files:** `frontend/src/components/ScreenView.tsx` (+ test with a stubbed canvas), `BottomPanel` usage in `EditorPage.tsx` (pass `screen={<ScreenView …/>}` when a PPU tool exists), `frontend/src/components/tools/PpuTab.tsx` (+ test), registry (`ppu`, single), dirty tracking of PPU regions in the page's memory updates (from `applyExecutionEvents` / lean batches), i18n.
- [ ] Failing tests (placeholder vs canvas; redraw only when PPU memory changed; integer scaling; focusable canvas; tab shows palettes and tile sheet; preset selection changes the hardware) → implement → vitest/tsc/lint → commit `[Feat]: Draw the Screen tab and add the PPU tool`.

### Task 3 (if time allows): Tile editor, data presets and `poke`
**Files:** backend `poke` (DLL or host — host is enough: write through the memory accessor; `Simulator::poke(address, bytes)`), `Server.cpp`, API suite `ws-poke.js`; frontend `frontend/src/components/tools/TileEditor.tsx` (+ test), data presets (kind `ppu-data`: `{ patterns: number[4096], palettes: number[32], loadAtRun: boolean }`), "Capture from memory" button (fills a new data preset from the current pattern/palette memory), the page pokes `loadAtRun` presets after each successful Run (patterns to `82000`, palettes to `81000`).
- [ ] Failing tests (API: poke writes and both errors; editor: click sets a pixel in the selected colour, edits mark the preset modified; capture; load-at-Run sends the two pokes in order after Run) → implement → all suites → commit `[Feat]: Edit tiles into data presets and load them at Run`.

## Report back (fixed format)
1. Tasks and commits (say plainly if Task 3 was not reached). 2. CTest/API/vitest/tsc/lint vs baseline. 3. Deviations. 4. Open problems (Review Focus; headless-Edge screenshot of the Screen showing a test pattern program if you can — write a tiny program that fills the tile map and palettes, Run it, Continue, screenshot). 5. `git diff --stat <commit before Task 1>..HEAD`.
