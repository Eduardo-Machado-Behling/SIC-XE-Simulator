import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { InterruptsPanel } from "@/components/InterruptsPanel";
import type { RegisterState } from "@/components/RegisterTable";

const registers = (values: { SW?: number; TIMER?: number; PEND?: number } = {}): RegisterState[] => [
    { id: 9, name: "SW", value: values.SW ?? 0x800000 },
    { id: 100, name: "TIMER", value: values.TIMER ?? 0 },
    { id: 101, name: "TICKS", value: 0 },
    { id: 102, name: "PEND", value: values.PEND ?? 0 },
];

function setup(values: Parameters<typeof registers>[0] = {}, timerBase = 1) {
    const onTimerBaseChange = vi.fn();
    render(<InterruptsPanel registers={registers(values)} timerBase={timerBase} onTimerBaseChange={onTimerBaseChange} />);
    return { onTimerBaseChange };
}

const field = () => screen.getByRole("textbox", { name: "Instructions per timer millisecond" }) as HTMLInputElement;

describe("InterruptsPanel status word", () => {
    it("decodes MODE, IDLE, ID, CC, MASK and ICODE", () => {
        setup({ SW: 0x8da004 });
        const sw = screen.getByRole("group", { name: "Status word" });
        expect(within(sw).getByText("Supervisor")).toBeTruthy();
        expect(within(sw).getByLabelText("Idle: no")).toBeTruthy();
        expect(within(sw).getByLabelText("ID: 3")).toBeTruthy();
        expect(within(sw).getByLabelText("Condition code: =")).toBeTruthy();
        expect(within(sw).getByLabelText("Class I: allowed")).toBeTruthy();
        expect(within(sw).getByLabelText("Class II: masked")).toBeTruthy();
        expect(within(sw).getByLabelText("Class III: allowed")).toBeTruthy();
        expect(within(sw).getByLabelText("Class IV: masked")).toBeTruthy();
        expect(within(sw).getByLabelText("ICODE: 04")).toBeTruthy();
    });

    it("shows user mode, idle and the other condition codes", () => {
        setup({ SW: 0x400000 });
        expect(screen.getByText("User")).toBeTruthy();
        expect(screen.getByLabelText("Idle: yes")).toBeTruthy();
        expect(screen.getByLabelText("Condition code: <")).toBeTruthy();
    });

    it("reads greater than from the condition code", () => {
        setup({ SW: 0x820000 });
        expect(screen.getByLabelText("Condition code: >")).toBeTruthy();
    });
});

describe("InterruptsPanel timer and pending set", () => {
    it("shows the timer in decimal and hex", () => {
        setup({ TIMER: 300 });
        const timer = screen.getByRole("group", { name: "Interval timer" });
        expect(within(timer).getByText("300")).toBeTruthy();
        expect(within(timer).getByText("0x00012C")).toBeTruthy();
    });

    it("lights the pending classes and I/O channels", () => {
        setup({ PEND: 0x01 | 0x04 | (0x100 << 15) | (0x100 << 1) });
        const pending = screen.getByRole("group", { name: "Pending interrupts" });
        expect(within(pending).getByLabelText("Class I: pending")).toBeTruthy();
        expect(within(pending).getByLabelText("Class II: not pending")).toBeTruthy();
        expect(within(pending).getByLabelText("Class III: pending")).toBeTruthy();
        expect(within(pending).getByLabelText("Channel F: pending")).toBeTruthy();
        expect(within(pending).getByLabelText("Channel 1: pending")).toBeTruthy();
        expect(within(pending).getByLabelText("Channel 0: not pending")).toBeTruthy();
        expect(within(pending).getAllByLabelText(/^Channel .: pending$/)).toHaveLength(2);
    });
});

describe("InterruptsPanel time base", () => {
    it("shows the setting", () => {
        setup({}, 250);
        expect(field().value).toBe("250");
    });

    it("commits a whole number on Enter", async () => {
        const { onTimerBaseChange } = setup();
        await userEvent.clear(field());
        await userEvent.type(field(), "40{Enter}");
        expect(onTimerBaseChange).toHaveBeenCalledTimes(1);
        expect(onTimerBaseChange).toHaveBeenCalledWith(40);
    });

    it("commits on blur and clamps to 1..1,000,000", async () => {
        const { onTimerBaseChange } = setup({}, 5);
        await userEvent.clear(field());
        await userEvent.type(field(), "5000000");
        await userEvent.tab();
        expect(onTimerBaseChange).toHaveBeenLastCalledWith(1_000_000);
        await userEvent.clear(field());
        await userEvent.type(field(), "0{Enter}");
        expect(onTimerBaseChange).toHaveBeenLastCalledWith(1);
    });

    it("puts the old value back for text that is not a number", async () => {
        const { onTimerBaseChange } = setup({}, 7);
        await userEvent.clear(field());
        await userEvent.type(field(), "abc{Enter}");
        expect(onTimerBaseChange).not.toHaveBeenCalled();
        expect(field().value).toBe("7");
    });

    it("restores the old value on Escape", async () => {
        const { onTimerBaseChange } = setup({}, 7);
        await userEvent.clear(field());
        await userEvent.type(field(), "99{Escape}");
        expect(onTimerBaseChange).not.toHaveBeenCalled();
        expect(field().value).toBe("7");
    });
});
