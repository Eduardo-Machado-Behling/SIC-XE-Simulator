import { describe, expect, it } from "vitest";

import { createTicker, defaultClockConfig, isHz, readClockConfig } from "@/lib/tools/clock";

describe("clock logic", () => {
    it("ticks once per period at 60 Hz, never faster", () => {
        const ticker = createTicker();
        expect(ticker.due(0, 60)).toBe(false);          // the first look only starts the clock
        expect(ticker.due(10, 60)).toBe(false);
        expect(ticker.due(16, 60)).toBe(false);          // 16 ms is less than 16.67
        expect(ticker.due(17, 60)).toBe(true);
        expect(ticker.due(20, 60)).toBe(false);
        expect(ticker.due(34, 60)).toBe(true);           // 17 ms after the last tick
    });

    it("coalesces every tick that is due after a long pause into one", () => {
        const ticker = createTicker();
        ticker.due(0, 60);
        expect(ticker.due(5000, 60)).toBe(true);
        expect(ticker.due(5001, 60)).toBe(false);
        expect(ticker.due(5010, 60)).toBe(false);
        expect(ticker.due(5018, 60)).toBe(true);
    });

    it("follows a change of frequency from the next look", () => {
        const ticker = createTicker();
        ticker.due(0, 1);
        expect(ticker.due(900, 1)).toBe(false);
        expect(ticker.due(1000, 1)).toBe(true);
        expect(ticker.due(1010, 1000)).toBe(true);
    });

    it("accepts whole frequencies from 1 to 1000", () => {
        expect([0, 1, 60, 1000, 1001, 1.5, NaN, -3].map(isHz)).toEqual([false, true, true, true, false, false, false, false]);
    });

    it("has the defaults device 20, 60 Hz, on, and repairs a malformed stored config", () => {
        expect(defaultClockConfig()).toEqual({ device: 0x20, hz: 60, enabled: true });
        expect(readClockConfig({})).toEqual(defaultClockConfig());
        expect(readClockConfig({ device: 0x21, hz: 5000, enabled: false })).toEqual({ device: 0x21, hz: 60, enabled: false });
        expect(readClockConfig({ hz: 30, enabled: "yes" })).toEqual({ device: 0x20, hz: 30, enabled: true });
    });
});
