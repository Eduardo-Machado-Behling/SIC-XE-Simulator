import { describe, expect, it } from "vitest";

import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { expandStepBack, nextStepBackDepth } from "@/lib/simulator/stepBack";

const executed: ExecutionEvent = { type: "InstructionExecuted", instruction: null };
const write = (name: string, value: number): ExecutionEvent => ({
    type: "RegisterWrite", name, bytes: [0, 0, value], value, old_bytes: [0, 0, 0], old_value: 0,
});
const stepBack = (...writes: ExecutionEvent[]): ExecutionEvent => ({ type: "StepBack", writes });

describe("expandStepBack", () => {
    it("puts the restored writes right after their StepBack event", () => {
        const w1 = write("A", 1);
        const w2 = write("PC", 3);
        const fetched: ExecutionEvent = { type: "InstructionFetched", address: 3, bytes: [0, 0, 0], value: 0, preview: true };
        const events = expandStepBack([executed, stepBack(w1, w2), fetched]);
        expect(events.map((event) => event.type)).toEqual([
            "InstructionExecuted", "StepBack", "RegisterWrite", "RegisterWrite", "InstructionFetched",
        ]);
        expect(events[2]).toBe(w1);
        expect(events[3]).toBe(w2);
    });

    it("leaves events without a StepBack as they are", () => {
        const events = [executed];
        expect(expandStepBack(events)).toEqual(events);
    });
});

describe("nextStepBackDepth", () => {
    it("counts executed instructions", () => {
        expect(nextStepBackDepth(0, [executed, executed])).toBe(2);
    });

    it("takes one off for each step back", () => {
        expect(nextStepBackDepth(2, [stepBack()])).toBe(1);
    });

    it("never goes below zero", () => {
        expect(nextStepBackDepth(0, [stepBack()])).toBe(0);
    });

    it("starts again after a load, a link or a clear", () => {
        const assembled: ExecutionEvent = { type: "ProgramAssembled", details: { symbols: [], literals: [] } };
        const cleared: ExecutionEvent = { type: "ProgramCleared" };
        expect(nextStepBackDepth(5, [assembled])).toBe(0);
        expect(nextStepBackDepth(5, [cleared])).toBe(0);
        expect(nextStepBackDepth(5, [assembled, executed])).toBe(0);
    });
});

describe("nextStepBackDepth with the undo limit and lean batches", () => {
    const summary = (undoable: number): ExecutionEvent => ({ type: "BatchSummary", executed: 500, undoable });

    it("never goes above the limit the backend keeps", () => {
        expect(nextStepBackDepth(90, [executed, executed, executed], 100)).toBe(93);
        expect(nextStepBackDepth(99, [executed, executed, executed], 100)).toBe(100);
        expect(nextStepBackDepth(0, Array(250).fill(executed), 100)).toBe(100);
    });

    it("is 0 when the limit is 0", () => {
        expect(nextStepBackDepth(0, [executed], 0)).toBe(0);
    });

    it("takes what the backend says after a lean batch", () => {
        expect(nextStepBackDepth(3, [summary(100)], 100)).toBe(100);
        expect(nextStepBackDepth(50, [summary(7)], 100)).toBe(7);
    });
});
