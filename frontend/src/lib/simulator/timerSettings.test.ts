import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TIMER_BASE, readTimerBase, writeTimerBase } from "@/lib/simulator/timerSettings";

describe("timer base settings", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it("default to 1 instruction per timer millisecond", () => {
        expect(DEFAULT_TIMER_BASE).toBe(1);
        expect(readTimerBase("none")).toBe(1);
    });

    it("are kept per project", () => {
        writeTimerBase("one", 250);
        expect(readTimerBase("one")).toBe(250);
        expect(readTimerBase("two")).toBe(1);
    });

    it("fall back to 1 when the stored value is unusable", () => {
        for (const raw of ["abc", "0", "-3", "1000001", "2.5", "{}"]) {
            localStorage.setItem("sicxe.timerbase.p", raw);
            expect(readTimerBase("p")).toBe(1);
        }
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(readTimerBase("p")).toBe(1);
        expect(() => writeTimerBase("p", 5)).not.toThrow();
    });
});
