"use client";

import { useEffect, useRef, useState } from "react";

import { useT } from "@/lib/i18n";
import type { PpuHardware } from "@/lib/ppu/hardware";
import { renderFrame } from "@/lib/ppu/render";

export type ScreenViewProps = {
    memory: ReadonlyMap<number, number>;
    hardware: PpuHardware;
    /** Counts the memory changes that touched a PPU region; a redraw follows each change. */
    revision: number;
};

// The picture of the PPU: a canvas scaled by whole numbers, painted at most once per animation
// frame, and only when a PPU region (or the hardware) changed.
export function ScreenView({ memory, hardware, revision }: ScreenViewProps) {
    const t = useT();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const boxRef = useRef<HTMLDivElement>(null);
    const memoryRef = useRef(memory);
    const [scale, setScale] = useState(1);

    useEffect(() => { memoryRef.current = memory; });

    useEffect(() => {
        const box = boxRef.current;
        if (!box || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver((entries) => {
            const { width, height } = entries[0].contentRect;
            setScale(Math.max(1, Math.floor(Math.min(width / hardware.width, height / hardware.height))));
        });
        observer.observe(box);
        return () => observer.disconnect();
    }, [hardware.width, hardware.height]);

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            const context = canvasRef.current?.getContext("2d");
            if (!context) return;
            const image = context.createImageData(hardware.width, hardware.height);
            renderFrame(memoryRef.current, hardware, image.data);
            context.putImageData(image, 0, 0);
        });
        return () => cancelAnimationFrame(frame);
    }, [revision, hardware]);

    return (
        <div ref={boxRef} className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-black">
            <canvas
                ref={canvasRef}
                tabIndex={0}
                aria-label={t("screen.label")}
                width={hardware.width}
                height={hardware.height}
                style={{ width: hardware.width * scale, height: hardware.height * scale, imageRendering: "pixelated" }}
                className="shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            />
        </div>
    );
}

export default ScreenView;
