"use client";

// Keeps the backend's attached devices in step with the project's tools, and turns the
// Controller's keys into `device set` and `interrupt` (at most once per animation frame).

import { useCallback, useEffect, useRef, useState } from "react";

import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import type { Simulator } from "@/lib/simulator/Simulator";
import { createTicker, readClockConfig } from "@/lib/tools/clock";
import {
    buttonForCode, byteOf, deviceError, readControllerConfig, triggers, type Button,
} from "@/lib/tools/controller";
import type { ToolInstance } from "@/lib/tools/registry";

const hex2 = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");

type Pad = { pressed: Set<Button>; byte: number; sent: number; signal: boolean };

export type ToolDevices = {
    /** A Run loaded a program: every device is gone from the backend, attach the tools again. */
    programLoaded: () => void;
    /** Live button byte of each Controller tool, by tool id. */
    controllerBytes: Record<string, number>;
    /** The backend answered an `interrupt` with an error: it has no such command yet. */
    interruptsUnavailable: boolean;
    /** Called by the run loop on every frame of a run: sends the Clock tools' ticks that are due. */
    clockTick: (now: number) => void;
    /** Ticks sent and measured rate (over the last second) of each Clock tool, by tool id. */
    clockStats: Record<string, { ticks: number; hz: number }>;
};

export function useToolDevices(options: {
    simulator: Pick<Simulator, "device" | "interrupt">;
    tools: ToolInstance[];
    /** The bottom panel is maximised on its Screen tab: keys go to the controllers. */
    maximizedOnScreen: boolean;
    /** Controller capture (Ctrl+Shift+K): every key goes to the controllers, wherever the focus is. */
    captured?: boolean;
    /** The events an `interrupt` answered with (PEND changed, an interrupt was taken): show them. */
    onEvents?: (events: ExecutionEvent[]) => void;
}): ToolDevices {
    const { simulator, tools, maximizedOnScreen, captured = false, onEvents } = options;
    const [controllerBytes, setControllerBytes] = useState<Record<string, number>>({});
    const [interruptsUnavailable, setInterruptsUnavailable] = useState(false);

    const attached = useRef(new Map<number, "latch" | "clock">());
    const loaded = useRef(false);
    const queue = useRef<Promise<void>>(Promise.resolve());
    const latest = useRef({ tools, maximizedOnScreen, captured });
    const unavailable = useRef(false);
    const pads = useRef(new Map<string, Pad>());
    const frameId = useRef<number | null>(null);
    const tickers = useRef(new Map<string, ReturnType<typeof createTicker>>());
    const clockCounts = useRef(new Map<string, { ticks: number; recent: number }>());
    const clockQueued = useRef(new Set<string>());
    const owedTicks = useRef(new Map<string, number>());
    const [clockStats, setClockStats] = useState<Record<string, { ticks: number; hz: number }>>({});
    const hasClock = tools.some((tool) => tool.kind === "clock");

    const eventsRef = useRef(onEvents);
    useEffect(() => { latest.current = { tools, maximizedOnScreen, captured }; eventsRef.current = onEvents; });
    const interrupt = useCallback(async (device: number, count = 1) => {
        const answer = await (count > 1 ? simulator.interrupt(device, count) : simulator.interrupt(device));
        if (answer?.events?.length) eventsRef.current?.(answer.events);
    }, [simulator]);

    const wanted = useCallback(() => {
        const result = new Map<number, "latch" | "clock">();
        for (const tool of latest.current.tools) {
            if ((tool.kind !== "controller" && tool.kind !== "clock") || deviceError(tool, latest.current.tools) !== null) continue;
            result.set(tool.config.device as number, tool.kind === "controller" ? "latch" : "clock");
        }
        return result;
    }, []);

    // One sync at a time, in order: attach and detach are not safe to interleave.
    const sync = useCallback(() => {
        queue.current = queue.current.then(async () => {
            if (!loaded.current) return;
            const want = wanted();
            for (const [device, kind] of [...attached.current]) {
                if (want.get(device) === kind) continue;
                attached.current.delete(device);
                await simulator.device(`detach ${hex2(device)}`).catch(() => {});
            }
            for (const [device, kind] of want) {
                if (attached.current.has(device)) continue;
                try {
                    await simulator.device(`attach ${hex2(device)} ${kind}`);
                    attached.current.set(device, kind);
                } catch {
                    // The backend refused it (for example a number it reserves): the tool shows no live signal.
                }
            }
        });
    }, [simulator, wanted]);

    const programLoaded = useCallback(() => {
        loaded.current = true;
        attached.current.clear();  // a load detaches every device in the backend
        sync();
    }, [sync]);

    useEffect(() => { sync(); }, [tools, sync]);

    // Several ticks that fell due together are one (the ticker coalesces them); a paused run sends none.
    const clockTick = useCallback((now: number) => {
        for (const tool of latest.current.tools) {
            if (tool.kind !== "clock" || deviceError(tool, latest.current.tools) !== null) continue;
            const config = readClockConfig(tool.config);
            if (!config.enabled || !attached.current.has(config.device)) continue;
            const ticker = tickers.current.get(tool.id) ?? createTicker();
            tickers.current.set(tool.id, ticker);
            const ticks = unavailable.current ? 0 : ticker.due(now, config.hz);
            if (ticks === 0) continue;
            const count = clockCounts.current.get(tool.id) ?? { ticks: 0, recent: 0 };
            clockCounts.current.set(tool.id, { ticks: count.ticks + ticks, recent: count.recent + ticks });
            // While one request is still queued, the new ticks wait and go with the next one: queueing
            // every frame would grow the queue without bound and delay the Controller behind it. The
            // backend's clock counts them all, and the program reads the count with RD.
            owedTicks.current.set(tool.id, Math.min((owedTicks.current.get(tool.id) ?? 0) + ticks, 255));
            if (clockQueued.current.has(tool.id)) continue;
            clockQueued.current.add(tool.id);
            queue.current = queue.current.then(() => {
                const owed = owedTicks.current.get(tool.id) ?? 0;
                owedTicks.current.delete(tool.id);
                clockQueued.current.delete(tool.id);
                return owed > 0 ? interrupt(config.device, owed) : undefined;
            }).catch(() => {
                unavailable.current = true;
                setInterruptsUnavailable(true);
            });
        }
    }, [interrupt]);

    // The tab's counters refresh once a second: a re-render per tick would cost the run its speed.
    useEffect(() => {
        if (!hasClock) return;
        const timer = setInterval(() => {
            const next: Record<string, { ticks: number; hz: number }> = {};
            for (const [id, count] of clockCounts.current) {
                next[id] = { ticks: count.ticks, hz: count.recent };
                count.recent = 0;
            }
            setClockStats(next);
        }, 1000);
        return () => clearInterval(timer);
    }, [hasClock]);

    const flush = useCallback(() => {
        frameId.current = null;
        for (const tool of latest.current.tools) {
            const pad = pads.current.get(tool.id);
            if (!pad || tool.kind !== "controller" || !attached.current.has(tool.config.device as number)) {
                if (pad) { pad.signal = false; pad.sent = pad.byte; }
                continue;
            }
            const device = hex2(tool.config.device as number);
            const { byte, signal } = pad;
            const changed = byte !== pad.sent;
            pad.sent = byte;
            pad.signal = false;
            if (!changed && !signal) continue;
            queue.current = queue.current.then(async () => {
                try {
                    if (changed) await simulator.device(`set ${device} ${hex2(byte)}`);
                    if (signal && !unavailable.current) await interrupt(tool.config.device as number);
                } catch (error) {
                    if (signal) {
                        unavailable.current = true;
                        setInterruptsUnavailable(true);
                    }
                    void error;  // the only request that can fail without meaning is the interrupt
                }
            });
        }
    }, [interrupt, simulator]);

    const scheduleFlush = useCallback(() => {
        if (frameId.current === null) frameId.current = requestAnimationFrame(flush);
    }, [flush]);

    useEffect(() => {
        // Capture pauses while a dialog (the command palette) has the focus, so it can still be typed in.
        const capturing = () => latest.current.captured && !document.activeElement?.closest("[role=dialog]");
        const screenActive = () =>
            capturing() || latest.current.maximizedOnScreen || (document.activeElement?.closest("[data-bottom-screen]") ?? null) !== null;
        // The way out of capture: Ctrl+Shift+K toggles it, Ctrl+Shift+P opens the palette.
        const exempt = (event: KeyboardEvent) =>
            (event.ctrlKey || event.metaKey) && event.shiftKey && (event.code === "KeyK" || event.code === "KeyP");

        const update = (event: KeyboardEvent, down: boolean) => {
            if (capturing() && !exempt(event)) {
                // Every other key belongs to the controllers: nothing else on the page sees it.
                event.preventDefault();
                event.stopImmediatePropagation();
            }
            const active = screenActive();
            for (const tool of latest.current.tools) {
                if (tool.kind !== "controller") continue;
                const config = readControllerConfig(tool.config);
                const button = buttonForCode(config.keys, event.code);
                if (!button) continue;
                const pad = pads.current.get(tool.id) ?? { pressed: new Set<Button>(), byte: 0, sent: 0, signal: false };
                pads.current.set(tool.id, pad);
                // A key still held when the Screen lost focus must be able to let go.
                if (!down && !pad.pressed.has(button)) continue;
                if (down && !active) continue;
                if (active) event.preventDefault();
                if (event.repeat || (down && pad.pressed.has(button))) continue;
                const before = pad.byte;
                if (down) pad.pressed.add(button); else pad.pressed.delete(button);
                pad.byte = byteOf(pad.pressed);
                if (triggers[config.trigger](before, pad.byte)) pad.signal = true;
                setControllerBytes((current) => ({ ...current, [tool.id]: pad.byte }));
                scheduleFlush();
            }
        };
        const onDown = (event: KeyboardEvent) => update(event, true);
        const onUp = (event: KeyboardEvent) => update(event, false);
        // A key held when the window loses focus never sends its key up: let go of everything.
        const onBlur = () => {
            for (const tool of latest.current.tools) {
                const pad = pads.current.get(tool.id);
                if (tool.kind !== "controller" || !pad || pad.pressed.size === 0) continue;
                const before = pad.byte;
                pad.pressed.clear();
                pad.byte = 0;
                if (triggers[readControllerConfig(tool.config).trigger](before, 0)) pad.signal = true;
                setControllerBytes((current) => ({ ...current, [tool.id]: 0 }));
            }
            scheduleFlush();
        };
        window.addEventListener("keydown", onDown, { capture: true });
        window.addEventListener("keyup", onUp, { capture: true });
        window.addEventListener("blur", onBlur);
        return () => {
            window.removeEventListener("keydown", onDown, { capture: true });
            window.removeEventListener("keyup", onUp, { capture: true });
            window.removeEventListener("blur", onBlur);
            if (frameId.current !== null) cancelAnimationFrame(frameId.current);
            frameId.current = null;
        };
    }, [scheduleFlush]);

    return { programLoaded, controllerBytes, interruptsUnavailable, clockTick, clockStats };
}
