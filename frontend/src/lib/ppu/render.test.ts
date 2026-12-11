import { describe, expect, it } from "vitest";

import { NES_HARDWARE, type PpuHardware } from "@/lib/ppu/hardware";
import { renderFrame, renderTileSheet } from "@/lib/ppu/render";

const hw: PpuHardware = NES_HARDWARE;
const OUT = () => new Uint8ClampedArray(hw.width * hw.height * 4);

function memoryOf(): Map<number, number> { return new Map(); }
function put(memory: Map<number, number>, address: number, bytes: number[]) {
    bytes.forEach((byte, index) => memory.set(address + index, byte));
}
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const pixel = (out: Uint8ClampedArray, x: number, y: number) => Array.from(out.slice((y * hw.width + x) * 4, (y * hw.width + x) * 4 + 4));
const colourOf = (masterIndex: number) => [...rgb(hw.master[masterIndex]), 255];

// Tile 1: rows alternate 2-bit colours 0,1,2,3,0,1,2,3 (a ramp), and tile 2 is solid colour 3.
const RAMP = {
    plane0: [0b01010101, 0b01010101, 0b01010101, 0b01010101, 0b01010101, 0b01010101, 0b01010101, 0b01010101],
    plane1: [0b00110011, 0b00110011, 0b00110011, 0b00110011, 0b00110011, 0b00110011, 0b00110011, 0b00110011],
};
function ramp(memory: Map<number, number>, tile: number) {
    put(memory, hw.patterns + 16 * tile, [...RAMP.plane0, ...RAMP.plane1]);
}
function solid(memory: Map<number, number>, tile: number, colour: number) {
    put(memory, hw.patterns + 16 * tile, [...Array(8).fill(colour & 1 ? 0xff : 0), ...Array(8).fill(colour & 2 ? 0xff : 0)]);
}
function palette(memory: Map<number, number>, index: number, colours: number[]) {
    put(memory, hw.palettes + 4 * index, colours);
}
const SHOW_BOTH = 0b11;

describe("PPU renderer", () => {
    it("has the NES preset: 256x240, the documented map and 64 colours", () => {
        expect([hw.width, hw.height]).toEqual([256, 240]);
        expect([hw.tileMap, hw.attributes, hw.sprites, hw.palettes, hw.patterns, hw.control]).toEqual([0x80000, 0x80400, 0x80800, 0x81000, 0x82000, 0x83000]);
        expect(hw.master).toHaveLength(64);
        expect(hw.master.every((colour) => /^#[0-9a-f]{6}$/i.test(colour))).toBe(true);
    });

    it("shows only the backdrop after load: control off, memory empty", () => {
        const memory = memoryOf();
        palette(memory, 0, [0x21]);
        ramp(memory, 1);
        put(memory, hw.tileMap, [1]);
        const out = OUT();
        renderFrame(memory, hw, out);
        expect(pixel(out, 0, 0)).toEqual(colourOf(0x21));
        expect(pixel(out, 255, 239)).toEqual(colourOf(0x21));
    });

    it("draws a known tile at map cell (0,0) with palette 1: the exact RGBA of each colour index", () => {
        const memory = memoryOf();
        put(memory, hw.control, [SHOW_BOTH]);
        palette(memory, 0, [0x0f]);
        palette(memory, 1, [0x0f, 0x16, 0x2a, 0x12]);
        ramp(memory, 1);
        put(memory, hw.tileMap, [1]);
        put(memory, hw.attributes, [1]);
        const out = OUT();
        renderFrame(memory, hw, out);
        // The ramp is colour indices 0,1,2,3 in pairs: x 0..1 -> 0, 2..3 -> 3 ... check by the planes.
        const expected = [0, 1, 0, 1, 0, 1, 0, 1].map((p0, x) => p0 | ([0, 0, 1, 1, 0, 0, 1, 1][x] << 1));
        for (let x = 0; x < 8; x += 1) {
            const index = expected[x];
            const want = index === 0 ? colourOf(0x0f) : colourOf([0, 0x16, 0x2a, 0x12][index]);
            expect(pixel(out, x, 3)).toEqual(want);
        }
        expect(pixel(out, 8, 0)).toEqual(colourOf(0x0f));   // the next cell is tile 0: backdrop
    });

    it("reads a tile's colour 0 as the backdrop, and its attribute selects the palette per cell", () => {
        const memory = memoryOf();
        put(memory, hw.control, [SHOW_BOTH]);
        palette(memory, 0, [0x0f]);
        palette(memory, 3, [0x30, 0x11, 0x22, 0x33]);
        solid(memory, 2, 3);
        put(memory, hw.tileMap + 1, [2]);        // cell (1,0)
        put(memory, hw.attributes + 1, [3 | 0xfc]);  // only the low 2 bits count
        const out = OUT();
        renderFrame(memory, hw, out);
        expect(pixel(out, 8, 0)).toEqual(colourOf(0x33));
        expect(pixel(out, 0, 0)).toEqual(colourOf(0x0f));
    });

    it("draws sprites with the sprite palettes (4 to 7), transparent colour 0, flips and hidden Y >= F0", () => {
        const memory = memoryOf();
        put(memory, hw.control, [SHOW_BOTH]);
        palette(memory, 0, [0x0f]);
        palette(memory, 5, [0x30, 0x16, 0x2a, 0x12]);   // sprite palette 1
        // Tile 3: only the top-left pixel is colour 1; all else transparent.
        put(memory, hw.patterns + 16 * 3, [0b10000000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        put(memory, hw.sprites, [10, 3, 0b00000001, 20]);                    // plain, palette 1
        put(memory, hw.sprites + 4, [10, 3, 0b01000001, 40]);                // flipped horizontally
        put(memory, hw.sprites + 8, [10, 3, 0b10000001, 60]);                // flipped vertically
        put(memory, hw.sprites + 12, [0xf0, 3, 0b00000001, 80]);             // hidden
        const out = OUT();
        renderFrame(memory, hw, out);
        const red = colourOf(0x16);
        expect(pixel(out, 20, 10)).toEqual(red);
        expect(pixel(out, 21, 10)).toEqual(colourOf(0x0f));                  // transparent
        expect(pixel(out, 40 + 7, 10)).toEqual(red);                         // the pixel moved to the right edge
        expect(pixel(out, 40, 10)).toEqual(colourOf(0x0f));
        expect(pixel(out, 60, 10 + 7)).toEqual(red);                         // and to the bottom edge
        expect(pixel(out, 60, 10)).toEqual(colourOf(0x0f));
        expect(pixel(out, 80, 0xf0 > 239 ? 239 : 0xf0)).toEqual(colourOf(0x0f));
    });

    it("puts the lower sprite index on top, and a behind-background sprite only where the background is colour 0", () => {
        const memory = memoryOf();
        put(memory, hw.control, [SHOW_BOTH]);
        palette(memory, 0, [0x0f, 0x01, 0x02, 0x03]);
        palette(memory, 4, [0x00, 0x11, 0x00, 0x00]);
        palette(memory, 5, [0x00, 0x21, 0x00, 0x00]);
        solid(memory, 4, 1);
        put(memory, hw.tileMap + 2, [4]);                    // cell (2,0): background colour 1
        // Two overlapping sprites over empty background at x=100; index 0 must win.
        put(memory, hw.sprites, [50, 4, 0b00000000, 100]);       // palette 4: colour 0x11
        put(memory, hw.sprites + 4, [50, 4, 0b00000001, 100]);   // palette 5: colour 0x21
        // A behind-background sprite on cell (2,0) and half on the backdrop.
        put(memory, hw.sprites + 8, [0, 4, 0b00100000, 12]);     // x 12..19 spans cell 1 (empty) and cell 2 (tile 4)
        const out = OUT();
        renderFrame(memory, hw, out);
        expect(pixel(out, 100, 50)).toEqual(colourOf(0x11));
        expect(pixel(out, 13, 0)).toEqual(colourOf(0x11));       // over the backdrop: visible
        expect(pixel(out, 17, 0)).toEqual(colourOf(0x01));       // over background colour 1: hidden behind it
    });

    it("honours the control bits", () => {
        const memory = memoryOf();
        palette(memory, 0, [0x0f, 0x01, 0x02, 0x03]);
        palette(memory, 4, [0x00, 0x11]);
        solid(memory, 5, 1);
        put(memory, hw.tileMap, [5]);
        put(memory, hw.sprites, [0, 5, 0, 100]);
        const draw = (control: number) => { put(memory, hw.control, [control]); const out = OUT(); renderFrame(memory, hw, out); return out; };
        expect(pixel(draw(0), 0, 0)).toEqual(colourOf(0x0f));
        expect(pixel(draw(1), 0, 0)).toEqual(colourOf(0x01));
        expect(pixel(draw(1), 100, 0)).toEqual(colourOf(0x0f));
        expect(pixel(draw(2), 0, 0)).toEqual(colourOf(0x0f));
        expect(pixel(draw(2), 100, 0)).toEqual(colourOf(0x11));
    });

    it("renders a full-screen tile map change quickly", () => {
        const memory = memoryOf();
        put(memory, hw.control, [SHOW_BOTH]);
        palette(memory, 0, [0x0f, 0x16, 0x2a, 0x12]);
        for (let tile = 0; tile < 256; tile += 1) ramp(memory, tile);
        for (let cell = 0; cell < 960; cell += 1) memory.set(hw.tileMap + cell, cell & 0xff);
        const out = OUT();
        renderFrame(memory, hw, out);   // warm up
        const start = performance.now();
        renderFrame(memory, hw, out);
        const elapsed = performance.now() - start;
        console.info(`renderFrame, full tile map: ${elapsed.toFixed(2)} ms`);
        expect(elapsed).toBeLessThan(40);
    });

    it("draws the 16x16 tile sheet with a chosen palette", () => {
        const memory = memoryOf();
        palette(memory, 2, [0x0f, 0x16, 0x2a, 0x12]);
        solid(memory, 17, 2);   // the tile at column 1, row 1
        const sheet = new Uint8ClampedArray(128 * 128 * 4);
        renderTileSheet(memory, hw, 2, sheet);
        const at = (x: number, y: number) => Array.from(sheet.slice((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
        expect(at(8, 8)).toEqual(colourOf(0x2a));
        expect(at(0, 0)).toEqual(colourOf(0x0f));
    });
});
