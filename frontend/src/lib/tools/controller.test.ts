import { describe, expect, it } from "vitest";

import {
    BUTTONS, buttonForCode, byteOf, defaultControllerConfig, deviceError, readControllerConfig, setKey, triggers,
    type Trigger,
} from "@/lib/tools/controller";

describe("controller logic", () => {
    it("numbers the buttons A 0, B 1, Select 2, Start 3, Up 4, Down 5, Left 6, Right 7", () => {
        expect(BUTTONS).toEqual(["a", "b", "select", "start", "up", "down", "left", "right"]);
        expect(byteOf(new Set(["a"]))).toBe(0x01);
        expect(byteOf(new Set(["start", "right"]))).toBe(0x88);
        expect(byteOf(new Set())).toBe(0);
    });

    it("has the default keys and device 10, trigger change", () => {
        const config = defaultControllerConfig();
        expect(config).toEqual({
            device: 0x10,
            trigger: "change",
            keys: { a: "KeyX", b: "KeyZ", select: "ShiftLeft", start: "Enter", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" },
        });
        expect(buttonForCode(config.keys, "KeyZ")).toBe("b");
        expect(buttonForCode(config.keys, "KeyQ")).toBeNull();
    });

    it("signals per trigger: press on 0 to 1, release on 1 to 0, change on either", () => {
        const signals = (trigger: Trigger, before: number, after: number) => triggers[trigger](before, after);
        expect(signals("press", 0b00, 0b01)).toBe(true);
        expect(signals("press", 0b01, 0b00)).toBe(false);
        expect(signals("press", 0b01, 0b11)).toBe(true);
        expect(signals("release", 0b01, 0b00)).toBe(true);
        expect(signals("release", 0b00, 0b01)).toBe(false);
        expect(signals("release", 0b11, 0b01)).toBe(true);
        expect(signals("change", 0b00, 0b01)).toBe(true);
        expect(signals("change", 0b01, 0b00)).toBe(true);
        expect(signals("change", 0b01, 0b01)).toBe(false);
    });

    it("refuses Esc, and moves a key already in use to the new button", () => {
        const keys = defaultControllerConfig().keys;
        expect(setKey(keys, "a", "Escape")).toEqual({ error: "reserved" });
        const moved = setKey(keys, "b", "KeyX");
        expect("keys" in moved && moved.keys.b).toBe("KeyX");
        expect("keys" in moved && moved.keys.a).toBeNull();
        expect("keys" in moved && moved.keys.select).toBe("ShiftLeft");
    });

    it("reads a stored config defensively", () => {
        expect(readControllerConfig({})).toEqual(defaultControllerConfig());
        expect(readControllerConfig({ device: "x", trigger: "never", keys: { a: 3, b: "KeyQ" } })).toMatchObject({
            device: 0x10, trigger: "change", keys: { a: "KeyX", b: "KeyQ", select: "ShiftLeft" },
        });
        expect(readControllerConfig({ device: 0x2a, trigger: "press" })).toMatchObject({ device: 0x2a, trigger: "press" });
    });

    it("finds the device number errors: invalid, reserved, duplicate", () => {
        const tool = (id: string, device: unknown) => ({ id, kind: "controller", config: { device } });
        const tools = [tool("c1", 0x10), tool("c2", 0x10), { id: "k1", kind: "clock", config: { device: 0x20 } }, tool("c3", 0xf1), tool("c4", 300)];
        expect(deviceError(tools[0], tools)).toBeNull();
        expect(deviceError(tools[1], tools)).toBe("duplicate");
        expect(deviceError(tools[2], tools)).toBeNull();
        expect(deviceError(tools[3], tools)).toBe("reserved");
        expect(deviceError(tools[4], tools)).toBe("invalid");
        expect(deviceError({ id: "c5", kind: "clock", config: { device: 0x10 } }, tools)).toBe("duplicate");
    });
});
