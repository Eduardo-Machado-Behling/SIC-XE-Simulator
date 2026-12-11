import { describe, expect, it } from "vitest";

import {
    AUTO_PAUSE_AFTER,
    DEFAULT_SPEED,
    MAX_BATCH,
    MAX_BATCH_LEAN,
    MAX_POSITION,
    isLean,
    maxBatch,
    SPEED_PRESETS,
    parseSpeed,
    positionToSpeed,
    speedToPosition,
    stepsDue,
} from "@/lib/simulator/speed";

describe("speed constants", () => {
    it("match the presets and limits of the spec", () => {
        expect(SPEED_PRESETS).toEqual([1, 10, 100, 5000, 10000, "max"]);
        expect(DEFAULT_SPEED).toBe(100);
        expect(MAX_POSITION).toBe(101);
        expect(MAX_BATCH).toBe(1000);
        expect(AUTO_PAUSE_AFTER).toBe(1_000_000);
    });
});

describe("the logarithmic slider", () => {
    it("puts 1 at the start, 10000 at 100 and MAX on the last notch", () => {
        expect(speedToPosition(1)).toBe(0);
        expect(speedToPosition(10000)).toBe(100);
        expect(speedToPosition("max")).toBe(101);
    });

    it("gives the speed back from its position", () => {
        for (const speed of [1, 10, 100, 10000]) {
            expect(positionToSpeed(speedToPosition(speed))).toBe(speed);
        }
        expect(positionToSpeed(101)).toBe("max");
        expect(positionToSpeed(0)).toBe(1);
    });

    it("stays inside 1..10000 for any position", () => {
        expect(positionToSpeed(-5)).toBe(1);
        expect(positionToSpeed(100)).toBe(10000);
        expect(positionToSpeed(500)).toBe("max");
    });
});

describe("parseSpeed", () => {
    it("reads max in any case", () => {
        expect(parseSpeed("max", 100)).toBe("max");
        expect(parseSpeed("MAX", 1)).toBe("max");
        expect(parseSpeed("  Max ", 1)).toBe("max");
    });

    it("reads a whole number", () => {
        expect(parseSpeed("250", 100)).toBe(250);
        expect(parseSpeed(" 7 ", 100)).toBe(7);
    });

    it("clamps numbers outside 1..10000", () => {
        expect(parseSpeed("0", 100)).toBe(1);
        expect(parseSpeed("-5", 100)).toBe(1);
        expect(parseSpeed("99999", 100)).toBe(10000);
    });

    it("keeps the previous speed for text that is not a number", () => {
        expect(parseSpeed("abc", 42)).toBe(42);
        expect(parseSpeed("", 42)).toBe(42);
        expect(parseSpeed("   ", 42)).toBe(42);
        expect(parseSpeed("12abc", 42)).toBe(42);
        expect(parseSpeed("2.5", 42)).toBe(42);
        expect(parseSpeed("abc", "max")).toBe("max");
    });
});

describe("stepsDue", () => {
    it("takes the whole part of speed x time and carries the rest", () => {
        const due = stepsDue(100, 16, 0);
        expect(due.count).toBe(1);
        expect(due.carry).toBeCloseTo(0.6, 5);
    });

    it("waits several frames at a low speed", () => {
        let carry = 0;
        let frames = 0;
        let count = 0;
        while (count === 0 && frames < 200) {
            ({ count, carry } = stepsDue(1, 16, carry));
            frames += 1;
        }
        expect(frames).toBeGreaterThanOrEqual(62);
        expect(frames).toBeLessThanOrEqual(64);
        expect(stepsDue(1, 16, 0)).toEqual({ count: 0, carry: 0.016 });
    });

    it("never asks for more than a batch", () => {
        expect(stepsDue(10000, 1000, 0).count).toBe(MAX_BATCH);
        expect(stepsDue(10000, 1000, 0).carry).toBeCloseTo(0, 5);
    });

    it("asks for a full batch at MAX", () => {
        expect(stepsDue("max", 16, 0).count).toBe(MAX_BATCH);
        expect(stepsDue("max", 0, 0).count).toBe(MAX_BATCH);
    });

    it("adds the carry of the earlier frames", () => {
        expect(stepsDue(100, 16, 0.6).count).toBe(2);
    });
});

describe("lean mode", () => {
    it("is for speeds above 60 instructions a second, and MAX", () => {
        expect(isLean(1)).toBe(false);
        expect(isLean(60)).toBe(false);
        expect(isLean(61)).toBe(true);
        expect(isLean(10000)).toBe(true);
        expect(isLean("max")).toBe(true);
    });

    it("asks for up to 20,000 instructions a frame, against 1,000 in a full batch", () => {
        expect(MAX_BATCH_LEAN).toBe(20_000);
        expect(maxBatch(100)).toBe(20_000);
        expect(maxBatch(30)).toBe(1000);
        expect(maxBatch("max")).toBe(20_000);
        expect(maxBatch(5000)).toBe(20_000);
    });

    it("lets stepsDue take the larger cap", () => {
        expect(stepsDue("max", 16, 0, MAX_BATCH_LEAN).count).toBe(20_000);
        expect(stepsDue(10000, 5000, 0, MAX_BATCH_LEAN).count).toBe(20_000);
        expect(stepsDue(10000, 1000, 0, MAX_BATCH_LEAN).count).toBe(10_000);
        expect(stepsDue(10000, 5000, 0).count).toBe(1000);     // the cap defaults to a full batch
    });
});

describe("speed per project", () => {
    it("reads back what was written, per project, and the default for nothing or garbage", async () => {
        const { readSpeed, writeSpeed } = await import("@/lib/simulator/speed");
        localStorage.clear();
        expect(readSpeed("a")).toBe(100);
        writeSpeed("a", "max");
        writeSpeed("b", 5000);
        expect(readSpeed("a")).toBe("max");
        expect(readSpeed("b")).toBe(5000);
        for (const raw of ["0", "10001", "fast", "-5"]) {
            localStorage.setItem("sicxe.speed.c", raw);
            expect(readSpeed("c")).toBe(100);
        }
    });
});
