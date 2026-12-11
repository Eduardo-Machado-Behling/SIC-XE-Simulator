import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { CodeEditorProps } from "@/components/CodeEditor";
import type { CommandPaletteProps } from "@/components/CommandPalette";
import type { ConsoleHandle, ConsoleProps } from "@/components/Console";
import { macroReportFixture } from "@/lib/simulator/macroFixtures";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import type { ExecutionEvent, MacroReport } from "@/lib/simulator/ExecutionEvent";
import { MACRO_OUTPUT_FILE } from "@/lib/simulator/generatedFiles";

// The page with its backends faked: the simulator, the project store, the language service,
// the editors (their props are captured) and the terminal (its calls are recorded).
const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    loadFile: vi.fn(),
    step: vi.fn(),
    reset: vi.fn(),
    setBreakpoints: vi.fn(),
    resolve: vi.fn(),
}));
const consoleCalls = vi.hoisted(() => [] as unknown[][]);
const editors = vi.hoisted(() => new Map<string, unknown>());
const palette = vi.hoisted(() => ({ actions: [] as { id: string; label: string; onSelect: () => void }[] }));

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));

vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: () => ({ id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "PROG START 0" } }),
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

vi.mock("@/components/CodeEditor", () => ({
    CodeEditor: (props: CodeEditorProps) => {
        editors.set(props.path, props);
        return <div>{props.headerActions}</div>;
    },
}));

vi.mock("@/components/Console", () => ({
    Console: ({ handleRef }: ConsoleProps) => {
        const handle: ConsoleHandle = {
            write: (text) => { consoleCalls.push(["write", text]); },
            log: (text, level) => { consoleCalls.push(["log", text, level]); },
            writeEvents: (events) => { consoleCalls.push(["writeEvents", events]); },
            clear: () => {},
            prompt: () => {},
        };
        if (handleRef) handleRef.current = handle;
        return null;
    },
}));

vi.mock("@/components/CommandPalette", () => ({
    CommandPalette: (props: CommandPaletteProps) => {
        // The page also renders the tool finders, which have no actions of their own.
        if (props.actions.length > 0) palette.actions = props.actions;
        return null;
    },
}));

const ARCH: ArchitectureInfo = {
    name: "SIC/XE",
    description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 10, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

const demo: MacroReport = macroReportFixture;
const editorProps = (path: string) => editors.get(path) as CodeEditorProps;
const logs = () => consoleCalls.filter((call) => call[0] === "log").map((call) => call[1]);

const fetched = (address: number, sourceLine: number): ExecutionEvent => ({
    type: "InstructionFetched", address, bytes: [0, 0, 0], value: 0, source_line: sourceLine, source_file: "main.asm", preview: true,
});
const executed: ExecutionEvent = { type: "InstructionExecuted", instruction: null };
const pcWrite = (value: number): ExecutionEvent => ({ type: "RegisterWrite", name: "PC", bytes: [0, 0, value], value, old_bytes: [0, 0, 0], old_value: 0 });
const hit = (address: number): ExecutionEvent => ({ type: "BreakpointHit", address });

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

describe("EditorPage breakpoints", () => {
    beforeEach(() => {
        consoleCalls.length = 0;
        editors.clear();
        localStorage.clear();
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Demo", architecture: "SIC/XE", files: { "main.asm": "PROG START 0" } },
            arch: ARCH,
        });
        fake.loadFile.mockResolvedValue([]);
        fake.reset.mockResolvedValue([]);
        fake.step.mockResolvedValue([]);
        fake.setBreakpoints.mockResolvedValue([]);
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("toggles a breakpoint from the margin, shows it and stores it", async () => {
        await openPage();
        expect(editorProps("main.asm").breakpointLines).toEqual([]);

        act(() => editorProps("main.asm").onToggleBreakpoint?.(5));
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([5]));
        expect(localStorage.getItem("sicxe.breakpoints.demo")).toBe('[{"file":"main.asm","line":5}]');

        act(() => editorProps("main.asm").onToggleBreakpoint?.(5));
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([]));
        expect(localStorage.getItem("sicxe.breakpoints.demo")).toBe("[]");
    });

    it("reads the stored breakpoints of the project when it opens", async () => {
        localStorage.setItem("sicxe.breakpoints.demo", '[{"file":"main.asm","line":3},{"file":"other.asm","line":9}]');
        await openPage();
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([3]));
    });

    it("sends nothing while no program is loaded, then the specs after Run and after each toggle", async () => {
        const user = await openPage();
        act(() => editorProps("main.asm").onToggleBreakpoint?.(5));
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([5]));
        expect(fake.setBreakpoints).not.toHaveBeenCalled();

        await run(user);
        await waitFor(() => expect(fake.setBreakpoints).toHaveBeenCalledTimes(1));
        expect(fake.setBreakpoints).toHaveBeenLastCalledWith([{ file: "main.asm", lines: [5] }]);

        act(() => editorProps("main.asm").onToggleBreakpoint?.(5));
        await waitFor(() => expect(fake.setBreakpoints).toHaveBeenCalledTimes(2));
        expect(fake.setBreakpoints).toHaveBeenLastCalledWith([]);
    });

    it("maps a macro call line to the lines of its expansion", async () => {
        const user = await openPage();
        act(() => editorProps("main.asm").onToggleBreakpoint?.(13));
        fake.loadFile.mockResolvedValueOnce([{ type: "MacrosExpanded", details: { ...demo, source: "main.asm" } }]);
        await run(user);
        await waitFor(() => expect(fake.setBreakpoints).toHaveBeenCalled());
        expect(fake.setBreakpoints).toHaveBeenLastCalledWith([{ file: "main.asm", lines: [3, 4, 5, 6, 7] }]);
    });

    it("gives the generated MASMAPRG.ASM editor no margin toggle", async () => {
        const user = await openPage();
        fake.loadFile.mockResolvedValueOnce([{ type: "MacrosExpanded", details: { ...demo, source: "main.asm" } }]);
        await run(user);
        await waitFor(() => expect(editors.has(MACRO_OUTPUT_FILE)).toBe(true));
        expect(editorProps(MACRO_OUTPUT_FILE).onToggleBreakpoint).toBeUndefined();
        expect(editorProps("main.asm").onToggleBreakpoint).toBeTypeOf("function");
    });

    it("has a palette entry that removes every breakpoint", async () => {
        const user = await openPage();
        act(() => editorProps("main.asm").onToggleBreakpoint?.(5));
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([5]));
        await run(user);

        const entry = palette.actions.find((action) => action.id === "clearBreakpoints");
        expect(entry?.label).toBe("Remove all breakpoints");
        act(() => entry?.onSelect());
        await waitFor(() => expect(editorProps("main.asm").breakpointLines).toEqual([]));
        expect(localStorage.getItem("sicxe.breakpoints.demo")).toBe("[]");
        await waitFor(() => expect(fake.setBreakpoints).toHaveBeenLastCalledWith([]));
    });

    it("tells where Continue stopped", async () => {
        const user = await openPage();
        await run(user);
        fake.step.mockResolvedValueOnce([executed, pcWrite(6), fetched(6, 4), hit(6)]);
        await user.click(screen.getByRole("button", { name: "Continue" }));
        await waitFor(() => expect(logs()).toContain("Stopped at breakpoint at 0x000006 (main.asm:4)"));
        expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    });

    it("names the source line of a macro call, not the MASMAPRG.ASM line", async () => {
        const user = await openPage();
        fake.loadFile.mockResolvedValueOnce([{ type: "MacrosExpanded", details: { ...demo, source: "main.asm" } }]);
        await run(user);
        // MASMAPRG.ASM line 5 is inside the expansion of the call on source line 13.
        fake.step.mockResolvedValueOnce([executed, pcWrite(6), fetched(6, 5), hit(6)]);
        await user.click(screen.getByRole("button", { name: "Continue" }));
        await waitFor(() => expect(logs()).toContain("Stopped at breakpoint at 0x000006 (main.asm:13)"));
    });
});
