import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Gamepad2 } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EditorPage from "@/components/EditorPage";
import type { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import { __resetToolsForTests, registerTool } from "@/lib/tools/registry";
import { readTools } from "@/lib/tools/storage";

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

vi.mock("@/lib/simulator/Simulator", () => ({ Simulator: { get: () => fake } }));
vi.mock("@/lib/simulator/ProjectSessionSync", () => ({
    getStoredProject: (id: string) => ({ id, name: "Tools", architecture: "SIC/XE", files: { ...FILES } }),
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
vi.mock("@/components/Console", () => ({ Console: () => null }));

const ARCH: ArchitectureInfo = {
    name: "SIC/XE",
    description: "SIC/XE architecture",
    memory: { address_space_size: 1 << 20, address_width: 4, word_size: 3, alignment: 1, endianness: "big" },
    registers: [{ id: 0, name: "A", description: "Accumulator", width: 3, type: "special_purpose" }],
    instructions: [],
};

// The right panel's tab list; the bottom panel has its own tabs (Terminal, Screen).
const rightTabs = () => within(screen.getByRole("tablist", { name: "Execution view" })).getAllByRole("tab");
const selected = () => rightTabs().find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
const finderItem = (name: string) => screen.getAllByText(name).find((element) => element.closest("[cmdk-item]"))!;

async function openPage() {
    const user = userEvent.setup();
    render(<EditorPage projectId="demo" />);
    await screen.findByRole("button", { name: "Run" });
    return user;
}

async function addDemo(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByText("Demo"));
}

describe("EditorPage tools", () => {
    beforeEach(() => {
        localStorage.clear();
        Element.prototype.scrollIntoView = vi.fn();
        registerTool({
            kind: "demo",
            label: () => "Demo",
            icon: Gamepad2,
            defaultConfig: () => ({ device: "10", clicks: 0 }),
            Tab: ({ tool, onChange }) => (
                <button type="button" onClick={() => onChange({ ...tool.config, clicks: Number(tool.config.clicks) + 1 })}>
                    clicks {String(tool.config.clicks)}
                </button>
            ),
        });
        registerTool({ kind: "solo", label: () => "Solo", icon: Gamepad2, single: true, defaultConfig: () => ({}), Tab: () => <p>solo</p> });
        fake.loadProject.mockResolvedValue({
            project: { id: "demo", name: "Tools", architecture: "SIC/XE", files: { ...FILES } },
            arch: ARCH,
        });
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        __resetToolsForTests();
        vi.restoreAllMocks();
        for (const fn of Object.values(fake)) fn.mockReset();
    });

    it("has the four essentials without close buttons, and a + button", async () => {
        await openPage();
        expect(rightTabs().map((tab) => tab.textContent)).toEqual(["CPU", "Assembler", "Macros", "Linker"]);
        expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
        expect(screen.getByRole("button", { name: "Add tool" })).toBeTruthy();
    });

    it("adds a tool from the + finder: its tab is selected, labelled with the device, and it is stored", async () => {
        const user = await openPage();
        await addDemo(user);

        expect(selected()).toBe("Demo (10)");
        expect(screen.getByRole("button", { name: "clicks 0" })).toBeTruthy();
        expect(readTools("demo")).toEqual([{ id: "tool-demo-1", kind: "demo", config: { device: "10", clicks: 0 } }]);
    });

    it("keeps a tool's config edits, and gives a second instance its own id", async () => {
        const user = await openPage();
        await addDemo(user);
        await user.click(screen.getByRole("button", { name: "clicks 0" }));
        expect(screen.getByRole("button", { name: "clicks 1" })).toBeTruthy();
        expect(readTools("demo")[0].config.clicks).toBe(1);

        await addDemo(user);
        expect(readTools("demo").map((tool) => tool.id)).toEqual(["tool-demo-1", "tool-demo-2"]);
    });

    it("refuses a second instance of a single-instance kind", async () => {
        const user = await openPage();
        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await user.click(await screen.findByText("Solo"));
        await user.click(screen.getByRole("button", { name: "Add tool" }));
        await screen.findByPlaceholderText("Add a tool…");
        const item = finderItem("Solo");
        expect(item.closest("[aria-disabled=true]")).toBeTruthy();
        await user.click(item);
        expect(readTools("demo")).toHaveLength(1);
    });

    it("removes a tool with its close button and selects its left neighbour", async () => {
        const user = await openPage();
        await addDemo(user);
        await addDemo(user);
        expect(selected()).toBe("Demo (10)");

        await user.click(screen.getAllByRole("button", { name: "Remove Demo (10)" })[1]);
        expect(readTools("demo").map((tool) => tool.id)).toEqual(["tool-demo-1"]);
        expect(selected()).toBe("Demo (10)");
        await user.click(screen.getByRole("button", { name: "Remove Demo (10)" }));
        expect(selected()).toBe("Linker");
        expect(readTools("demo")).toEqual([]);
    });

    it("restores the tools and their configs when the project opens again", async () => {
        localStorage.setItem("sicxe.tools.demo", JSON.stringify([{ id: "tool-demo-1", kind: "demo", config: { device: "2A", clicks: 7 } }]));
        await openPage();
        expect(screen.getByRole("tab", { name: "Demo (2A)" })).toBeTruthy();
        await userEvent.click(screen.getByRole("tab", { name: "Demo (2A)" }));
        expect(screen.getByRole("button", { name: "clicks 7" })).toBeTruthy();
    });

    it("opens without tools, and without a crash, when the stored data is corrupt; unknown kinds stay stored", async () => {
        localStorage.setItem("sicxe.tools.demo", "{broken");
        await openPage();
        expect(rightTabs()).toHaveLength(4);

        localStorage.setItem("sicxe.tools.demo", JSON.stringify([{ id: "tool-future-1", kind: "future", config: {} }]));
        render(<EditorPage projectId="demo" />);
        await waitFor(() => expect(screen.getAllByRole("button", { name: "Run" }).length).toBeGreaterThan(0));
        expect(screen.queryByRole("tab", { name: /Future/i })).toBeNull();
        expect(readTools("demo")).toEqual([{ id: "tool-future-1", kind: "future", config: {} }]);
    });

    it("opens the tab finder with Ctrl+O from inside a text field, and selects the chosen tab", async () => {
        const user = await openPage();
        await addDemo(user);

        const editor = screen.getByLabelText("editor stand-in");
        editor.focus();
        const event = new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true, cancelable: true });
        editor.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        await user.click(await screen.findByText("Linker", { selector: "span" }));
        expect(selected()).toBe("Linker");
        expect((editor as HTMLTextAreaElement).value).toBe("");
    });

    it("has Add Tool and Go to tab in the command palette", async () => {
        const user = await openPage();
        fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
        await user.click(await screen.findByText("Add Tool"));
        expect(await screen.findByText("Demo")).toBeTruthy();
        fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(screen.queryByPlaceholderText("Add a tool…")).toBeNull());

        fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
        await user.click(await screen.findByText("Go to tab"));
        expect(await screen.findByText("Macros", { selector: "span" })).toBeTruthy();
    });
});
