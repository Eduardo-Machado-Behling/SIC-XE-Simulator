import { describe, expect, it } from "vitest";

import { captureData, emptyData, getPixel, hexOf, readPpuData, setPixel } from "@/lib/ppu/data";
import { NES_HARDWARE } from "@/lib/ppu/hardware";

describe("PPU data presets", () => {
    it("starts empty: 4096 pattern bytes, 32 palette bytes, not loaded at Run", () => {
        const data = emptyData();
        expect(data.patterns).toHaveLength(4096);
        expect(data.palettes).toHaveLength(32);
        expect(data.loadAtRun).toBe(false);
        expect(data.patterns.every((byte) => byte === 0)).toBe(true);
    });

    it("sets and reads a pixel in the two planes, leaving the others alone", () => {
        const patterns = emptyData().patterns;
        const next = setPixel(patterns, 2, 3, 1, 0b11);
        expect(next[16 * 2 + 1]).toBe(0b00010000);        // plane 0, row 1, bit 7 - 3
        expect(next[16 * 2 + 8 + 1]).toBe(0b00010000);    // plane 1
        expect(getPixel(next, 2, 3, 1)).toBe(3);
        expect(patterns[16 * 2 + 1]).toBe(0);              // the original is not changed
        const lower = setPixel(next, 2, 3, 1, 0b01);
        expect(lower[16 * 2 + 8 + 1]).toBe(0);
        expect(getPixel(lower, 2, 3, 1)).toBe(1);
        expect(getPixel(lower, 2, 4, 1)).toBe(0);
        expect(setPixel(lower, 2, 3, 1, 0).every((byte) => byte === 0)).toBe(true);
    });

    it("captures the pattern and palette memory, missing bytes as 0", () => {
        const memory = new Map<number, number>([[NES_HARDWARE.patterns + 17, 0xaa], [NES_HARDWARE.palettes + 3, 0x30]]);
        const data = captureData(memory, NES_HARDWARE);
        expect(data.patterns[17]).toBe(0xaa);
        expect(data.palettes[3]).toBe(0x30);
        expect(data.loadAtRun).toBe(false);
    });

    it("reads a stored data preset defensively", () => {
        expect(readPpuData(undefined)).toEqual(emptyData());
        expect(readPpuData({ patterns: [1, 2], palettes: "x", loadAtRun: true })).toEqual({ ...emptyData(), loadAtRun: true });
        const good = { patterns: Array(4096).fill(7), palettes: Array(32).fill(9), loadAtRun: true };
        expect(readPpuData(good)).toEqual(good);
    });

    it("writes bytes as upper-case hex pairs", () => {
        expect(hexOf([0, 1, 0xab, 255])).toBe("0001ABFF");
    });
});
