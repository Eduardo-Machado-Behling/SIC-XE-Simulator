import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClockTab } from "@/components/tools/ClockTab";
import { defaultClockConfig } from "@/lib/tools/clock";
import type { ToolContext, ToolInstance } from "@/lib/tools/registry";

const tool = (config: Record<string, unknown> = { ...defaultClockConfig() }): ToolInstance => ({ id: "tool-clock-1", kind: "clock", config });

function setup(context: Partial<ToolContext> = {}, instance = tool()) {
    const onChange = vi.fn();
    const full = { simulator: {}, projectId: "p1", tools: [instance], interruptsUnavailable: false, controllerBytes: {}, clockStats: {}, ...context } as unknown as ToolContext;
    render(<ClockTab tool={instance} onChange={onChange} context={full} />);
    return { onChange, user: userEvent.setup() };
}

describe("ClockTab", () => {
    afterEach(() => localStorage.clear());

    it("shows the device, its channel, the frequency and the on switch", () => {
        setup();
        expect((screen.getByRole("textbox", { name: "Device number (hex)" }) as HTMLInputElement).value).toBe("20");
        expect(screen.getByText("channel 2")).toBeTruthy();
        expect((screen.getByRole("spinbutton", { name: "Frequency (Hz)" }) as HTMLInputElement).value).toBe("60");
        expect((screen.getByRole("checkbox", { name: "Running" }) as HTMLInputElement).checked).toBe(true);
    });

    it("changes the frequency only to a whole number from 1 to 1000", () => {
        const { onChange } = setup();
        const field = screen.getByRole("spinbutton", { name: "Frequency (Hz)" });
        fireEvent.change(field, { target: { value: "120" } });
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hz: 120 }));
        onChange.mockClear();
        fireEvent.change(field, { target: { value: "0" } });
        fireEvent.change(field, { target: { value: "1001" } });
        fireEvent.change(field, { target: { value: "2.5" } });
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByRole("alert").textContent).toMatch(/1 to 1000/);
    });

    it("switches on and off", async () => {
        const { onChange, user } = setup();
        await user.click(screen.getByRole("checkbox", { name: "Running" }));
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
    });

    it("shows the ticks sent and the measured rate", () => {
        setup({ clockStats: { "tool-clock-1": { ticks: 125, hz: 59 } } });
        expect(screen.getByText("Ticks sent: 125")).toBeTruthy();
        expect(screen.getByText("Measured: 59 Hz")).toBeTruthy();
    });

    it("has the built-in 60 Hz preset, which applies its frequency", async () => {
        const { onChange, user } = setup({}, tool({ ...defaultClockConfig(), hz: 10 }));
        await user.click(screen.getByRole("combobox", { name: "Preset" }));
        await user.click(screen.getByRole("option", { name: "60 Hz" }));
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hz: 60, presetName: "60 Hz" }));
    });

    it("refuses a device number another tool has", () => {
        const first = tool();
        const second = { ...tool(), id: "tool-clock-2" };
        setup({ tools: [first, second] }, second);
        expect(screen.getByRole("alert").textContent).toMatch(/already used/i);
    });
});
