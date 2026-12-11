import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenView } from "@/components/ScreenView";
import { NES_HARDWARE } from "@/lib/ppu/hardware";

// jsdom has no canvas: a stand-in that counts the pictures put on it.
const puts: Uint8ClampedArray[] = [];
let frames: (() => void)[] = [];
let observed: ((rect: { width: number; height: number }) => void) | null = null;

beforeEach(() => {
    puts.length = 0;
    frames = [];
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: (image: { data: Uint8ClampedArray }) => { puts.push(image.data); },
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { frames.push(callback); return frames.length; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames[id - 1] = () => {}; });
    vi.stubGlobal("ResizeObserver", class {
        constructor(callback: (entries: { contentRect: { width: number; height: number } }[]) => void) {
            observed = (rect) => callback([{ contentRect: rect }]);
        }
        observe() {}
        disconnect() {}
    });
});

afterEach(() => vi.unstubAllGlobals());

const nextFrame = () => act(() => { const due = frames; frames = []; due.forEach((callback) => callback()); });

describe("ScreenView", () => {
    it("is a focusable 256 x 240 canvas, pixelated", () => {
        render(<ScreenView memory={new Map()} hardware={NES_HARDWARE} revision={0} />);
        const canvas = screen.getByLabelText("Screen display") as HTMLCanvasElement;
        expect([canvas.width, canvas.height]).toEqual([256, 240]);
        expect(canvas.tabIndex).toBe(0);
        expect(canvas.style.imageRendering).toBe("pixelated");
    });

    it("draws once per frame, and again only when the PPU revision changes", () => {
        const memory = new Map<number, number>([[NES_HARDWARE.palettes, 0x16]]);
        const { rerender } = render(<ScreenView memory={memory} hardware={NES_HARDWARE} revision={0} />);
        nextFrame();
        expect(puts).toHaveLength(1);
        expect(Array.from(puts[0].slice(0, 4))).toEqual([0xf8, 0x38, 0x00, 255]);   // the backdrop, master colour 0x16

        rerender(<ScreenView memory={new Map(memory)} hardware={NES_HARDWARE} revision={0} />);   // other memory changed
        nextFrame();
        expect(puts).toHaveLength(1);

        rerender(<ScreenView memory={memory} hardware={NES_HARDWARE} revision={1} />);
        rerender(<ScreenView memory={memory} hardware={NES_HARDWARE} revision={2} />);   // two changes before the frame
        nextFrame();
        expect(puts).toHaveLength(2);
    });

    it("scales by the largest whole number that fits, at least 1", () => {
        render(<ScreenView memory={new Map()} hardware={NES_HARDWARE} revision={0} />);
        const canvas = screen.getByLabelText("Screen display") as HTMLCanvasElement;
        act(() => observed?.({ width: 1000, height: 600 }));
        expect(canvas.style.width).toBe("512px");     // min(1000/256, 600/240) = 2.5 -> 2
        act(() => observed?.({ width: 100, height: 50 }));
        expect(canvas.style.width).toBe("256px");
        act(() => observed?.({ width: 2000, height: 2000 }));
        expect(canvas.style.width).toBe("1792px");    // 7 x 256
        expect(canvas.style.height).toBe("1680px");
    });
});
