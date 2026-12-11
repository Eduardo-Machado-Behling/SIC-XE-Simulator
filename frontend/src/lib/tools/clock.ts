// The Clock tool's logic, without React or real time: when a tick is due.

import type { ToolConfig } from "@/lib/tools/registry";

export type ClockConfig = { device: number; hz: number; enabled: boolean };

export const DEFAULT_CLOCK_DEVICE = 0x20;

export function defaultClockConfig(): ClockConfig {
    return { device: DEFAULT_CLOCK_DEVICE, hz: 60, enabled: true };
}

export const isHz = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000;

/** A stored config, with whatever is missing or malformed replaced by its default. */
export function readClockConfig(config: ToolConfig): ClockConfig {
    const defaults = defaultClockConfig();
    return {
        device: typeof config.device === "number" && Number.isInteger(config.device) ? config.device : defaults.device,
        hz: isHz(config.hz) ? config.hz : defaults.hz,
        enabled: typeof config.enabled === "boolean" ? config.enabled : defaults.enabled,
    };
}

/** A gap longer than this is a pause (the run stopped, the tab slept): it counts as one tick. */
const PAUSE_MS = 250;

/**
 * Counts the ticks due by wall-clock time. The part of a period left over stays for the next look,
 * so frames of 16.6 ms still make 60 ticks a second at 60 Hz. After a pause it starts again from now.
 */
export function createTicker() {
    let last: number | null = null;
    return {
        /** How many periods of 1000/hz ms ended since the last tick (0 if none; at most 255). */
        due(now: number, hz: number): number {
            if (last === null) {
                last = now;  // the first look only starts the clock
                return 0;
            }
            const period = 1000 / hz;
            const elapsed = now - last;
            if (elapsed < period) return 0;
            if (elapsed > Math.max(PAUSE_MS, 2 * period)) {
                last = now;
                return 1;
            }
            const ticks = Math.min(Math.floor(elapsed / period), 255);
            last += ticks * period;
            return ticks;
        },
    };
}
