import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import { __resetToolsForTests } from "@/lib/tools/registry";
import { registerBuiltinTools } from "@/lib/tools/builtin";

const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    setFile: vi.fn(),
    loadFile: vi.fn(),
    loadFiles: vi.fn(),
    clear: vi.fn(),
    step: vi.fn(),
    reset: vi.fn(),
    resolve: vi.fn(),
    device: vi.fn(),
    interrupt: vi.fn(),
}));

const FILES = vi.hoisted(() => ({ "main.asm": "PROG    START 0\n        RSUB\n        END\n" }));

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));
vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: (id: string) => ({ id, name: "Pad", architecture: "SIC/XE", files: { ...FILES } }),
    saveStoredProject: () => [],
    syncProjectToSession: async () => "session",
}));
vi.mock("@/lib/language/LanguageClient", () => ({
    AssemblerLanguageClient: class {
        saveDocument = async () => {};
        onCatalog = () => () => {};
        dispose() {}
    },
}));
vi.mock("@/components/CodeEditor", () => ({ CodeEditor: () => <textarea aria-label="editor stand-in" /> }));
vi.mock("@/components/Console", () => ({ Console: () => <textarea aria-label="terminal stand-in" /> }));

const ARCH: ArchitectureInfo = {
    name: "SIC/XE",
    description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 20, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

async function openPage() {
    const user = userEvent.setup();
    render(<EditorPage projectId="demo" />);
    await screen.findByRole("button", { name: "Run" });
    return user;
}

async function addClock(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByText("Clock"));
}

const button = (name: string) => screen.getByRole("button", { name });
const instruction = (): ExecutionEvent => ({ type: "InstructionExecuted", instruction: null });

describe("EditorPage clock tool", () => {
    beforeEach(() => {
        localStorage.clear();
        Element.prototype.scrollIntoView = vi.fn();
        registerBuiltinTools();
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Pad", architecture: "SIC/XE", files: { ...FILES } },
            arch: ARCH,
        });
        fake.loadFile.mockResolvedValue([]);
        fake.device.mockResolvedValue({ devices: [] });
        fake.interrupt.mockResolvedValue({ pending: 0, events: [] });
        fake.step.mockResolvedValue([instruction()]);
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        __resetToolsForTests();
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    async function runWithClock(user: ReturnType<typeof userEvent.setup>, hz: string, enabled = true) {
        await addClock(user);
        const field = screen.getByRole("spinbutton", { name: "Frequency (Hz)" });
        fireEvent.change(field, { target: { value: hz } });
        if (!enabled) await user.click(screen.getByRole("checkbox", { name: "Running" }));
        await user.click(button("Run"));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
    }

    it("attaches the clock after Run, and sends interrupts only while the program runs", async () => {
        const user = await openPage();
        await runWithClock(user, "1000");
        expect(fake.device).toHaveBeenCalledWith("attach 20 clock");
        await act(() => new Promise<void>((resolve) => setTimeout(resolve, 80)));
        expect(fake.interrupt).not.toHaveBeenCalled();  // nothing runs yet

        await user.click(button("Continue"));
        await waitFor(() => expect(fake.interrupt.mock.calls.some(([device]) => device === 0x20)).toBe(true));

        await user.click(button("Pause"));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
        const sent = fake.interrupt.mock.calls.length;
        await act(() => new Promise<void>((resolve) => setTimeout(resolve, 120)));
        expect(fake.interrupt.mock.calls.length).toBe(sent);  // paused: no ticks, and no burst afterwards
    });

    it("sends no interrupt when the clock is switched off", async () => {
        const user = await openPage();
        await runWithClock(user, "1000", false);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step.mock.calls.length).toBeGreaterThan(2));
        await user.click(button("Pause"));
        expect(fake.interrupt).not.toHaveBeenCalled();
    });

    it("shows the ticks sent in the tool tab", async () => {
        const user = await openPage();
        await runWithClock(user, "1000");
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.interrupt).toHaveBeenCalled());
        await user.click(button("Pause"));
        await waitFor(() => expect(screen.getByText(/^Ticks sent: [1-9]/)).toBeTruthy(), { timeout: 3000 });
    });

    it("keeps ticking while the CPU is idle, and the handler runs once the interrupt is taken", async () => {
        const user = await openPage();
        let woken = false;
        fake.step.mockImplementation(async () => (woken
            ? [{ type: "InterruptTaken", class: 4, icode: 1, from: 3, to: 0x200 }, instruction(), { type: "ProgramHalted" }]
            : [{ type: "CpuIdle" }]));
        fake.interrupt.mockImplementation(async () => { woken = true; return { pending: 0x200, events: [] }; });
        await runWithClock(user, "1000");
        await user.click(button("Continue"));

        await waitFor(() => expect(fake.interrupt.mock.calls.some(([device]) => device === 0x20)).toBe(true));
        await waitFor(() => expect(button("Continue")).toBeTruthy());       // the handler ran and the program halted
        expect(fake.step.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});
