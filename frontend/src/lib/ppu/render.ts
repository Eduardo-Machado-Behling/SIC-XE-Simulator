// Draws the picture processor from memory into RGBA pixels. Pure: the page's memory map in,
// pixels out. Missing memory bytes read as 0.

import type { PpuHardware } from "@/lib/ppu/hardware";

type Memory = ReadonlyMap<number, number>;

const rgbOf = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
];

/** The 8 palettes x 4 colours as RGB, resolved through the master palette. */
function resolvePalettes(memory: Memory, hw: PpuHardware, master: [number, number, number][]) {
    return Array.from({ length: 8 }, (_, palette) =>
        Array.from({ length: 4 }, (_, colour) => master[(memory.get(hw.palettes + palette * 4 + colour) ?? 0) & 0x3f]));
}

/** Colour indices (0 to 3) of one 8x8 tile, row by row, 64 entries. */
function tileIndices(memory: Memory, hw: PpuHardware, tile: number, into: Uint8Array) {
    const base = hw.patterns + 16 * tile;
    for (let y = 0; y < 8; y += 1) {
        const plane0 = memory.get(base + y) ?? 0;
        const plane1 = memory.get(base + 8 + y) ?? 0;
        for (let x = 0; x < 8; x += 1) {
            const bit = 7 - x;
            into[y * 8 + x] = ((plane0 >> bit) & 1) | (((plane1 >> bit) & 1) << 1);
        }
    }
}

function setPixel(out: Uint8ClampedArray, offset: number, rgb: [number, number, number]) {
    out[offset] = rgb[0];
    out[offset + 1] = rgb[1];
    out[offset + 2] = rgb[2];
    out[offset + 3] = 255;
}

/**
 * Backdrop, then the background tiles (their colour 0 shows the backdrop), then the sprites
 * from 63 down to 0 so a lower index ends on top. A sprite's colour 0 is transparent; a
 * "behind background" sprite shows only where the background pixel is colour 0.
 * `out` holds width * height * 4 bytes. A sprite's Y is its top row.
 */
export function renderFrame(memory: Memory, hw: PpuHardware, out: Uint8ClampedArray): void {
    const master = hw.master.map(rgbOf);
    const palettes = resolvePalettes(memory, hw, master);
    const backdrop = palettes[0][0];
    const control = memory.get(hw.control) ?? 0;
    const columns = hw.width >> 3;
    const rows = hw.height >> 3;
    const background = new Uint8Array(hw.width * hw.height);  // colour index of each background pixel
    const indices = new Uint8Array(64);

    for (let offset = 0; offset < hw.width * hw.height; offset += 1) setPixel(out, offset * 4, backdrop);

    if (control & 1) {
        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
                const cell = row * columns + column;
                const tile = (memory.get(hw.tileMap + cell) ?? 0) & 0xff;
                const palette = palettes[(memory.get(hw.attributes + cell) ?? 0) & 3];
                tileIndices(memory, hw, tile, indices);
                for (let y = 0; y < 8; y += 1) {
                    for (let x = 0; x < 8; x += 1) {
                        const index = indices[y * 8 + x];
                        if (index === 0) continue;
                        const pixel = (row * 8 + y) * hw.width + column * 8 + x;
                        background[pixel] = index;
                        setPixel(out, pixel * 4, palette[index]);
                    }
                }
            }
        }
    }

    if (control & 2) {
        for (let sprite = 63; sprite >= 0; sprite -= 1) {
            const base = hw.sprites + sprite * 4;
            const top = memory.get(base) ?? 0;
            if (top >= 0xf0) continue;
            const flags = memory.get(base + 2) ?? 0;
            const left = memory.get(base + 3) ?? 0;
            const palette = palettes[4 + (flags & 3)];
            tileIndices(memory, hw, (memory.get(base + 1) ?? 0) & 0xff, indices);
            for (let sy = 0; sy < 8; sy += 1) {
                const y = top + sy;
                if (y >= hw.height) break;
                const sourceY = flags & 0x80 ? 7 - sy : sy;
                for (let sx = 0; sx < 8; sx += 1) {
                    const x = left + sx;
                    if (x >= hw.width) break;
                    const index = indices[sourceY * 8 + (flags & 0x40 ? 7 - sx : sx)];
                    if (index === 0) continue;
                    const pixel = y * hw.width + x;
                    if (flags & 0x20 && background[pixel] !== 0) continue;
                    setPixel(out, pixel * 4, palette[index]);
                }
            }
        }
    }
}

/** The 256 tiles as a 16 x 16 sheet (128 x 128 pixels), drawn with one palette (0 to 7). */
export function renderTileSheet(memory: Memory, hw: PpuHardware, paletteIndex: number, out: Uint8ClampedArray): void {
    const master = hw.master.map(rgbOf);
    const palette = resolvePalettes(memory, hw, master)[paletteIndex & 7];
    const indices = new Uint8Array(64);
    for (let tile = 0; tile < 256; tile += 1) {
        tileIndices(memory, hw, tile, indices);
        const originX = (tile & 15) * 8;
        const originY = (tile >> 4) * 8;
        for (let y = 0; y < 8; y += 1) {
            for (let x = 0; x < 8; x += 1) setPixel(out, ((originY + y) * 128 + originX + x) * 4, palette[indices[y * 8 + x]]);
        }
    }
}
