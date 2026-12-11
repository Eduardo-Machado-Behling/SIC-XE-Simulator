import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TileEditor } from "@/components/tools/TileEditor";
import { emptyData, setPixel } from "@/lib/ppu/data";

const COLOURS = ["#000000", "#ff0000", "#00ff00", "#0000ff"];

function setup(patterns = emptyData().patterns) {
    const onChange = vi.fn();
    render(<TileEditor patterns={patterns} colours={COLOURS} onChange={onChange} />);
    return { onChange, user: userEvent.setup() };
}

describe("TileEditor", () => {
    it("shows an 8 x 8 grid for the chosen tile, with the colours of its pixels", () => {
        const patterns = setPixel(emptyData().patterns, 0, 2, 1, 2);
        setup(patterns);
        expect(screen.getAllByRole("button", { name: /^Pixel / })).toHaveLength(64);
        expect(screen.getByRole("button", { name: "Pixel 2,1" }).style.backgroundColor).toBe("rgb(0, 255, 0)");
        expect(screen.getByRole("button", { name: "Pixel 0,0" }).style.backgroundColor).toBe("rgb(0, 0, 0)");
    });

    it("sets a pixel to the selected colour, as new pattern bytes", async () => {
        const { onChange, user } = setup();
        await user.click(screen.getByRole("radio", { name: "Colour 3" }));
        await user.click(screen.getByRole("button", { name: "Pixel 3,4" }));
        const next: number[] = onChange.mock.calls.at(-1)?.[0];
        expect(next).toHaveLength(4096);
        expect(next[4]).toBe(0b00010000);
        expect(next[8 + 4]).toBe(0b00010000);
    });

    it("edits the tile that is chosen", async () => {
        const { onChange, user } = setup();
        const field = screen.getByRole("spinbutton", { name: "Tile" });
        await user.clear(field);
        await user.type(field, "17");
        await user.click(screen.getByRole("radio", { name: "Colour 1" }));
        await user.click(screen.getByRole("button", { name: "Pixel 0,0" }));
        const next: number[] = onChange.mock.calls.at(-1)?.[0];
        expect(next[16 * 17]).toBe(0b10000000);
        expect(next[16 * 17 + 8]).toBe(0);
    });
});
