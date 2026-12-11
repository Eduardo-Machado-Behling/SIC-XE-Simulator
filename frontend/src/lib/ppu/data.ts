// A PPU data preset: the 4096 pattern bytes and the 32 palette bytes, and whether to write
// them into memory after every Run.

import type { PpuHardware } from "@/lib/ppu/hardware";

export type PpuData = { patterns: number[]; palettes: number[]; loadAtRun: boolean };

export const PATTERN_BYTES = 4096;
export const PALETTE_BYTES = 32;

export function emptyData(): PpuData {
    return { patterns: Array(PATTERN_BYTES).fill(0), palettes: Array(PALETTE_BYTES).fill(0), loadAtRun: false };
}

const isBytes = (value: unknown, length: number): value is number[] =>
    Array.isArray(value) && value.length === length && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255);

/** A stored data preset, with whatever is malformed replaced by zeros. */
export function readPpuData(value: unknown): PpuData {
    const data = emptyData();
    if (value === null || typeof value !== "object") return data;
    const stored = value as Record<string, unknown>;
    return {
        patterns: isBytes(stored.patterns, PATTERN_BYTES) ? stored.patterns : data.patterns,
        palettes: isBytes(stored.palettes, PALETTE_BYTES) ? stored.palettes : data.palettes,
        loadAtRun: stored.loadAtRun === true,
    };
}

/** The pattern and palette memory as it is now (missing bytes are 0). */
export function captureData(memory: ReadonlyMap<number, number>, hw: PpuHardware): PpuData {
    const read = (base: number, length: number) => Array.from({ length }, (_, index) => (memory.get(base + index) ?? 0) & 0xff);
    return { patterns: read(hw.patterns, PATTERN_BYTES), palettes: read(hw.palettes, PALETTE_BYTES), loadAtRun: false };
}

/** Colour index (0 to 3) of pixel (x, y) of a tile. */
export function getPixel(patterns: number[], tile: number, x: number, y: number): number {
    const base = 16 * tile + y;
    return ((patterns[base] >> (7 - x)) & 1) | (((patterns[base + 8] >> (7 - x)) & 1) << 1);
}

/** A copy of the patterns with pixel (x, y) of a tile set to a colour index. */
export function setPixel(patterns: number[], tile: number, x: number, y: number, colour: number): number[] {
    const next = [...patterns];
    const base = 16 * tile + y;
    const mask = 1 << (7 - x);
    next[base] = colour & 1 ? next[base] | mask : next[base] & ~mask;
    next[base + 8] = colour & 2 ? next[base + 8] | mask : next[base + 8] & ~mask;
    return next;
}

export const hexOf = (bytes: number[]): string => bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
