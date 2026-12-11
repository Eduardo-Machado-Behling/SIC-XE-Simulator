import { afterEach, describe, expect, it, vi } from "vitest";

import { deletePreset, listPresets, PresetNameTaken, savePreset, setPresetScope, updatePreset, type Preset } from "@/lib/tools/presets";

const BUILTINS: Preset<number>[] = [
    { name: "Zeta", data: 1, scope: "builtin" },
    { name: "Alpha", data: 2, scope: "builtin" },
];

describe("presets", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it("lists built-ins first, then project, then global presets, each alphabetical", () => {
        savePreset("controller", "p1", "b-project", 3, "project");
        savePreset("controller", "p1", "A-project", 4, "project");
        savePreset("controller", "p1", "g-global", 5, "global");
        savePreset("controller", "other", "other-project", 6, "project");

        const list = listPresets("controller", "p1", BUILTINS);
        expect(list.map((preset) => `${preset.scope}:${preset.name}`)).toEqual([
            "builtin:Alpha", "builtin:Zeta", "project:A-project", "project:b-project", "global:g-global",
        ]);
        expect(list.find((preset) => preset.name === "g-global")?.data).toBe(5);
    });

    it("keeps each kind and project apart, in the documented storage keys", () => {
        savePreset("ppu-data", "p1", "tiles", 1, "project");
        savePreset("ppu-data", "p1", "shared", 2, "global");
        expect(localStorage.getItem("sicxe.presets.ppu-data.p1")).toBe(JSON.stringify([{ name: "tiles", data: 1 }]));
        expect(localStorage.getItem("sicxe.presets.ppu-data.global")).toBe(JSON.stringify([{ name: "shared", data: 2 }]));
        expect(listPresets("controller", "p1", [])).toEqual([]);
    });

    it("refuses a name already taken in the same scope, ignoring case, but allows it in the other scope", () => {
        savePreset("controller", "p1", "NES", 1, "project");
        expect(() => savePreset("controller", "p1", "nes", 2, "project")).toThrow(PresetNameTaken);
        expect(() => savePreset("controller", "p1", "  ", 2, "project")).toThrow();
        expect(() => savePreset("controller", "p1", "nes", 3, "global")).not.toThrow();
        expect(listPresets("controller", "p1", []).map((preset) => `${preset.scope}:${preset.name}`)).toEqual(["project:NES", "global:nes"]);
    });

    it("updates the data of an existing preset and deletes by scope", () => {
        savePreset("controller", "p1", "keys", 1, "project");
        updatePreset("controller", "p1", "keys", 9, "project");
        expect(listPresets("controller", "p1", [])[0].data).toBe(9);
        deletePreset("controller", "p1", "keys", "project");
        expect(listPresets("controller", "p1", [])).toEqual([]);
    });

    it("moves a preset between scopes with the globe, and refuses on a clash", () => {
        savePreset("controller", "p1", "keys", 1, "project");
        setPresetScope("controller", "p1", "keys", "project", "global");
        expect(listPresets("controller", "p1", []).map((preset) => preset.scope)).toEqual(["global"]);
        expect(listPresets("controller", "p2", []).map((preset) => preset.scope)).toEqual(["global"]);

        savePreset("controller", "p1", "KEYS", 2, "project");
        expect(() => setPresetScope("controller", "p1", "KEYS", "project", "global")).toThrow(PresetNameTaken);
        expect(listPresets("controller", "p1", []).map((preset) => preset.scope)).toEqual(["project", "global"]);
    });

    it("reads corrupt storage as no presets and survives blocked storage", () => {
        localStorage.setItem("sicxe.presets.controller.p1", "{bad");
        localStorage.setItem("sicxe.presets.controller.global", JSON.stringify([{ name: 3 }, { name: "ok", data: 1 }]));
        expect(listPresets("controller", "p1", []).map((preset) => preset.name)).toEqual(["ok"]);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(() => savePreset("controller", "p1", "x", 1, "project")).not.toThrow();
    });
});
