import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Play } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "@/components/CommandPalette";

describe("CommandPalette groups", () => {
    beforeEach(() => {
        // jsdom has no scrollIntoView, which cmdk calls.
        Element.prototype.scrollIntoView = vi.fn();
    });

    const groups = (onSelect = vi.fn()) => [
        { heading: "Devices", actions: [{ id: "controller", label: "Controller", icon: Play, onSelect }] },
        { heading: "Other", actions: [{ id: "clock", label: "Clock", icon: Play, onSelect: vi.fn() }] },
    ];

    it("renders every group with its heading, instead of heading and actions", () => {
        render(<CommandPalette open onOpenChange={() => {}} heading="Ignored" actions={[]} groups={groups()} />);

        expect(screen.getByText("Devices")).toBeTruthy();
        expect(screen.getByText("Other")).toBeTruthy();
        expect(screen.queryByText("Ignored")).toBeNull();
        expect(screen.getByText("Controller")).toBeTruthy();
        expect(screen.getByText("Clock")).toBeTruthy();
    });

    it("filters across the groups and selects an item", async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        const onOpenChange = vi.fn();
        render(<CommandPalette open onOpenChange={onOpenChange} heading="" actions={[]} groups={groups(onSelect)} />);

        await user.type(screen.getByPlaceholderText("Type a command…"), "clock");
        expect(screen.queryByText("Controller")).toBeNull();
        expect(screen.getByText("Clock")).toBeTruthy();

        await user.clear(screen.getByPlaceholderText("Type a command…"));
        await user.type(screen.getByPlaceholderText("Type a command…"), "contr");
        await user.keyboard("{Enter}");
        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("still renders heading and actions when there are no groups", () => {
        render(<CommandPalette open onOpenChange={() => {}} heading="Simulator" actions={[{ id: "run", label: "Run", icon: Play, onSelect: () => {} }]} />);
        expect(screen.getByText("Simulator")).toBeTruthy();
    });
});
