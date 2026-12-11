import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PpuTab } from "@/components/tools/PpuTab";
import { NES_HARDWARE } from "@/lib/ppu/hardware";
import type { ToolContext, ToolInstance } from "@/lib/tools/registry";

beforeEach(() => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});
afterEach(() => localStorage.clear());

const tool = (config: Record<string, unknown> = { hardware: NES_HARDWARE, presetName: "NES" }): ToolInstance => ({ id: "tool-ppu-1", kind: "ppu", config });

function setup(memory = new Map<number, number>(), instance = tool()) {
    const onChange = vi.fn();
    const context = { simulator: {}, projectId: "p1", tools: [instance], memory, memorySize: 1 << 20, ppuRevision: 0, interruptsUnavailable: false, controllerBytes: {}, clockStats: {} } as unknown as ToolContext;
    render(<PpuTab tool={instance} onChange={onChange} context={context} />);
    return { onChange, user: userEvent.setup() };
}

describe("PpuTab", () => {
    it("shows the NES hardware preset and the palettes with their master indices", () => {
        const memory = new Map<number, number>([[NES_HARDWARE.palettes + 5, 0x2a]]);
        setup(memory);
        expect((screen.getByRole("combobox", { name: "Hardware preset" }) as HTMLInputElement).value).toBe("NES");
        const palettes = screen.getByRole("group", { name: "Palettes" });
        expect(within(palettes).getAllByTestId("swatch")).toHaveLength(32);
        const swatch = within(palettes).getAllByTestId("swatch")[5];
        expect(swatch.textContent).toBe("2A");
        expect(swatch.style.backgroundColor).toBe("rgb(88, 216, 84)");   // master colour 0x2a
    });

    it("draws the tile sheet and lets the palette be chosen", async () => {
        const { user } = setup();
        expect(screen.getByLabelText("Tile sheet")).toBeTruthy();
        expect((screen.getByRole("combobox", { name: "Palette" }) as HTMLSelectElement).value).toBe("0");
        await user.selectOptions(screen.getByRole("combobox", { name: "Palette" }), "6");
        expect((screen.getByRole("combobox", { name: "Palette" }) as HTMLSelectElement).value).toBe("6");
    });

    it("applies a hardware preset: choosing NES puts the NES hardware back", async () => {
        const custom = { ...NES_HARDWARE, patterns: 0x90000 };
        const { onChange, user } = setup(new Map(), tool({ hardware: custom, presetName: "mine" }));
        await user.click(screen.getByRole("combobox", { name: "Hardware preset" }));
        await user.click(screen.getByRole("option", { name: "NES" }));
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hardware: NES_HARDWARE, presetName: "NES" }));
    });

    it("edits a base address, and refuses one that overlaps another region", async () => {
        const { onChange, user } = setup();
        const field = screen.getByRole("textbox", { name: "Pattern tables address (hex)" });
        await user.clear(field);
        await user.type(field, "90000");
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hardware: expect.objectContaining({ patterns: 0x90000 }) }));
        onChange.mockClear();
        await user.clear(field);
        await user.type(field, "81000");
        expect(screen.getByRole("alert").textContent).toMatch(/overlap/i);
        expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ hardware: expect.objectContaining({ patterns: 0x81000 }) }));
    });

    it("captures the pattern and palette memory into the working data", async () => {
        const memory = new Map<number, number>([[NES_HARDWARE.patterns, 0x81], [NES_HARDWARE.palettes, 0x0f]]);
        const { onChange, user } = setup(memory);
        await user.click(screen.getByRole("button", { name: "Capture from memory" }));
        const data = onChange.mock.calls.at(-1)?.[0].data;
        expect(data.patterns[0]).toBe(0x81);
        expect(data.palettes[0]).toBe(0x0f);
    });

    it("marks the data to load at Run, and edits a tile into the working data", async () => {
        const { onChange, user } = setup();
        await user.click(screen.getByRole("checkbox", { name: "Load at Run" }));
        expect(onChange.mock.calls.at(-1)?.[0].data.loadAtRun).toBe(true);
        await user.click(screen.getByRole("radio", { name: "Colour 2" }));
        await user.click(screen.getByRole("button", { name: "Pixel 7,0" }));
        expect(onChange.mock.calls.at(-1)?.[0].data.patterns[8]).toBe(0b00000001);
    });

    it("has its own data presets, none built in, and saves the working data under a name", async () => {
        const { user } = setup();
        const field = screen.getByRole("combobox", { name: "Data preset" });
        await user.click(field);
        expect(within(screen.getByRole("listbox")).queryAllByRole("option")).toHaveLength(0);
        await user.type(field, "tiles");
        await user.click(screen.getByRole("option", { name: "Save as preset “tiles”" }));
        expect(localStorage.getItem("sicxe.presets.ppu-data.p1")).toContain("tiles");
    });
});
