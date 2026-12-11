// The Controller tool's logic, without React: the buttons and their bits, the key map rules,
// the trigger edges and the device-number checks shared with the Clock.

import type { ToolConfig, ToolInstance } from "@/lib/tools/registry";

/** Bit 0 is the first. */
export const BUTTONS = ["a", "b", "select", "start", "up", "down", "left", "right"] as const;
export type Button = (typeof BUTTONS)[number];

export type KeyMap = Record<Button, string | null>;
export type Trigger = "press" | "release" | "change";

export type ControllerConfig = { device: number; trigger: Trigger; keys: KeyMap };

export const DEFAULT_KEYS: KeyMap = {
    a: "KeyX", b: "KeyZ", select: "ShiftLeft", start: "Enter",
    up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
};

export const DEFAULT_CONTROLLER_DEVICE = 0x10;

export function defaultControllerConfig(): ControllerConfig {
    return { device: DEFAULT_CONTROLLER_DEVICE, trigger: "change", keys: { ...DEFAULT_KEYS } };
}

/** The byte of a set of pressed buttons. */
export function byteOf(pressed: ReadonlySet<Button>): number {
    return BUTTONS.reduce((byte, button, bit) => (pressed.has(button) ? byte | (1 << bit) : byte), 0);
}

/** Whether going from the byte `before` to `after` raises a signal. */
export const triggers: Record<Trigger, (before: number, after: number) => boolean> = {
    press: (before, after) => (after & ~before) !== 0,
    release: (before, after) => (before & ~after) !== 0,
    change: (before, after) => before !== after,
};

export function buttonForCode(keys: KeyMap, code: string): Button | null {
    return BUTTONS.find((button) => keys[button] === code) ?? null;
}

/** Esc leaves full screen, so it cannot be a button. A key already used moves to the new button. */
export function setKey(keys: KeyMap, button: Button, code: string): { keys: KeyMap } | { error: "reserved" } {
    if (code === "Escape") return { error: "reserved" };
    const next = { ...keys };
    for (const other of BUTTONS) if (next[other] === code) next[other] = null;
    next[button] = code;
    return { keys: next };
}

/** A stored config, with whatever is missing or malformed replaced by its default. */
export function readControllerConfig(config: ToolConfig): ControllerConfig {
    const defaults = defaultControllerConfig();
    const keys: KeyMap = { ...defaults.keys };
    if (config.keys !== null && typeof config.keys === "object") {
        for (const button of BUTTONS) {
            const code = (config.keys as Record<string, unknown>)[button];
            if (typeof code === "string") keys[button] = code;
            else if (code === null) keys[button] = null;
        }
    }
    return {
        device: typeof config.device === "number" && Number.isInteger(config.device) ? config.device : defaults.device,
        trigger: config.trigger === "press" || config.trigger === "release" || config.trigger === "change" ? config.trigger : defaults.trigger,
        keys,
    };
}

export const isDeviceNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xff;

/** F1 and 05 belong to the terminal. */
const RESERVED = new Set([0xf1, 0x05]);

/** Why a tool's device number cannot be used, or null. The first tool with a number keeps it. */
export function deviceError(tool: ToolInstance, tools: ToolInstance[]): "invalid" | "reserved" | "duplicate" | null {
    const device = tool.config.device;
    if (!isDeviceNumber(device)) return "invalid";
    if (RESERVED.has(device)) return "reserved";
    const owner = tools.find((other) => other.config.device === device);
    return owner && owner.id !== tool.id ? "duplicate" : null;
}
