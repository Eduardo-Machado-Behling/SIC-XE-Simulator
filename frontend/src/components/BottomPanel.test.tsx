import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BottomPanel } from "@/components/BottomPanel";

const selected = () =>
    screen.getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;

describe("BottomPanel", () => {
    it("has Terminal and Screen tabs, Terminal selected first", () => {
        render(<BottomPanel terminal={<p>terminal here</p>} maximized={false} onToggleMaximized={() => {}} />);

        expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Terminal", "Screen"]);
        expect(selected()).toBe("Terminal");
        expect(screen.getByText("terminal here").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(false);
    });

    it("shows the placeholder in the Screen tab until there is a video device", async () => {
        const user = userEvent.setup();
        render(<BottomPanel terminal={<p>terminal here</p>} maximized={false} onToggleMaximized={() => {}} />);

        await user.click(screen.getByRole("tab", { name: "Screen" }));
        expect(screen.getByText("No video device. Add a PPU tool.").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(false);
    });

    it("shows the given screen node instead of the placeholder", async () => {
        const user = userEvent.setup();
        render(<BottomPanel terminal={<p>t</p>} screen={<canvas aria-label="video" />} maximized={false} onToggleMaximized={() => {}} />);

        await user.click(screen.getByRole("tab", { name: "Screen" }));
        expect(screen.getByLabelText("video")).toBeTruthy();
        expect(screen.queryByText("No video device. Add a PPU tool.")).toBeNull();
    });

    it("selects the tab and toggles maximised on a double-click, also on the selected tab", async () => {
        const user = userEvent.setup();
        const toggle = vi.fn();
        render(<BottomPanel terminal={<p>t</p>} maximized={false} onToggleMaximized={toggle} />);

        await user.dblClick(screen.getByRole("tab", { name: "Screen" }));
        expect(selected()).toBe("Screen");
        expect(toggle).toHaveBeenCalledTimes(1);

        await user.dblClick(screen.getByRole("tab", { name: "Screen" }));
        expect(toggle).toHaveBeenCalledTimes(2);
    });

    it("exposes whether it is maximised", () => {
        const { container } = render(<BottomPanel terminal={<p>t</p>} maximized onToggleMaximized={() => {}} />);
        expect(container.firstElementChild?.getAttribute("data-maximized")).toBe("true");
    });
});
