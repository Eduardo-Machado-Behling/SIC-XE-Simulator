import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import { __resetToolsForTests } from "@/lib/tools/registry";
import { registerBuiltinTools } from "@/lib/tools/builtin";

const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    setFile: vi.fn(),
    loadFile: vi.fn(),
    loadFiles: vi.fn(),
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

async function addController(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByText("Controller"));
}

const press = (code: string, target: Element | Window = window) =>
    fireEvent.keyDown(target, { code, key: code });
const release = (code: string, target: Element | Window = window) =>
    fireEvent.keyUp(target, { code, key: code });
const frame = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));

describe("EditorPage controller tool", () => {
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
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        __resetToolsForTests();
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("attaches the controller as a latch after Run, and again after the next Run", async () => {
        const user = await openPage();
        await addController(user);
        expect(screen.getByRole("tab", { name: "Controller (10)" })).toBeTruthy();
        expect(fake.device).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalledWith("attach 10 latch"));

        fake.device.mockClear();
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalledWith("attach 10 latch"));
    });

    it("keeps Step and Continue off until a Run loads a program, so nothing runs through empty memory", async () => {
        const user = await openPage();
        expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole("button", { name: "Step" }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.keyDown(window, { key: "F8", code: "F8" });
        await frame();
        expect(fake.step).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(false));
    });

    it("sends the button byte and one interrupt per frame while the Screen has focus", async () => {
        const user = await openPage();
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
        fake.device.mockClear();

        await user.click(screen.getByRole("tab", { name: "Screen" }));
        const panel = document.querySelector("[data-bottom-screen]") as HTMLElement;
        panel.focus();
        press("KeyX", panel);
        release("KeyX", panel);
        press("KeyX", panel);
        press("ArrowUp", panel);
        await frame();

        expect(fake.device).toHaveBeenCalledTimes(1);
        expect(fake.device).toHaveBeenCalledWith("set 10 11");
        expect(fake.interrupt).toHaveBeenCalledTimes(1);
        expect(fake.interrupt).toHaveBeenCalledWith(0x10);

        press("KeyX", panel);  // a held key repeating
        fireEvent.keyDown(panel, { code: "KeyX", key: "x", repeat: true });
        await frame();
        expect(fake.device).toHaveBeenCalledTimes(1);
    });

    it("sends nothing for keys typed in the editor or the terminal", async () => {
        const user = await openPage();
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
        fake.device.mockClear();

        for (const label of ["editor stand-in", "terminal stand-in"]) {
            const field = screen.getByLabelText(label);
            field.focus();
            press("KeyX", field);
            release("KeyX", field);
        }
        await frame();
        expect(fake.device).not.toHaveBeenCalled();
        expect(fake.interrupt).not.toHaveBeenCalled();
    });

    it("also captures keys while the bottom panel is maximised on Screen, and releases them on key up", async () => {
        const user = await openPage();
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
        fake.device.mockClear();

        await user.dblClick(screen.getByRole("tab", { name: "Screen" }));
        const event = new KeyboardEvent("keydown", { code: "Enter", key: "Enter", bubbles: true, cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        await frame();
        expect(fake.device).toHaveBeenLastCalledWith("set 10 08");
        release("Enter");
        await frame();
        expect(fake.device).toHaveBeenLastCalledWith("set 10 00");
    });

    it("refuses a second controller on the same device number: nothing is attached twice", async () => {
        const user = await openPage();
        await addController(user);
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());

        expect(fake.device.mock.calls.filter(([args]) => args === "attach 10 latch")).toHaveLength(1);
        expect(within(screen.getAllByRole("tabpanel").find((p) => !p.hasAttribute("hidden") && p.textContent?.includes("already used"))!).getByRole("alert")).toBeTruthy();
    });

    it("warns once in the tool tab when the backend has no interrupt command", async () => {
        fake.interrupt.mockRejectedValue(new Error("Unknown simulator command: interrupt 10"));
        const user = await openPage();
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
        await user.click(screen.getByRole("tab", { name: "Screen" }));
        const panel = document.querySelector("[data-bottom-screen]") as HTMLElement;
        panel.focus();
        press("KeyX", panel);
        await frame();
        press("KeyZ", panel);
        await frame();
        expect(fake.interrupt.mock.calls.length).toBeGreaterThanOrEqual(1);
        await user.click(screen.getByRole("tab", { name: "Controller (10)" }));
        expect(screen.getAllByText("Interrupts are not available in this backend yet")).toHaveLength(1);
    });
    it("Ctrl+Shift+K captures every key from the editor for the controller, and lets Ctrl+Shift+P and K through", async () => {
        const user = await openPage();
        await addController(user);
        await user.click(screen.getByRole("button", { name: "Run" }));
        await waitFor(() => expect(fake.device).toHaveBeenCalled());
        fake.device.mockClear();

        const field = screen.getByLabelText("editor stand-in");
        field.focus();
        fireEvent.keyDown(field, { code: "KeyK", key: "K", ctrlKey: true, shiftKey: true });
        expect(screen.getByText("Controller capture · Ctrl+Shift+K")).toBeTruthy();

        // A button key typed in the editor reaches the controller, and the editor never sees it.
        const seen = vi.fn();
        field.addEventListener("keydown", seen);
        press("KeyX", field);
        await frame();
        expect(fake.device).toHaveBeenLastCalledWith("set 10 01");
        // So does a key no button uses: it is swallowed.
        fireEvent.keyDown(field, { code: "KeyQ", key: "q" });
        expect(seen).not.toHaveBeenCalled();
        release("KeyX", field);
        await frame();

        // Ctrl+Shift+P still opens the palette, and Ctrl+Shift+K releases the keyboard.
        fireEvent.keyDown(field, { code: "KeyP", key: "P", ctrlKey: true, shiftKey: true });
        expect(seen).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(field, { code: "KeyK", key: "K", ctrlKey: true, shiftKey: true });
        expect(screen.queryByText("Controller capture · Ctrl+Shift+K")).toBeNull();
        fake.device.mockClear();
        press("KeyX", field);
        await frame();
        expect(seen).toHaveBeenCalledTimes(2);
        expect(fake.device).not.toHaveBeenCalled();
    });
});
