import { describe, expect, it } from "vitest";

import { eventsTouchPpu, NES_HARDWARE, readHardware, validateHardware } from "@/lib/ppu/hardware";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";

const write = (address: number, count = 1): ExecutionEvent =>
    ({ type: "MemoryWrite", address, bytes: Array(count).fill(1), value: 0, old_bytes: [], old_value: 0 });

describe("PPU hardware", () => {
    it("notices memory writes that touch a PPU region, however they overlap it", () => {
        const hw = NES_HARDWARE;
        expect(eventsTouchPpu([write(0x80000)], hw)).toBe(true);        // first tile cell
        expect(eventsTouchPpu([write(0x7ffff, 2)], hw)).toBe(true);     // starts just before, ends inside
        expect(eventsTouchPpu([write(0x82fff)], hw)).toBe(true);        // last pattern byte
        expect(eventsTouchPpu([write(0x83000)], hw)).toBe(true);        // control
        expect(eventsTouchPpu([write(0x83001)], hw)).toBe(false);
        expect(eventsTouchPpu([write(0x1000, 64)], hw)).toBe(false);
        expect(eventsTouchPpu([{ type: "MemoryCleared" }], hw)).toBe(true);
        expect(eventsTouchPpu([{ type: "ProgramHalted" }], hw)).toBe(false);
    });

    it("reads a stored hardware defensively", () => {
        expect(readHardware(undefined)).toBe(NES_HARDWARE);
        expect(readHardware({ ...NES_HARDWARE, master: ["#000000"] })).toBe(NES_HARDWARE);
        const custom = { ...NES_HARDWARE, patterns: 0x90000 };
        expect(readHardware(custom)).toEqual(custom);
    });

    it("validates a hardware: regions inside memory and not overlapping", () => {
        expect(validateHardware(NES_HARDWARE, 1 << 20)).toBeNull();
        expect(validateHardware({ ...NES_HARDWARE, patterns: 0xff800 }, 1 << 20)).toBe("outside");
        expect(validateHardware({ ...NES_HARDWARE, attributes: NES_HARDWARE.tileMap + 100 }, 1 << 20)).toBe("overlap");
        expect(validateHardware({ ...NES_HARDWARE, control: NES_HARDWARE.palettes + 3 }, 1 << 20)).toBe("overlap");
    });
});
