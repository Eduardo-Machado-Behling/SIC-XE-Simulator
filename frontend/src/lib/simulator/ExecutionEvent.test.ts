import { describe, expect, it } from "vitest";

import {
    macroReportFromEvents,
    normalizeExecutionEvent,
    expandLeanResult,
    literalsFromEvents,
    normalizeExecutionEvents,
    symbolsFromEvents,
} from "@/lib/simulator/ExecutionEvent";
import { macroReportFixture, rawMacroReportFixture } from "@/lib/simulator/macroFixtures";

const assembled = (symbols: unknown) => ({ type: "ProgramAssembled", details: { symbols } });

describe("ProgramAssembled events", () => {
    it("are accepted with their symbol table", () => {
        const event = normalizeExecutionEvent(assembled([{ name: "FIRST", value: 4096 }]));

        expect(event).toEqual({
            type: "ProgramAssembled",
            details: { symbols: [{ name: "FIRST", value: 4096 }], literals: [] },
        });
    });

    it("read a missing literal table as empty and keep a well-formed one", () => {
        const literal = { name: "=C'EOF'", value: "454F46", length: 3, address: 3, section: "P", file: "a.asm" };
        const literals = (value: unknown) => {
            const event = normalizeExecutionEvent({ type: "ProgramAssembled", details: { symbols: [], literals: value } });
            return event.type === "ProgramAssembled" ? event.details.literals : null;
        };
        expect(literals(undefined)).toEqual([]);
        expect(literals([literal])).toEqual([literal]);
        // A malformed row is dropped, the good ones stay.
        expect(literals([literal, { name: 7 }, { ...literal, address: "3" }, null])).toEqual([literal]);
        expect(literals("none")).toEqual([]);
    });

    it("are rejected when a symbol is malformed", () => {
        expect(() => normalizeExecutionEvent(assembled([{ name: "FIRST" }]))).toThrow(TypeError);
        expect(() => normalizeExecutionEvent(assembled([{ name: 7, value: 1 }]))).toThrow(TypeError);
        expect(() => normalizeExecutionEvent(assembled("FIRST"))).toThrow(TypeError);
    });
});

describe("literalsFromEvents", () => {
    it("returns the literal table of the last assembly, and null when there was none", () => {
        const literal = { name: "=X'05'", value: "05", length: 1, address: 9, section: "P", file: "a.asm" };
        const events = normalizeExecutionEvents([
            { type: "ProgramAssembled", details: { symbols: [], literals: [{ ...literal, address: 1 }] } },
            { type: "ProgramAssembled", details: { symbols: [], literals: [literal] } },
        ]);
        expect(literalsFromEvents(events)).toEqual([literal]);
        expect(literalsFromEvents(normalizeExecutionEvents([{ type: "ProgramCleared" }]))).toBeNull();
    });
});

describe("symbolsFromEvents", () => {
    it("returns the symbol table of the last assembly in the batch", () => {
        const events = normalizeExecutionEvents([
            assembled([{ name: "OLD", value: 1 }]),
            { type: "InstructionExecuted", instruction: null },
            assembled([{ name: "NEW", value: 2 }]),
        ]);

        expect(symbolsFromEvents(events)).toEqual([{ name: "NEW", value: 2 }]);
    });

    it("returns null when the batch has no assembly, e.g. after loading a hex dump", () => {
        const events = normalizeExecutionEvents([{ type: "InstructionExecuted", instruction: null }]);

        expect(symbolsFromEvents(events)).toBeNull();
    });
});

const macrosExpanded = (details: unknown) => ({ type: "MacrosExpanded", details });

describe("MacrosExpanded events", () => {
    it("are accepted with their full report", () => {
        const event = normalizeExecutionEvent(macrosExpanded(rawMacroReportFixture));

        expect(event).toEqual({ type: "MacrosExpanded", details: macroReportFixture });
    });

    it("are rejected when the UI-read fields have the wrong shape", () => {
        const bad = (patch: Record<string, unknown>) =>
            () => normalizeExecutionEvent(macrosExpanded({ ...rawMacroReportFixture, ...patch }));

        expect(bad({ text: 5 })).toThrow(TypeError);
        expect(bad({ lineMap: "x" })).toThrow(TypeError);
        expect(bad({ lineMap: [{ output: 1 }] })).toThrow(TypeError);
        expect(bad({ expansions: {} })).toThrow(TypeError);
        expect(bad({ definitions: [null] })).toThrow(TypeError);
        expect(bad({ names: [{ name: 1 }] })).toThrow(TypeError);
        expect(bad({ trace: { truncated: false, steps: 3 } })).toThrow(TypeError);
        expect(bad({ hasMacros: "yes" })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "MacrosExpanded" })).toThrow(TypeError);
    });
});

describe("macroReportFromEvents", () => {
    it("returns the last report in the batch, or null", () => {
        const first = { ...rawMacroReportFixture, text: "first\n" };
        const events = normalizeExecutionEvents([
            macrosExpanded(first),
            macrosExpanded(rawMacroReportFixture),
            { type: "MemoryCleared" },
        ]);

        expect(macroReportFromEvents(events)).toEqual(macroReportFixture);
        expect(macroReportFromEvents(normalizeExecutionEvents([{ type: "MemoryCleared" }]))).toBeNull();
    });
});

describe("ProgramHalted, InputRequested and DeviceWrite events", () => {
    it("are accepted", () => {
        expect(normalizeExecutionEvent({ type: "ProgramHalted" })).toEqual({ type: "ProgramHalted" });
        expect(normalizeExecutionEvent({ type: "InputRequested", device: 241 })).toEqual({
            type: "InputRequested",
            device: 241,
        });
        expect(normalizeExecutionEvent({ type: "DeviceWrite", device: 5, byte: 79 })).toEqual({
            type: "DeviceWrite",
            device: 5,
            byte: 79,
        });
    });

    it("are rejected when a field is out of range", () => {
        expect(() => normalizeExecutionEvent({ type: "DeviceWrite", device: 5, byte: 256 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "DeviceWrite", device: 5, byte: -1 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "DeviceWrite", device: 5 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "DeviceWrite", device: 256, byte: 1 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "InputRequested", device: "F1" })).toThrow(TypeError);
    });
});

describe("StepBack events", () => {
    it("are accepted with their writes normalized", () => {
        const event = normalizeExecutionEvent({
            type: "StepBack",
            writes: [{ type: "RegisterWrite", name: "A", value: [0, 0, 0], old_value: [0, 0, 5] }],
        });

        expect(event).toEqual({
            type: "StepBack",
            writes: [{
                type: "RegisterWrite", name: "A", bytes: [0, 0, 0], value: 0, old_bytes: [0, 0, 5], old_value: 5,
            }],
        });
    });

    it("are rejected without a writes array or with an unknown write", () => {
        expect(() => normalizeExecutionEvent({ type: "StepBack" })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "StepBack", writes: [{ type: "Nope" }] })).toThrow(TypeError);
    });
});

describe("BreakpointHit events", () => {
    it("are accepted with their address", () => {
        expect(normalizeExecutionEvent({ type: "BreakpointHit", address: 6 })).toEqual({ type: "BreakpointHit", address: 6 });
    });

    it("are rejected without a valid address", () => {
        expect(() => normalizeExecutionEvent({ type: "BreakpointHit" })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "BreakpointHit", address: -1 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "BreakpointHit", address: "6" })).toThrow(TypeError);
    });
});

describe("InterruptTaken and CpuIdle events", () => {
    it("are accepted", () => {
        expect(normalizeExecutionEvent({ type: "InterruptTaken", class: 4, icode: 15, from: 4, to: 1024 })).toEqual({
            type: "InterruptTaken", class: 4, icode: 15, from: 4, to: 1024,
        });
        expect(normalizeExecutionEvent({ type: "CpuIdle" })).toEqual({ type: "CpuIdle" });
    });

    it("are rejected when a field is missing or out of range", () => {
        expect(() => normalizeExecutionEvent({ type: "InterruptTaken", class: 5, icode: 0, from: 0, to: 0 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "InterruptTaken", class: 1, icode: 256, from: 0, to: 0 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "InterruptTaken", class: 1, icode: 0, from: -1, to: 0 })).toThrow(TypeError);
        expect(() => normalizeExecutionEvent({ type: "InterruptTaken", class: 1, icode: 0, from: 0 })).toThrow(TypeError);
    });
});

describe("expandLeanResult", () => {
    const lean = {
        lean: true,
        executed: 3,
        registers: { A: [0, 0, 7], PC: [0, 0, 9] },
        memory: [[16, [0, 0, 7, 0]], [64, [1]]],
        events: [
            { type: "DeviceWrite", device: 5, byte: 65 },
            { type: "InstructionFetched", address: 9, value: [0, 0, 0, 0], preview: true },
        ],
        undoable: 3,
    };

    it("turns the summary into the register and memory writes an ordinary batch would apply", () => {
        const events = expandLeanResult(lean);
        expect(events.filter((event) => event.type === "RegisterWrite")).toEqual([
            { type: "RegisterWrite", name: "A", bytes: [0, 0, 7], value: 7 },
            { type: "RegisterWrite", name: "PC", bytes: [0, 0, 9], value: 9 },
        ]);
        expect(events.filter((event) => event.type === "MemoryWrite")).toEqual([
            { type: "MemoryWrite", address: 16, bytes: [0, 0, 7, 0], value: 0x000700 },
            { type: "MemoryWrite", address: 64, bytes: [1], value: 1 },
        ]);
    });

    it("follows the writes with the listed events and ends with one BatchSummary", () => {
        const events = expandLeanResult(lean);
        expect(events.map((event) => event.type)).toEqual([
            "RegisterWrite", "RegisterWrite", "MemoryWrite", "MemoryWrite", "DeviceWrite", "InstructionFetched", "BatchSummary",
        ]);
        expect(events.at(-1)).toEqual({ type: "BatchSummary", executed: 3, undoable: 3 });
    });

    it("refuses what is not a lean summary", () => {
        expect(() => expandLeanResult({ ...lean, lean: false })).toThrow(TypeError);
        expect(() => expandLeanResult({ ...lean, registers: [] })).toThrow(TypeError);
        expect(() => expandLeanResult({ ...lean, memory: [[1]] })).toThrow(TypeError);
        expect(() => expandLeanResult({ ...lean, executed: -1 })).toThrow(TypeError);
        expect(() => expandLeanResult(null)).toThrow(TypeError);
    });
});
