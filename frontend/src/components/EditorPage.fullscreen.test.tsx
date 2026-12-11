import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";

const fake = vi.hoisted(() => ({
    loadProject: vi.fn(),
    setFile: vi.fn(),
    loadFile: vi.fn(),
    loadFiles: vi.fn(),
    step: vi.fn(),
    reset: vi.fn(),
    resolve: vi.fn(),
}));

const FILES = vi.hoisted(() => ({ "main.asm": "PROG    START 0\n        RSUB\n        END\n" }));
const consoleMounts = vi.hoisted(() => ({ count: 0 }));

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));
vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: (id: string) => ({ id, name: "Full", architecture: "SIC/XE", files: { ...FILES } }),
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
// A stand-in for xterm: counts its mounts and holds a focusable element.
vi.mock("@/components/Console", async () => {
    const { useEffect } = await import("react");
    return {
        Console: () => {
            useEffect(() => { consoleMounts.count += 1; }, []);
            return <textarea data-testid="console" aria-label="console input" />;
        },
    };
});

const ARCH: ArchitectureInfo = {
    name: "SIC/XE",
    description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 20, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

const inertAncestor = (element: Element | null) => element?.closest("[inert]") !== null && element?.closest("[inert]") !== undefined;
const noInert = () => document.querySelectorAll("[inert]").length === 0;

async function openPage() {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    render(<EditorPage projectId="demo" />);
    await screen.findByRole("button", { name: "Run" });
    return user;
}

describe("EditorPage bottom panel full screen", () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        localStorage.clear();
        // jsdom has no scrollIntoView, which the command palette calls.
        Element.prototype.scrollIntoView = vi.fn();
        consoleMounts.count = 0;
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Full", architecture: "SIC/XE", files: { ...FILES } },
            arch: ARCH,
        });
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("maximises on a double-click of the tab, hides the other panels and shows the Esc hint for 3 s", async () => {
        const user = await openPage();
        expect(noInert()).toBe(true);

        await user.dblClick(screen.getByRole("tab", { name: "Terminal" }));

        expect(screen.getByRole("status").textContent).toBe("Press Esc to exit full screen");
        expect(inertAncestor(screen.getByRole("tab", { name: "CPU" }))).toBe(true);
        expect(inertAncestor(screen.getByRole("contentinfo"))).toBe(true);
        expect(inertAncestor(document.getElementById("active-editor"))).toBe(true);
        expect(inertAncestor(screen.getByTestId("console"))).toBe(false);

        act(() => { vi.advanceTimersByTime(3000); });
        expect(screen.queryByText("Press Esc to exit full screen")).toBeNull();
    });

    it("restores with Esc while the terminal has focus, without remounting it and without Esc reaching it", async () => {
        const user = await openPage();
        await user.dblClick(screen.getByRole("tab", { name: "Terminal" }));

        const input = screen.getByTestId("console");
        input.focus();
        const reached = vi.fn();
        input.addEventListener("keydown", reached);
        fireEvent.keyDown(input, { key: "Escape" });

        await waitFor(() => expect(noInert()).toBe(true));
        expect(reached).not.toHaveBeenCalled();
        expect(consoleMounts.count).toBe(1);
    });

    it("leaves Esc to the command palette when not maximised", async () => {
        const user = await openPage();
        fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
        expect(await screen.findByPlaceholderText("Type a command…")).toBeTruthy();

        fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(screen.queryByPlaceholderText("Type a command…")).toBeNull());
        expect(noInert()).toBe(true);
        expect(user).toBeTruthy();
    });

    it("restores on a second double-click and shows the hint again when re-entering", async () => {
        const user = await openPage();
        await user.dblClick(screen.getByRole("tab", { name: "Terminal" }));
        await user.dblClick(screen.getByRole("tab", { name: "Terminal" }));
        expect(noInert()).toBe(true);
        expect(screen.queryByText("Press Esc to exit full screen")).toBeNull();

        await user.dblClick(screen.getByRole("tab", { name: "Screen" }));
        expect(screen.getByText("Press Esc to exit full screen")).toBeTruthy();
        expect(consoleMounts.count).toBe(1);
    });
});
