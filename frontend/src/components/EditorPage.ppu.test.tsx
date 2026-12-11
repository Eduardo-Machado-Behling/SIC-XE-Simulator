import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import { NES_HARDWARE } from "@/lib/ppu/hardware";
import { registerBuiltinTools } from "@/lib/tools/builtin";
import { __resetToolsForTests } from "@/lib/tools/registry";

const fake = vi.hoisted(() => ({
    loadProject: vi.fn(), setFile: vi.fn(), loadFile: vi.fn(), loadFiles: vi.fn(), step: vi.fn(),
    reset: vi.fn(), resolve: vi.fn(), device: vi.fn(), interrupt: vi.fn(), poke: vi.fn(),
}));
const FILES = vi.hoisted(() => ({ "main.asm": "PROG    START 0\n        RSUB\n        END\n" }));

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));
vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: (id: string) => ({ id, name: "Pic", architecture: "SIC/XE", files: { ...FILES } }),
    saveStoredProject: () => [],
    syncProjectToSession: async () => "session",
}));
vi.mock("@/lib/language/LanguageClient", () => ({
    AssemblerLanguageClient: class { saveDocument = async () => {}; onCatalog = () => () => {}; dispose() {} },
}));
vi.mock("@/components/CodeEditor", () => ({ CodeEditor: () => null }));
vi.mock("@/components/Console", () => ({ Console: () => null }));

const ARCH: ArchitectureInfo = {
    name: "SIC/XE", description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 20, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

const puts = vi.hoisted(() => ({ count: 0 }));
const pending = new Map<number, () => void>();
let nextFrame = 1;

describe("EditorPage Screen and PPU tool", () => {
    beforeEach(() => {
        localStorage.clear();
        puts.count = 0;
        Element.prototype.scrollIntoView = vi.fn();
        // Counts the pictures put on the Screen (256 wide), not on the PPU tab's tile sheet.
        HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
            return {
                createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
                putImageData: () => { if (this.width === 256) puts.count += 1; },
            };
        }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        pending.clear();
        vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { pending.set(nextFrame, callback); return nextFrame++; });
        vi.stubGlobal("cancelAnimationFrame", (id: number) => { pending.delete(id); });
        registerBuiltinTools();
        fake.loadProject.mockResolvedValue({ project: { id: "demo", name: "Pic", architecture: "SIC/XE", files: { ...FILES } }, arch: ARCH });
        fake.loadFile.mockResolvedValue([]);
        fake.device.mockResolvedValue({ devices: [] });
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        __resetToolsForTests();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    const frame = () => act(() => { const due = [...pending.values()]; pending.clear(); due.forEach((callback) => callback()); });

    it("keeps the placeholder without a PPU tool, and shows the canvas as soon as one is added", async () => {
        const user = userEvent.setup();
        render(<EditorPage projectId="demo" />);
        await screen.findByRole("button", { name: "Run" });
        await user.click(screen.getByRole("tab", { name: "Screen" }));
        expect(screen.getByText("No video device. Add a PPU tool.")).toBeTruthy();
        expect(screen.queryByLabelText("Screen display")).toBeNull();

        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await user.click(await screen.findByText("PPU"));
        expect(screen.getByLabelText("Screen display")).toBeTruthy();
        expect(screen.queryByText("No video device. Add a PPU tool.")).toBeNull();
        frame();
        expect(puts.count).toBeGreaterThanOrEqual(1);
    });

    it("redraws after a Run that writes PPU memory, and not after one that does not", async () => {
        const user = userEvent.setup();
        render(<EditorPage projectId="demo" />);
        await screen.findByRole("button", { name: "Run" });
        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await user.click(await screen.findByText("PPU"));
        frame();
        const before = puts.count;

        fake.loadFile.mockResolvedValueOnce([{ type: "MemoryWrite", address: 0x80000, bytes: [1], value: 1, old_bytes: [0], old_value: 0 }]);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.loadFile).toHaveBeenCalled());
        frame();
        await waitFor(() => expect(puts.count).toBe(before + 1));

        fake.loadFile.mockResolvedValueOnce([{ type: "MemoryWrite", address: 0x1000, bytes: [1], value: 1, old_bytes: [0], old_value: 0 }]);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.loadFile).toHaveBeenCalledTimes(2));
        frame();
        expect(puts.count).toBe(before + 1);
    });

    it("allows one PPU tool per project", async () => {
        const user = userEvent.setup();
        render(<EditorPage projectId="demo" />);
        await screen.findByRole("button", { name: "Run" });
        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await user.click(await screen.findByText("PPU"));
        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await screen.findByPlaceholderText("Add a tool…");
        const item = screen.getAllByText("PPU").find((element) => element.closest("[cmdk-item]"))!;
        expect(item.closest("[aria-disabled=true]")).toBeTruthy();
    });

    it("pokes a data preset marked load-at-Run after every successful Run: patterns first, then palettes", async () => {
        localStorage.setItem("sicxe.tools.demo", JSON.stringify([{
            id: "tool-ppu-1", kind: "ppu",
            config: { hardware: NES_HARDWARE, presetName: "NES", data: { patterns: Array(4096).fill(1), palettes: Array(32).fill(2), loadAtRun: true } },
        }]));
        fake.poke.mockResolvedValue([]);
        const user = userEvent.setup();
        render(<EditorPage projectId="demo" />);
        await screen.findByRole("button", { name: "Run" });
        expect(fake.poke).not.toHaveBeenCalled();   // editing and opening never touch memory

        const order: string[] = [];
        fake.poke.mockImplementation(async (address: number) => { order.push(`poke ${address.toString(16)}`); return []; });
        fake.loadFile.mockImplementation(async () => { order.push("load"); return []; });
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.poke).toHaveBeenCalledTimes(2));
        expect(order).toEqual(["load", "poke 82000", "poke 81000"]);
        expect(fake.poke.mock.calls[0][1]).toHaveLength(4096);
        expect(fake.poke.mock.calls[1][1]).toHaveLength(32);

        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.poke).toHaveBeenCalledTimes(4));
    });

    it("pokes nothing when the data is not marked load-at-Run", async () => {
        localStorage.setItem("sicxe.tools.demo", JSON.stringify([{
            id: "tool-ppu-1", kind: "ppu",
            config: { hardware: NES_HARDWARE, presetName: "NES", data: { patterns: Array(4096).fill(1), palettes: Array(32).fill(2), loadAtRun: false } },
        }]));
        const user = userEvent.setup();
        render(<EditorPage projectId="demo" />);
        await screen.findByRole("button", { name: "Run" });
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.loadFile).toHaveBeenCalled());
        expect(fake.poke).not.toHaveBeenCalled();
    });
});
