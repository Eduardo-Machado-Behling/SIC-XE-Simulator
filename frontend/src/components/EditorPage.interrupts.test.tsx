import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ConsoleHandle } from "@/components/Console";
import { translate } from "@/lib/i18n";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";

// The simulator talks to the backend over a WebSocket; this fake stands in for it.
const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    setFile: vi.fn(),
    loadFile: vi.fn(),
    step: vi.fn(),
    input: vi.fn(),
    stepBack: vi.fn(),
    reset: vi.fn(),
    clear: vi.fn(),
    interrupt: vi.fn(),
    timerBase: vi.fn(),
    setBreakpoints: vi.fn(),
    resolve: vi.fn(),
}));

const term = vi.hoisted(() => ({
    logs: [] as { text: string; level?: string }[],
    events: [] as unknown[],
    props: {} as { onCommand?: (command: string, handle: unknown) => void },
}));

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));

vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: (id: string) => ({ id, name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } }),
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

vi.mock("@/components/CodeEditor", () => ({ CodeEditor: () => null }));
vi.mock("@/components/Console", async () => {
    const actual = await vi.importActual<typeof import("@/components/Console")>("@/components/Console");
    return {
        ...actual,
        Console: (props: { handleRef?: { current: ConsoleHandle | null } } & typeof term.props) => {
            term.props = props;
            if (props.handleRef) {
                props.handleRef.current = {
                    write: () => {},
                    log: (text, level) => { term.logs.push({ text, level }); },
                    writeEvents: (events) => { term.events.push(...events); },
                    clear: () => {},
                    prompt: () => {},
                };
            }
            return null;
        },
    };
});

const ARCH: ArchitectureInfo = {
    name: "SIC/XE",
    description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 10, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [
        { id: 1, name: "A", description: "Accumulator", width: 3, type: "special_purpose" },
        { id: 9, name: "SW", description: "Status word", width: 3, type: "special_purpose" },
        { id: 100, name: "TIMER", description: "Interval timer", width: 3, type: "internal" },
        { id: 102, name: "PEND", description: "Pending interrupts", width: 3, type: "internal" },
    ],
    instructions: [],
};

const executed: ExecutionEvent = { type: "InstructionExecuted", instruction: null };
const taken: ExecutionEvent = { type: "InterruptTaken", class: 4, icode: 1, from: 3, to: 0x200 };
const idle: ExecutionEvent = { type: "CpuIdle" };
const halted: ExecutionEvent = { type: "ProgramHalted" };

async function openPage() {
    const user = userEvent.setup();
    render(<EditorPage projectId="demo" />);
    await screen.findByRole("button", { name: "Run" });
    return user;
}

async function run(user: ReturnType<typeof userEvent.setup>) {
    const calls = fake.loadFile.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(fake.loadFile.mock.calls.length).toBe(calls + 1));
    await act(async () => {
        await Promise.resolve(fake.loadFile.mock.results.at(-1)?.value).catch(() => {});
    });
}

const field = () => screen.getByRole("textbox", { name: "Instructions per timer millisecond" }) as HTMLInputElement;
// Typing into a page-sized tree is flaky under user-event (the link settings test does the same).
function enterTimerBase(text: string) {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.keyDown(field(), { key: "Enter" });
}
const logs = () => term.logs.map((log) => log.text);
// The handle the terminal gives a command: its log lands where the page's own logs do.
const handle = () => ({ log: (text: string, level?: string) => { term.logs.push({ text, level }); } });

describe("EditorPage interrupts", () => {
    beforeEach(() => {
        term.logs = [];
        term.events = [];
        term.props = {};
        localStorage.clear();
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } },
            arch: ARCH,
        });
        fake.setFile.mockResolvedValue(undefined);
        fake.loadFile.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        fake.timerBase.mockResolvedValue([]);
        fake.setBreakpoints.mockResolvedValue([]);
        fake.interrupt.mockResolvedValue({ pending: 0x200, events: [] });
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("shows the Interrupts section under the registers, and keeps internal registers out of the grid", async () => {
        await openPage();
        expect(screen.getByRole("group", { name: "Status word" })).toBeTruthy();
        expect(screen.getByRole("group", { name: "Interval timer" })).toBeTruthy();
        expect(screen.getByRole("group", { name: "Pending interrupts" })).toBeTruthy();
        // The grid has A and SW only.
        const grid = screen.getByRole("heading", { name: "Registers" }).closest("aside") as HTMLElement;
        expect(grid.textContent).toContain("SW");
        expect(grid.textContent).not.toContain("TIMER");
        expect(grid.textContent).not.toContain("PEND");
    });

    it("sends the time base after a Run, and again when it changes", async () => {
        const user = await openPage();
        expect(fake.timerBase).not.toHaveBeenCalled();           // nothing is loaded yet

        await run(user);
        await waitFor(() => expect(fake.timerBase).toHaveBeenCalledTimes(1));
        expect(fake.timerBase).toHaveBeenLastCalledWith(1);

        enterTimerBase("40");
        await waitFor(() => expect(fake.timerBase).toHaveBeenCalledTimes(2));
        expect(fake.timerBase).toHaveBeenLastCalledWith(40);
        expect(localStorage.getItem("sicxe.timerbase.demo")).toBe("40");

        await run(user);                                          // a new load resets the DLL's idea: send it again
        await waitFor(() => expect(fake.timerBase).toHaveBeenCalledTimes(3));
        expect(fake.timerBase).toHaveBeenLastCalledWith(40);
    });

    it("keeps a time base changed before any Run, and sends it with the first", async () => {
        const user = await openPage();
        enterTimerBase("9");
        expect(fake.timerBase).not.toHaveBeenCalled();
        await run(user);
        await waitFor(() => expect(fake.timerBase).toHaveBeenLastCalledWith(9));
    });

    it("reads the stored time base of the project", async () => {
        localStorage.setItem("sicxe.timerbase.demo", "250");
        await openPage();
        await waitFor(() => expect(field().value).toBe("250"));
    });

    it("raises an I/O interrupt from the terminal", async () => {
        const user = await openPage();
        await run(user);
        await act(async () => term.props.onCommand?.("interrupt 10", handle()));
        await waitFor(() => expect(fake.interrupt).toHaveBeenCalledWith(0x10));
        expect(logs().some((text) => /channel 1/i.test(text))).toBe(true);
    });

    it("sends program input from the terminal at any time, as typed, and shows what it caused", async () => {
        fake.input.mockResolvedValue([{ type: "RegisterWrite", name: "PEND", value: [0x80, 0, 0], old_value: [0, 0, 0] }]);
        const user = await openPage();
        await run(user);
        fake.step.mockReturnValue(new Promise(() => {}));
        await user.click(screen.getByRole("button", { name: "Continue" }));      // a program running, waiting for nothing
        await act(async () => term.props.onCommand?.("input OK now", handle()));
        await waitFor(() => expect(fake.input).toHaveBeenCalledWith("OK now"));
        await waitFor(() => expect(fake.resolve).toHaveBeenCalled());
        await act(async () => term.props.onCommand?.("input", handle()));
        await waitFor(() => expect(fake.input).toHaveBeenLastCalledWith(""));
        expect(term.logs.some((log) => log.level === "error")).toBe(false);
    });

    it("lists input in the help, in both languages", () => {
        expect(translate("en", "term.helpInput")).toMatch(/input/);
        expect(translate("pt", "term.helpInput")).toMatch(/input/);
    });

    it("refuses a bad device without asking the simulator", async () => {
        await openPage();
        for (const command of ["interrupt", "interrupt G1", "interrupt 123"]) {
            await act(async () => term.props.onCommand?.(command, handle()));
        }
        expect(fake.interrupt).not.toHaveBeenCalled();
        expect(term.logs.filter((log) => log.level === "error" && /device number from 00 to FF/.test(log.text))).toHaveLength(3);
    });

    it("shows the interrupts taken while it runs, and goes on while the CPU idles", async () => {
        const user = await openPage();
        await run(user);
        fake.step
            .mockResolvedValueOnce([executed, idle])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([taken, executed, halted]);
        await user.click(screen.getByRole("button", { name: "Continue" }));
        await waitFor(() => expect(logs()).toContain("Program halted (HALT)"));
        expect(fake.step.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(term.events).toContainEqual(taken);
        expect(term.events).toContainEqual(idle);
    });

    it("stops with a message when the CPU idles with I/O interrupts masked", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockRejectedValueOnce(new Error("CPU idle with I/O interrupts masked"));
        await user.click(screen.getByRole("button", { name: "Continue" }));
        await waitFor(() => expect(term.logs.some((log) => log.level === "error" && log.text === "CPU idle with I/O interrupts masked")).toBe(true));
        expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    });
});
