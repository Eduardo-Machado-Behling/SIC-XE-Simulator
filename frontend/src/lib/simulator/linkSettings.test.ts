import { afterEach, describe, expect, it, vi } from "vitest";

import { readLinkSettings, writeLinkSettings } from "@/lib/simulator/linkSettings";

describe("link settings", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it("are kept per project", () => {
        writeLinkSettings("one", { linkSet: ["main.asm", "sub.asm"], loadAddress: 0x1000, relocateInLinker: true });
        expect(readLinkSettings("one")).toEqual({ linkSet: ["main.asm", "sub.asm"], loadAddress: 0x1000, relocateInLinker: true });
        expect(readLinkSettings("two")).toEqual({ linkSet: [], loadAddress: 0, relocateInLinker: false });
    });

    it("read settings stored before the variant existed as linker only", () => {
        localStorage.setItem("sicxe.link.old", JSON.stringify({ linkSet: ["a.asm"], loadAddress: 16 }));
        expect(readLinkSettings("old")).toEqual({ linkSet: ["a.asm"], loadAddress: 16, relocateInLinker: false });
        localStorage.setItem("sicxe.link.odd", JSON.stringify({ linkSet: ["a.asm"], loadAddress: 16, relocateInLinker: "yes" }));
        expect(readLinkSettings("odd")).toEqual({ linkSet: ["a.asm"], loadAddress: 16, relocateInLinker: false });
    });

    it("fall back to an empty set at address 0 when storage is unusable", () => {
        localStorage.setItem("sicxe.link.broken", "{not json");
        expect(readLinkSettings("broken")).toEqual({ linkSet: [], loadAddress: 0, relocateInLinker: false });
        localStorage.setItem("sicxe.link.odd", JSON.stringify({ linkSet: [3], loadAddress: "x" }));
        expect(readLinkSettings("odd")).toEqual({ linkSet: [], loadAddress: 0, relocateInLinker: false });

        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(readLinkSettings("one")).toEqual({ linkSet: [], loadAddress: 0, relocateInLinker: false });
        expect(() => writeLinkSettings("one", { linkSet: ["a.asm"], loadAddress: 1, relocateInLinker: false })).not.toThrow();
    });
});
