import { describe, expect, it } from "vitest";

import { deviceText, eventLines } from "@/components/Console";
import { translate, type MessageKey } from "@/lib/i18n";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { macroReportFixture } from "@/lib/simulator/macroFixtures";

describe("Console eventLines for MacrosExpanded", () => {
    it("summarizes the expansions and the generated file", () => {
        const expansion = macroReportFixture.expansions[0];
        const details = { ...macroReportFixture, expansions: Array(5).fill(expansion) };

        expect(eventLines({ type: "MacrosExpanded", details })).toEqual([
            { text: "Macro processor · 5 expansions · MASMAPRG.ASM", level: "success" },
        ]);
    });

    it("uses the singular for one expansion", () => {
        const details = { ...macroReportFixture, expansions: [macroReportFixture.expansions[0]] };

        expect(eventLines({ type: "MacrosExpanded", details })).toEqual([
            { text: "Macro processor · 1 expansion · MASMAPRG.ASM", level: "success" },
        ]);
    });

    // Spec: a source without macros behaves exactly as before the processor existed.
    it("writes nothing when the source had no macros", () => {
        const details = { ...macroReportFixture, hasMacros: false, expansions: [] };

        expect(eventLines({ type: "MacrosExpanded", details })).toEqual([]);
    });

    it("still reports a failure of a source without macros", () => {
        const details = { ...macroReportFixture, ok: false, hasMacros: false, expansions: [] };

        expect(eventLines({ type: "MacrosExpanded", details })).toEqual([
            { text: "Macro processor failed · MASMAPRG.ASM", level: "error" },
        ]);
    });

    it("uses the error level when the macro processor failed", () => {
        const details = { ...macroReportFixture, ok: false };

        expect(eventLines({ type: "MacrosExpanded", details })).toEqual([
            { text: "Macro processor failed · MASMAPRG.ASM", level: "error" },
        ]);
    });
});

describe("Console eventLines for ProgramLinked", () => {
    const report = (estab: { section: string; symbol: string }[], loadAddress: number) => ({
        loadAddress,
        mode: "linker" as const,
        estab: estab.map((row) => ({ ...row, address: 0, length: 0, file: "main.asm" })),
        objects: [],
        out: { name: "PROG", text: "", bands: [] },
        trace: [],
    });

    it("summarizes the linked sections and the load address", () => {
        const details = report([{ section: "PROG", symbol: "" }, { section: "PROG", symbol: "N" }, { section: "SUBB", symbol: "" }], 0x1000);
        expect(eventLines({ type: "ProgramLinked", details })).toEqual([
            { text: "Linker · 2 sections · loaded at 0x01000 · PROG", level: "success" },
        ]);
    });

    it("writes nothing for a single section at address 0, as before the linker existed", () => {
        expect(eventLines({ type: "ProgramLinked", details: report([{ section: "PROG", symbol: "" }], 0) })).toEqual([]);
    });
});

describe("Console device events", () => {
    it("turns a device byte into terminal text", () => {
        expect(deviceText(0x41)).toBe("A");
        expect(deviceText(0x20)).toBe(" ");
        expect(deviceText(0x0a)).toBe("\r\n");
        expect(deviceText(0x00)).toBe("\r\n");
        expect(deviceText(0x07)).toBe("<07>");
        expect(deviceText(0xe7)).toBe("<E7>");
    });

    it("writes no trace line for output (it is written raw)", () => {
        expect(eventLines({ type: "DeviceWrite", device: 5, byte: 65 })).toEqual([]);
    });

    it("reports HALT and a program waiting for input", () => {
        expect(eventLines({ type: "ProgramHalted" })).toEqual([{ text: "HALT", level: "success" }]);
        const lines = eventLines({ type: "InputRequested", device: 0xf1 });
        expect(lines).toHaveLength(1);
        expect(lines[0].level).toBe("warning");
        expect(lines[0].text).toContain("F1");
    });
});

describe("Console step back", () => {
    it("reports one instruction undone", () => {
        expect(eventLines({ type: "StepBack", writes: [] })).toEqual([
            { text: "Stepped back one instruction", level: "warning" },
        ]);
    });
});

describe("Console breakpoints", () => {
    it("reports where a step landed on a breakpoint", () => {
        expect(eventLines({ type: "BreakpointHit", address: 6 })).toEqual([
            { text: "Breakpoint at 0x000006", level: "warning" },
        ]);
    });
});

describe("Console interrupt lines", () => {
    const taken = (interruptClass: 1 | 2 | 3 | 4, icode: number, to = 0x400): ExecutionEvent =>
        ({ type: "InterruptTaken", class: interruptClass, icode, from: 4, to });

    it("names the class, the code and where the handler starts", () => {
        expect(eventLines(taken(4, 15))).toEqual([{ text: "⚡ I/O interrupt (channel F) → 000400", level: "warning" }]);
        expect(eventLines(taken(1, 3))).toEqual([{ text: "⚡ service call 3 → 000400", level: "warning" }]);
        expect(eventLines(taken(2, 4))).toEqual([{ text: "⚡ program interrupt (code 04) → 000400", level: "warning" }]);
        expect(eventLines(taken(3, 0))).toEqual([{ text: "⚡ timer interrupt → 000400", level: "warning" }]);
    });

    it("speaks Portuguese when it is given the translator", () => {
        const pt = (key: MessageKey, vars?: Record<string, string | number>) => translate("pt", key, vars);
        expect(eventLines(taken(4, 15), pt)).toEqual([{ text: "⚡ interrupção de E/S (canal F) → 000400", level: "warning" }]);
    });

    it("says when the CPU idles", () => {
        expect(eventLines({ type: "CpuIdle" })).toEqual([{ text: "CPU idle: waiting for an I/O interrupt", level: "warning" }]);
    });
});
