"use client";

// Keeps the backend's attached devices in step with the project's tools, and turns the
// Controller's keys into `device set` and `interrupt` (at most once per animation frame).

import { useCallback, useEffect, useRef, useState } from "react";

import type { Simulator } from "@/lib/simulator/Simulator";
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
};

export function useToolDevices(options: {
    simulator: Pick<Simulator, "device" | "interrupt">;
    tools: ToolInstance[];
    /** The bottom panel is maximised on its Screen tab: keys go to the controllers. */
    maximizedOnScreen: boolean;
}): ToolDevices {
    const { simulator, tools, maximizedOnScreen } = options;
    const [controllerBytes, setControllerBytes] = useState<Record<string, number>>({});
    const [interruptsUnavailable, setInterruptsUnavailable] = useState(false);

    const attached = useRef(new Map<number, "latch" | "clock">());
    const loaded = useRef(false);
    const queue = useRef<Promise<void>>(Promise.resolve());
    const latest = useRef({ tools, maximizedOnScreen });
    const unavailable = useRef(false);
    const pads = useRef(new Map<string, Pad>());
    const frameId = useRef<number | null>(null);

    useEffect(() => { latest.current = { tools, maximizedOnScreen }; });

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
                    if (signal && !unavailable.current) await simulator.interrupt(tool.config.device as number);
                } catch (error) {
                    if (signal) {
                        unavailable.current = true;
                        setInterruptsUnavailable(true);
                    }
                    void error;  // the only request that can fail without meaning is the interrupt
                }
            });
        }
    }, [simulator]);

    const scheduleFlush = useCallback(() => {
        if (frameId.current === null) frameId.current = requestAnimationFrame(flush);
    }, [flush]);

    useEffect(() => {
        const screenActive = () =>
            latest.current.maximizedOnScreen || (document.activeElement?.closest("[data-bottom-screen]") ?? null) !== null;

        const update = (event: KeyboardEvent, down: boolean) => {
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

    return { programLoaded, controllerBytes, interruptsUnavailable };
}
