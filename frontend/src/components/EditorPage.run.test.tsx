import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ConsoleHandle } from "@/components/Console";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { SimulatorCommandError } from "@/lib/transport/SimulatorTransport";

// The simulator talks to the backend over a WebSocket; this fake stands in for it.
const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    setFile: vi.fn(),
    loadFile: vi.fn(),
    step: vi.fn(),
    input: vi.fn(),
    stepBack: vi.fn(),
    undoLimit: vi.fn(),
    reset: vi.fn(),
    clear: vi.fn(),
    resolve: vi.fn(),
}));

// What the mocked terminal was asked to show, and the props the page gave it.
const term = vi.hoisted(() => ({
    logs: [] as { text: string; level?: string }[],
    written: [] as string[],
    events: [] as unknown[],
    props: {} as {
        onCommand?: (command: string, handle: unknown) => void;
        inputPrompt?: string | null;
        onInput?: (line: string) => void;
    },
}));

vi.mock("@/lib/simulator/Simulator", () => ({
    Simulator: { get: () => fake },
}));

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
                    write: (text) => { term.written.push(text); },
                    log: (text, level) => { term.logs.push({ text, level }); },
                    writeEvents: (events) => { term.events.push(...events); },
                    clear: () => {},
                    prompt: () => { term.written.push("<prompt>"); },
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
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

const executed = (): ExecutionEvent => ({ type: "InstructionExecuted", instruction: null });
const fetched = (address: number): ExecutionEvent => ({ type: "InstructionFetched", address, bytes: [0, 0, 0], value: 0 });
const pcWrite = (value: number): ExecutionEvent => ({ type: "RegisterWrite", name: "PC", bytes: [0, 0, value], value, old_bytes: [0, 0, 0], old_value: 0 });
const halted = (): ExecutionEvent => ({ type: "ProgramHalted" });
const wantsInput = (): ExecutionEvent => ({ type: "InputRequested", device: 0xf1 });
const output = (byte: number): ExecutionEvent => ({ type: "DeviceWrite", device: 5, byte });
const instruction = (pc: number): ExecutionEvent[] => [fetched(pc - 3), executed(), pcWrite(pc)];
const wantsInputBatch = (): ExecutionEvent[] => [...instruction(3), wantsInput()];

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

async function openPage() {
    const user = userEvent.setup();
    render(<EditorPage projectId="demo" />);
    await screen.findByRole("button", { name: "Run" });
    return user;
}

// Run assembles and loads the open file; wait until its load has settled.
async function run(user: ReturnType<typeof userEvent.setup>) {
    const calls = fake.loadFile.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(fake.loadFile.mock.calls.length).toBe(calls + 1));
    await act(async () => {
        await Promise.resolve(fake.loadFile.mock.results.at(-1)?.value).catch(() => {});
    });
}

const button = (name: string) => screen.getByRole("button", { name });

describe("EditorPage Continue and Pause", () => {
    beforeEach(() => {
        term.logs = [];
        term.written = [];
        term.events = [];
        term.props = {};
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } },
            arch: ARCH,
        });
        fake.setFile.mockResolvedValue(undefined);
        fake.loadFile.mockResolvedValue([]);
        fake.reset.mockResolvedValue([]);
        fake.clear.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(window, "confirm").mockReturnValue(true);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("runs with a count, shows Pause while running and Continue again after HALT", async () => {
        const user = await openPage();
        await run(user);

        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.click(button("Continue"));

        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        const count = fake.step.mock.calls[0][0];
        expect(Number.isInteger(count) && count >= 1 && count <= 1000).toBe(true);
        expect(button("Pause")).toBeTruthy();
        expect((button("Step") as HTMLButtonElement).disabled).toBe(true);

        await act(async () => response.resolve([...instruction(3), ...instruction(6), halted()]));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
        expect((button("Step") as HTMLButtonElement).disabled).toBe(false);

        expect(term.logs.map((log) => log.text)).toContain("Program halted (HALT)");
        // No per-instruction trace: only program output is written while running.
        expect(term.events).toEqual([]);
        expect(fake.step).toHaveBeenCalledTimes(1);
    });

    it("writes the program's output bytes and nothing else of the batch", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce([...instruction(3), output(79), ...instruction(6), output(75), halted()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(term.events.length).toBe(2));
        expect(term.events).toEqual([output(79), output(75)]);
    });

    it("pauses on request: the batch in flight is applied and no other is sent", async () => {
        const user = await openPage();
        await run(user);
        await user.click(button("MAX"));

        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        // MAX asks for lean batches, 20,000 instructions a frame.
        expect(fake.step.mock.calls[0].slice(0, 2)).toEqual([20_000, true]);

        await user.click(button("Pause"));
        const resolved = fake.resolve.mock.calls.length;
        await act(async () => response.resolve([...instruction(3), output(65)]));

        await waitFor(() => expect(button("Continue")).toBeTruthy());
        expect(fake.resolve.mock.calls.length).toBe(resolved + 1);   // the in-flight batch was applied
        expect(term.events).toEqual([output(65)]);
        expect(term.logs.map((log) => log.text)).toContain("Paused");
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(fake.step).toHaveBeenCalledTimes(1);
    });

    it("stops the loop before Reset runs, and applies the batch that was in flight first", async () => {
        const user = await openPage();
        await run(user);
        await user.click(button("MAX"));

        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));

        await user.click(button("Reset"));
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(fake.reset).not.toHaveBeenCalled();                    // waits for the request in flight

        const before = fake.resolve.mock.calls.length;
        await act(async () => response.resolve(instruction(3)));
        await waitFor(() => expect(fake.reset).toHaveBeenCalledTimes(1));
        expect(fake.resolve.mock.calls.length).toBeGreaterThan(before);
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(fake.step).toHaveBeenCalledTimes(1);                   // the loop did not go on
        expect(button("Continue")).toBeTruthy();
    });

    it("stops the loop before Run loads again", async () => {
        const user = await openPage();
        await run(user);
        await user.click(button("MAX"));
        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));

        await user.click(button("Run"));
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(fake.loadFile).toHaveBeenCalledTimes(1);               // still the first load
        await act(async () => response.resolve(instruction(3)));
        await waitFor(() => expect(fake.loadFile).toHaveBeenCalledTimes(2));
        expect(fake.step).toHaveBeenCalledTimes(1);
    });

    it("shows the failure of a step as an error and stops", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockRejectedValueOnce(new Error("device 07 is not connected"));
        await user.click(button("Continue"));
        await waitFor(() => expect(term.logs.some((log) => log.level === "error" && /device 07/.test(log.text))).toBe(true));
        expect(button("Continue")).toBeTruthy();
    });

    it("has continue and pause commands in the terminal", async () => {
        const user = await openPage();
        await run(user);
        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        act(() => term.props.onCommand?.("continue", {}));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        expect(button("Pause")).toBeTruthy();

        act(() => term.props.onCommand?.("pause", {}));
        await act(async () => response.resolve(instruction(3)));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
    });

    it("toggles with F8", async () => {
        const user = await openPage();
        await run(user);
        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.keyboard("{F8}");
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        expect(button("Pause")).toBeTruthy();
        await user.keyboard("{F8}");
        await act(async () => response.resolve(instruction(3)));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
    });
});

describe("EditorPage input for RD", () => {
    beforeEach(() => {
        term.logs = [];
        term.written = [];
        term.events = [];
        term.props = {};
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } },
            arch: ARCH,
        });
        fake.setFile.mockResolvedValue(undefined);
        fake.loadFile.mockResolvedValue([]);
        fake.reset.mockResolvedValue([]);
        fake.input.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("asks for a line when a run reaches an RD, sends it, and goes on until HALT", async () => {
        const user = await openPage();
        await run(user);
        expect(term.props.inputPrompt ?? null).toBeNull();

        fake.step.mockResolvedValueOnce([...instruction(3), wantsInput()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));
        expect(term.logs.map((log) => log.text)).toContain("Waiting for input on device F1. Type a line and press Enter.");
        expect(button("Continue")).toBeTruthy();                      // the run stopped

        fake.step.mockResolvedValueOnce([...instruction(6), output(79), ...instruction(9), output(75), halted()]);
        await act(async () => term.props.onInput?.("OK"));

        expect(fake.input).toHaveBeenCalledWith("OK");
        await waitFor(() => expect(term.events).toEqual([output(79), output(75)]));
        await waitFor(() => expect(term.logs.map((log) => log.text)).toContain("Program halted (HALT)"));
        expect(term.props.inputPrompt ?? null).toBeNull();
        expect(fake.step).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(term.written).toContain("<prompt>"));   // the command prompt is back
    });

    it("sends an empty line as it is", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce(wantsInputBatch());
        await user.click(button("Continue"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));
        await act(async () => term.props.onInput?.(""));
        expect(fake.input).toHaveBeenCalledWith("");
    });

    it("keeps waiting when the simulator rejects the line", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce(wantsInputBatch());
        await user.click(button("Continue"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));

        fake.input.mockRejectedValueOnce(
            new SimulatorCommandError({ type: "x", status: 400, title: "Invalid request", detail: "input must be Latin-1" }),
        );
        await act(async () => term.props.onInput?.("€"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));
        expect(term.logs).toContainEqual({ text: "input must be Latin-1", level: "error" });
        expect(fake.step).toHaveBeenCalledTimes(1);                   // the program did not go on
    });

    it("waits after a single Step too, and does not run on after the line", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce([wantsInput()]);
        await user.click(button("Step"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));

        await act(async () => term.props.onInput?.("A"));
        expect(fake.input).toHaveBeenCalledWith("A");
        await waitFor(() => expect(term.props.inputPrompt ?? null).toBeNull());
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(fake.step).toHaveBeenCalledTimes(1);
    });

    it("drops the wait when the machine is reset", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce(wantsInputBatch());
        await user.click(button("Continue"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));
        await user.click(button("Reset"));
        await waitFor(() => expect(term.props.inputPrompt ?? null).toBeNull());
    });
});

const stepBackEvents = (): ExecutionEvent[] => [
    { type: "StepBack", writes: [pcWrite(0)] },
    pcWrite(0),
    { type: "InstructionFetched", address: 0, bytes: [0, 0, 0], value: 0, preview: true },
];

describe("EditorPage Step Back", () => {
    beforeEach(() => {
        term.logs = [];
        term.written = [];
        term.events = [];
        term.props = {};
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } },
            arch: ARCH,
        });
        fake.setFile.mockResolvedValue(undefined);
        fake.loadFile.mockResolvedValue([]);
        fake.reset.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        fake.input.mockResolvedValue([]);
        fake.stepBack.mockResolvedValue(stepBackEvents());
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    const stepBackButton = () => screen.getByRole("button", { name: "Step back" }) as HTMLButtonElement;

    it("is off after Run, on after a Step, and off again once that step is undone", async () => {
        const user = await openPage();
        await run(user);
        expect(stepBackButton().disabled).toBe(true);

        fake.step.mockResolvedValueOnce(instruction(3));
        await user.click(button("Step"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        await user.click(stepBackButton());
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(stepBackButton().disabled).toBe(true));
        expect(term.logs.map((log) => log.text)).toContain("Stepping back one instruction");
    });

    it("counts every instruction of a run, and a reset starts again", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce([...instruction(3), ...instruction(6), halted()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        await user.click(button("Reset"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(true));
    });

    it("is off while the program runs", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce(instruction(3));
        await user.click(button("Step"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        const response = deferred<ExecutionEvent[]>();
        fake.step.mockReturnValueOnce(response.promise);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(2));
        expect(stepBackButton().disabled).toBe(true);
        await act(async () => response.resolve([...instruction(6), halted()]));
        await waitFor(() => expect(button("Continue")).toBeTruthy());
    });

    it("answers F7 and the back command", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValue(instruction(3));
        await user.click(button("Step"));
        await user.click(button("Step"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        await user.keyboard("{F7}");
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));   // one step is still undoable

        act(() => term.props.onCommand?.("back", {}));
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(stepBackButton().disabled).toBe(true));

        await user.keyboard("{F7}");                                          // nothing left: ignored
        expect(fake.stepBack).toHaveBeenCalledTimes(2);
    });

    it("leaves input mode when the waiting RD is undone", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce([...instruction(3), wantsInput()]);
        await user.click(button("Step"));
        await waitFor(() => expect(term.props.inputPrompt).toBe("F1"));

        await user.click(stepBackButton());
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(term.props.inputPrompt ?? null).toBeNull());
    });

    it("shows a refused step back as an error and keeps the depth", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce(instruction(3));
        await user.click(button("Step"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        fake.stepBack.mockRejectedValueOnce(new Error("nothing to step back"));
        await user.click(stepBackButton());
        await waitFor(() => expect(term.logs.some((log) => log.level === "error" && /nothing to step back/.test(log.text))).toBe(true));
        expect(stepBackButton().disabled).toBe(false);
    });
});

describe("EditorPage lean batches and the undo limit", () => {
    beforeEach(() => {
        term.logs = [];
        term.written = [];
        term.events = [];
        term.props = {};
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "FIRST START 1000" } },
            arch: ARCH,
        });
        fake.setFile.mockResolvedValue(undefined);
        fake.loadFile.mockResolvedValue([]);
        fake.reset.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        fake.undoLimit.mockResolvedValue(2);
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    const stepBackButton = () => screen.getByRole("button", { name: "Step back" }) as HTMLButtonElement;

    it("asks for full batches at a slow speed and lean ones above 60 instructions a second", async () => {
        const user = await openPage();
        await run(user);
        await user.click(button("10"));
        fake.step.mockResolvedValueOnce([...instruction(3), halted()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        expect(fake.step.mock.calls[0][1]).toBe(false);
        await waitFor(() => expect(button("Continue")).toBeTruthy());

        await user.click(button("5000"));
        fake.step.mockResolvedValueOnce([...instruction(3), halted()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(2));
        expect(fake.step.mock.calls[1][1]).toBe(true);
    });

    it("takes the Step Back depth from a lean summary", async () => {
        fake.undoLimit.mockResolvedValue(100);
        const user = await openPage();
        await run(user);
        expect(stepBackButton().disabled).toBe(true);
        await user.click(button("MAX"));
        fake.step.mockResolvedValueOnce([pcWrite(9), { type: "BatchSummary", executed: 500, undoable: 40 }, halted()]);
        await user.click(button("Continue"));
        await waitFor(() => expect(term.logs.map((log) => log.text)).toContain("Program halted (HALT)"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));
    });

    it("never offers more step backs than the backend keeps", async () => {
        const user = await openPage();   // the limit is 2
        await run(user);
        fake.step.mockResolvedValue(instruction(3));
        for (let i = 0; i < 4; i += 1) await user.click(button("Step"));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));

        fake.stepBack.mockResolvedValue(stepBackEvents());
        await user.click(stepBackButton());
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(stepBackButton().disabled).toBe(false));
        await user.click(stepBackButton());
        await waitFor(() => expect(fake.stepBack).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(stepBackButton().disabled).toBe(true));   // 4 steps, but only 2 undoable
    });

    it("has no step back at all when the limit is 0", async () => {
        fake.undoLimit.mockResolvedValue(0);
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValue(instruction(3));
        await user.click(button("Step"));
        await waitFor(() => expect(fake.step).toHaveBeenCalledTimes(1));
        expect(stepBackButton().disabled).toBe(true);
    });
});
