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

/**
 * Says when a tick is due, by wall-clock time. Several ticks that came due while nobody looked
 * (a pause, a slow frame) are one: pending interrupt flags coalesce the same way.
 */
export function createTicker() {
    let last: number | null = null;
    return {
        /** True (and the clock restarts from `now`) once a period of 1000/hz ms has passed since the last tick. */
        due(now: number, hz: number): boolean {
            if (last === null) {
                last = now;  // the first look only starts the clock
                return false;
            }
            if (now - last < 1000 / hz) return false;
            last = now;
            return true;
        },
    };
}
