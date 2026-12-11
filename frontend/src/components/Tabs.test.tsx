import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Tabs, type TabDefinition } from "@/components/Tabs";

function Counter() {
    const [count, setCount] = useState(0);
    return (
        <button type="button" onClick={() => setCount(count + 1)}>
            clicked {count}
        </button>
    );
}

const TABS: TabDefinition[] = [
    { id: "cpu", label: "CPU", content: <Counter /> },
    { id: "assembler", label: "Assembler", content: <p>symbols here</p> },
    { id: "listing", label: "Listing", content: <p>listing here</p> },
];

function selectedTab(): string | null {
    return screen.getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent ?? null;
}

describe("Tabs", () => {
    it("selects the first tab by default and shows only its panel", () => {
        render(<Tabs label="Execution view" tabs={TABS} />);

        expect(selectedTab()).toBe("CPU");
        expect(screen.getByRole("tabpanel", { name: "CPU" })).toBeTruthy();
        expect(screen.queryByRole("tabpanel", { name: "Assembler" })).toBeNull();
        expect(screen.queryByRole("tabpanel", { name: "Listing" })).toBeNull();
    });

    it("can start on another tab", () => {
        render(<Tabs label="Execution view" tabs={TABS} defaultTabId="assembler" />);

        expect(selectedTab()).toBe("Assembler");
        expect(screen.getByRole("tabpanel", { name: "Assembler" })).toBeTruthy();
    });

    it("shows a tab's panel when the tab is clicked", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} />);

        await user.click(screen.getByRole("tab", { name: "Assembler" }));

        expect(selectedTab()).toBe("Assembler");
        expect(screen.getByRole("tabpanel", { name: "Assembler" }).textContent).toBe("symbols here");
        expect(screen.queryByRole("tabpanel", { name: "CPU" })).toBeNull();
    });

    it("moves selection and focus with the arrow keys, Home and End, wrapping around", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} />);
        screen.getByRole("tab", { name: "CPU" }).focus();

        await user.keyboard("{ArrowRight}");
        expect(selectedTab()).toBe("Assembler");
        expect(document.activeElement?.textContent).toBe("Assembler");

        await user.keyboard("{End}");
        expect(selectedTab()).toBe("Listing");

        await user.keyboard("{ArrowRight}");
        expect(selectedTab()).toBe("CPU");

        await user.keyboard("{ArrowLeft}");
        expect(selectedTab()).toBe("Listing");

        await user.keyboard("{Home}");
        expect(selectedTab()).toBe("CPU");
        expect(document.activeElement?.textContent).toBe("CPU");
    });

    it("keeps a panel's state while another tab is shown", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} />);

        await user.click(screen.getByRole("button", { name: "clicked 0" }));
        await user.click(screen.getByRole("button", { name: "clicked 1" }));
        await user.click(screen.getByRole("tab", { name: "Assembler" }));
        await user.click(screen.getByRole("tab", { name: "CPU" }));

        expect(screen.getByRole("button", { name: "clicked 2" })).toBeTruthy();
    });

    it("puts only the selected tab in the tab order", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} />);

        await user.click(screen.getByRole("tab", { name: "Listing" }));

        const tabIndexes = screen.getAllByRole("tab").map((tab) => [tab.textContent, tab.tabIndex]);
        expect(tabIndexes).toEqual([["CPU", -1], ["Assembler", -1], ["Listing", 0]]);
    });

    it("leaves arrow keys pressed with Alt, Ctrl or Meta to the browser", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} />);
        screen.getByRole("tab", { name: "CPU" }).focus();

        for (const chord of ["{Alt>}{ArrowLeft}{/Alt}", "{Control>}{ArrowRight}{/Control}", "{Meta>}{End}{/Meta}"]) {
            await user.keyboard(chord);
            expect(selectedTab()).toBe("CPU");
        }
    });

    it("does not cancel the browser's default action for a chord", () => {
        render(<Tabs label="Execution view" tabs={TABS} />);
        const cpu = screen.getByRole("tab", { name: "CPU" });

        const back = new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true });
        cpu.dispatchEvent(back);

        expect(back.defaultPrevented).toBe(false);
    });

    it("falls back to the first tab when the default id is unknown", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} defaultTabId="missing" />);

        expect(selectedTab()).toBe("CPU");
        expect(screen.getByRole("tabpanel", { name: "CPU" })).toBeTruthy();
        expect(screen.getByRole("tab", { name: "CPU" }).tabIndex).toBe(0);

        screen.getByRole("tab", { name: "CPU" }).focus();
        await user.keyboard("{ArrowLeft}");
        expect(selectedTab()).toBe("Listing");
    });

    it("lets keyboard users reach the shown panel even when it has nothing focusable", async () => {
        const user = userEvent.setup();
        render(<Tabs label="Execution view" tabs={TABS} defaultTabId="assembler" />);
        screen.getByRole("tab", { name: "Assembler" }).focus();

        await user.tab();

        expect(document.activeElement).toBe(screen.getByRole("tabpanel", { name: "Assembler" }));
    });

    it("can be controlled by its parent, which is told about every selection", async () => {
        const user = userEvent.setup();
        const selections: string[] = [];

        function Controlled() {
            const [selected, setSelected] = useState("listing");
            return (
                <Tabs
                    label="Execution view"
                    tabs={TABS}
                    selectedId={selected}
                    onSelect={(id) => {
                        selections.push(id);
                        setSelected(id);
                    }}
                />
            );
        }

        render(<Controlled />);
        expect(selectedTab()).toBe("Listing");

        await user.click(screen.getByRole("tab", { name: "CPU" }));
        screen.getByRole("tab", { name: "CPU" }).focus();
        await user.keyboard("{ArrowRight}");

        expect(selections).toEqual(["cpu", "assembler"]);
        expect(selectedTab()).toBe("Assembler");
    });

    it("ties each tab to its panel for assistive technology", () => {
        render(<Tabs label="Execution view" tabs={TABS} />);

        const tablist = screen.getByRole("tablist", { name: "Execution view" });
        expect(tablist).toBeTruthy();

        for (const tab of screen.getAllByRole("tab")) {
            const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
            expect(panel?.getAttribute("role")).toBe("tabpanel");
            expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
        }
    });

    it("shows a close button on a closable tab, which closes without selecting", async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        const tabs: TabDefinition[] = [
            { id: "cpu", label: "CPU", content: <p>cpu</p> },
            { id: "tool", label: "Clock (20)", content: <p>clock</p>, onClose },
        ];
        render(<Tabs label="Execution view" tabs={tabs} />);

        expect(screen.queryByRole("button", { name: "Remove CPU" })).toBeNull();
        await user.click(screen.getByRole("button", { name: "Remove Clock (20)" }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(selectedTab()).toBe("CPU");
    });

    it("closes a focused closable tab with Delete, and ignores Delete on the others", async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        const tabs: TabDefinition[] = [
            { id: "cpu", label: "CPU", content: <p>cpu</p> },
            { id: "tool", label: "Clock", content: <p>clock</p>, onClose },
        ];
        render(<Tabs label="Execution view" tabs={tabs} selectedId="tool" />);

        screen.getByRole("tab", { name: "CPU" }).focus();
        await user.keyboard("{Delete}");
        expect(onClose).not.toHaveBeenCalled();
        screen.getByRole("tab", { name: "Clock" }).focus();
        await user.keyboard("{Delete}");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("renders the trailing slot outside the tab list", () => {
        render(<Tabs label="Execution view" tabs={TABS} trailing={<button type="button">Add</button>} />);

        const add = screen.getByRole("button", { name: "Add" });
        expect(screen.getByRole("tablist").contains(add)).toBe(false);
    });

    it("scrolls the selected tab into view", async () => {
        const user = userEvent.setup();
        const scrollIntoView = vi.fn();
        Element.prototype.scrollIntoView = scrollIntoView;
        render(<Tabs label="Execution view" tabs={TABS} />);

        await user.click(screen.getByRole("tab", { name: "Listing" }));
        const last = scrollIntoView.mock.contexts.at(-1) as HTMLElement;
        expect(last.textContent).toBe("Listing");
        expect(scrollIntoView).toHaveBeenLastCalledWith({ inline: "nearest", block: "nearest" });
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
});
