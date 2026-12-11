"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { useT } from "@/lib/i18n";
import type { PpuHardware } from "@/lib/ppu/hardware";
import { renderFrame } from "@/lib/ppu/render";

export type ScreenViewProps = {
    memory: ReadonlyMap<number, number>;
    hardware: PpuHardware;
    /** Counts the memory changes that touched a PPU region; a redraw follows each change. */
    revision: number;
    /** During a fast run: the newest memory, ahead of `memory`, and a redraw signal for each PPU change. */
    live?: { memory: RefObject<ReadonlyMap<number, number>>; subscribe: (listener: () => void) => () => void };
};

// The picture of the PPU: a canvas scaled by whole numbers, painted at most once per animation
// frame, and only when a PPU region (or the hardware) changed.
export function ScreenView({ memory, hardware, revision, live }: ScreenViewProps) {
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

    // The live map is the newest memory: it equals `memory` once a fast run's events are all applied.
    const draw = () => {
        const context = canvasRef.current?.getContext("2d");
        if (!context) return;
        const image = context.createImageData(hardware.width, hardware.height);
        renderFrame(live?.memory.current ?? memoryRef.current, hardware, image.data);
        context.putImageData(image, 0, 0);
    };
    const drawRef = useRef(draw);
    useEffect(() => { drawRef.current = draw; });

    useEffect(() => {
        const frame = requestAnimationFrame(() => drawRef.current());
        return () => cancelAnimationFrame(frame);
    }, [revision, hardware]);

    // At most one redraw per animation frame, however many changes a fast run sends.
    useEffect(() => {
        if (!live) return;
        let frame: number | null = null;
        const unsubscribe = live.subscribe(() => {
            if (frame === null) frame = requestAnimationFrame(() => { frame = null; drawRef.current(); });
        });
        return () => {
            unsubscribe();
            if (frame !== null) cancelAnimationFrame(frame);
        };
    }, [live]);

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
