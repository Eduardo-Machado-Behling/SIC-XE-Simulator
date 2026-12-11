import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ControllerTab } from "@/components/tools/ControllerTab";
import { defaultControllerConfig } from "@/lib/tools/controller";
import type { ToolContext, ToolInstance } from "@/lib/tools/registry";

const tool = (config: Record<string, unknown> = { ...defaultControllerConfig() }): ToolInstance => ({ id: "tool-controller-1", kind: "controller", config });

function setup(overrides: { tool?: ToolInstance; context?: Partial<ToolContext> } = {}) {
    const onChange = vi.fn();
    const instance = overrides.tool ?? tool();
    const context = { simulator: {}, projectId: "p1", tools: [instance], interruptsUnavailable: false, controllerBytes: {}, ...overrides.context } as unknown as ToolContext;
    render(<ControllerTab tool={instance} onChange={onChange} context={context} />);
    return { onChange, user: userEvent.setup() };
}

describe("ControllerTab", () => {
    afterEach(() => localStorage.clear());

    it("shows the device, the channel, the trigger and a key for each of the 8 buttons", () => {
        setup();
        expect((screen.getByRole("textbox", { name: "Device number (hex)" }) as HTMLInputElement).value).toBe("10");
        expect(screen.getByText("channel 1")).toBeTruthy();
        expect((screen.getByRole("combobox", { name: "Trigger" }) as HTMLSelectElement).value).toBe("change");
        for (const label of ["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"]) {
            expect(screen.getByRole("button", { name: `Change key for ${label}` })).toBeTruthy();
        }
        expect(screen.getByText("KeyX")).toBeTruthy();
    });

    it("edits the device number and the trigger", async () => {
        const { onChange, user } = setup();
        const field = screen.getByRole("textbox", { name: "Device number (hex)" });
        await user.clear(field);
        await user.type(field, "2a");
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ device: 0x2a }));
        fireEvent.change(screen.getByRole("combobox", { name: "Trigger" }), { target: { value: "press" } });
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ trigger: "press" }));
    });

    it("remaps a button with the next key, and Esc cancels the capture without being mapped", async () => {
        const { onChange, user } = setup();
        await user.click(screen.getByRole("button", { name: "Change key for A" }));
        expect(screen.getByText(/Press a key/)).toBeTruthy();
        fireEvent.keyDown(window, { code: "KeyQ", key: "q" });
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ keys: expect.objectContaining({ a: "KeyQ" }) }));

        await user.click(screen.getByRole("button", { name: "Change key for B" }));
        fireEvent.keyDown(window, { code: "Escape", key: "Escape" });
        expect(screen.queryByText(/Press a key/)).toBeNull();
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("moves a key from the button that had it", async () => {
        const { onChange, user } = setup();
        await user.click(screen.getByRole("button", { name: "Change key for B" }));
        fireEvent.keyDown(window, { code: "KeyX", key: "x" });
        const keys = onChange.mock.calls.at(-1)?.[0].keys;
        expect(keys.b).toBe("KeyX");
        expect(keys.a).toBeNull();
    });

    it("lights the boxes of the live byte", () => {
        setup({ context: { controllerBytes: { "tool-controller-1": 0b00010001 } } });
        const lit = screen.getAllByTestId("button-bit").filter((box) => box.getAttribute("data-lit") === "true");
        expect(lit.map((box) => box.getAttribute("data-button"))).toEqual(["a", "up"]);
    });

    it("explains a refused device number and an interrupt backend that is not there yet", () => {
        const first = tool();
        const second = { ...tool(), id: "tool-controller-2" };
        setup({ tool: second, context: { tools: [first, second], interruptsUnavailable: true } });
        expect(screen.getByRole("alert").textContent).toMatch(/already used/i);
        expect(screen.getByText("Interrupts are not available in this backend yet")).toBeTruthy();
    });
});
