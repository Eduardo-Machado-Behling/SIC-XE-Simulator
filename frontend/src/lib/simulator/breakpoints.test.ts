import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    breakpointSpecs,
    readBreakpoints,
    toggleBreakpoint,
    writeBreakpoints,
} from "@/lib/simulator/breakpoints";
import { macroReportFixture as report } from "@/lib/simulator/macroFixtures";

// The fixture: a call on source line 13 is output 3-7, a call on 14 is output 8-11.

describe("toggleBreakpoint", () => {
    it("adds a breakpoint and removes it again", () => {
        const added = toggleBreakpoint([], { file: "main.asm", line: 5 });
        expect(added).toEqual([{ file: "main.asm", line: 5 }]);
        expect(toggleBreakpoint(added, { file: "main.asm", line: 5 })).toEqual([]);
    });

    it("keeps the list sorted by file, then line", () => {
        let list = toggleBreakpoint([], { file: "sub.asm", line: 2 });
        list = toggleBreakpoint(list, { file: "main.asm", line: 9 });
        list = toggleBreakpoint(list, { file: "main.asm", line: 3 });
        expect(list).toEqual([
            { file: "main.asm", line: 3 },
            { file: "main.asm", line: 9 },
            { file: "sub.asm", line: 2 },
        ]);
    });

    it("does not change the list it is given", () => {
        const list = [{ file: "a.asm", line: 1 }];
        toggleBreakpoint(list, { file: "a.asm", line: 2 });
        expect(list).toEqual([{ file: "a.asm", line: 1 }]);
    });
});

describe("breakpoint storage", () => {
    beforeEach(() => localStorage.clear());

    it("reads back what was written, per project", () => {
        writeBreakpoints("p1", [{ file: "main.asm", line: 4 }]);
        expect(readBreakpoints("p1")).toEqual([{ file: "main.asm", line: 4 }]);
        expect(readBreakpoints("p2")).toEqual([]);
        expect(localStorage.getItem("sicxe.breakpoints.p1")).toBe('[{"file":"main.asm","line":4}]');
    });

    it("reads malformed data as no breakpoints", () => {
        for (const raw of ["not json", "{}", "[1]", '[{"file":"a.asm"}]', '[{"file":"a.asm","line":0}]', '[{"file":3,"line":1}]']) {
            localStorage.setItem("sicxe.breakpoints.p", raw);
            expect(readBreakpoints("p")).toEqual([]);
        }
    });

    it("survives storage that throws", () => {
        const failing = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(() => writeBreakpoints("p", [{ file: "a.asm", line: 1 }])).not.toThrow();
        failing.mockRestore();
        const reading = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(readBreakpoints("p")).toEqual([]);
        reading.mockRestore();
    });
});

describe("breakpointSpecs", () => {
    it("sends the editor line itself when the file has no macros", () => {
        expect(breakpointSpecs([{ file: "main.asm", line: 4 }], {})).toEqual([{ file: "main.asm", lines: [4] }]);
        expect(breakpointSpecs([{ file: "main.asm", line: 4 }], { "main.asm": { ...report, hasMacros: false } }))
            .toEqual([{ file: "main.asm", lines: [4] }]);
    });

    it("sends every MASMAPRG.ASM line of a call when the file has macros", () => {
        expect(breakpointSpecs([{ file: "main.asm", line: 13 }], { "main.asm": report }))
            .toEqual([{ file: "main.asm", lines: [3, 4, 5, 6, 7] }]);
    });

    it("drops a source line that produced no output", () => {
        expect(breakpointSpecs([{ file: "main.asm", line: 2 }], { "main.asm": report })).toEqual([]);
    });

    it("makes one spec per breakpoint: the backend stops at the lowest address of a spec", () => {
        const list = [{ file: "a.asm", line: 1 }, { file: "a.asm", line: 3 }, { file: "b.asm", line: 2 }];
        expect(breakpointSpecs(list, {})).toEqual([
            { file: "a.asm", lines: [1] },
            { file: "a.asm", lines: [3] },
            { file: "b.asm", lines: [2] },
        ]);
    });
});
