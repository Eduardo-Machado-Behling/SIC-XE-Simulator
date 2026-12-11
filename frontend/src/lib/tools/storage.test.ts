import { afterEach, describe, expect, it, vi } from "vitest";

import { newToolId, readTools, writeTools } from "@/lib/tools/storage";

describe("tool storage", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it("keeps each project's tools, configs included, and reads none for a project without any", () => {
        const tools = [
            { id: "tool-demo-1", kind: "demo", config: { device: "10", keys: { a: "X" } } },
            { id: "tool-demo-2", kind: "demo", config: { device: "11" } },
        ];
        writeTools("one", tools);
        expect(readTools("one")).toEqual(tools);
        expect(readTools("two")).toEqual([]);
        expect(localStorage.getItem("sicxe.tools.one")).toBeTruthy();
    });

    it("reads corrupt data as no tools, and drops only the malformed entries", () => {
        localStorage.setItem("sicxe.tools.bad", "{not json");
        expect(readTools("bad")).toEqual([]);
        localStorage.setItem("sicxe.tools.obj", JSON.stringify({ id: "x" }));
        expect(readTools("obj")).toEqual([]);
        const good = { id: "tool-demo-1", kind: "demo", config: {} };
        localStorage.setItem("sicxe.tools.mixed", JSON.stringify([good, { id: 3, kind: "demo", config: {} }, null, { id: "a", kind: "demo" }, { id: "b", kind: "demo", config: [] }]));
        expect(readTools("mixed")).toEqual([good]);
    });

    it("survives blocked storage", () => {
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(readTools("one")).toEqual([]);
        expect(() => writeTools("one", [])).not.toThrow();
    });

    it("numbers new tool ids after the existing ones of the kind", () => {
        expect(newToolId("clock", [])).toBe("tool-clock-1");
        expect(newToolId("clock", [{ id: "tool-clock-1", kind: "clock", config: {} }, { id: "tool-clock-3", kind: "clock", config: {} }])).toBe("tool-clock-2");
        expect(newToolId("ppu", [{ id: "tool-clock-1", kind: "clock", config: {} }])).toBe("tool-ppu-1");
    });
});
