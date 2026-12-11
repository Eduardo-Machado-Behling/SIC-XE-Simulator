import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SpeedPanel } from "@/components/SpeedPanel";
import type { Speed } from "@/lib/simulator/speed";

function setup(speed: Speed = 100) {
    const onChange = vi.fn();
    render(<SpeedPanel speed={speed} onChange={onChange} />);
    return { onChange };
}

const field = () => screen.getByRole("textbox", { name: "Instructions per second" });

describe("SpeedPanel", () => {
    it("has the title and shows the speed", () => {
        setup(100);
        expect(screen.getByRole("heading", { name: "Speed" })).toBeTruthy();
        expect(screen.getByText("100 instr/s")).toBeTruthy();
        expect((field() as HTMLInputElement).value).toBe("100");
    });

    it("offers the six presets", () => {
        setup();
        const group = screen.getByRole("group", { name: "Speed presets" });
        expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
            "1", "10", "100", "5000", "10000", "MAX",
        ]);
    });

    it("applies a preset when it is clicked", async () => {
        const { onChange } = setup(100);
        await userEvent.click(screen.getByRole("button", { name: "5000" }));
        expect(onChange).toHaveBeenCalledWith(5000);
    });

    it("lights only the preset that matches the speed", () => {
        setup(5000);
        for (const name of ["1", "10", "100", "10000", "MAX"]) {
            expect(screen.getByRole("button", { name }).getAttribute("aria-pressed")).toBe("false");
        }
        expect(screen.getByRole("button", { name: "5000" }).getAttribute("aria-pressed")).toBe("true");
    });

    it("commits a typed number on Enter", async () => {
        const { onChange } = setup(100);
        await userEvent.clear(field());
        await userEvent.type(field(), "250{Enter}");
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(250);
    });

    it("commits a typed number when the field loses focus", async () => {
        const { onChange } = setup(100);
        await userEvent.clear(field());
        await userEvent.type(field(), "7");
        await userEvent.tab();
        expect(onChange).toHaveBeenCalledWith(7);
    });

    it("clamps a number out of range and reads max in any case", async () => {
        const { onChange } = setup(100);
        await userEvent.clear(field());
        await userEvent.type(field(), "99999{Enter}");
        expect(onChange).toHaveBeenLastCalledWith(10000);
        await userEvent.clear(field());
        await userEvent.type(field(), "Max{Enter}");
        expect(onChange).toHaveBeenLastCalledWith("max");
    });

    it("ignores text that is not a number and shows the old value again", async () => {
        const { onChange } = setup(100);
        await userEvent.clear(field());
        await userEvent.type(field(), "abc{Enter}");
        expect(onChange).not.toHaveBeenCalled();
        expect((field() as HTMLInputElement).value).toBe("100");
    });

    it("restores the old value on Escape", async () => {
        const { onChange } = setup(100);
        await userEvent.clear(field());
        await userEvent.type(field(), "55{Escape}");
        expect(onChange).not.toHaveBeenCalled();
        expect((field() as HTMLInputElement).value).toBe("100");
    });

    it("moves the speed with the slider, MAX on the last notch", () => {
        const { onChange } = setup(100);
        const slider = screen.getByRole("slider", { name: "Speed (logarithmic scale)" });
        expect(slider.getAttribute("max")).toBe("101");
        expect((slider as HTMLInputElement).value).toBe("50");
        fireEvent.change(slider, { target: { value: "101" } });
        expect(onChange).toHaveBeenLastCalledWith("max");
        fireEvent.change(slider, { target: { value: "25" } });
        expect(onChange).toHaveBeenLastCalledWith(10);
    });

    it("shows MAX in the field and on the last notch", () => {
        setup("max");
        expect((field() as HTMLInputElement).value).toBe("MAX");
        expect((screen.getByRole("slider") as HTMLInputElement).value).toBe("101");
        expect(screen.getByRole("button", { name: "MAX" }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("MAX (no waiting)");
    });
});
