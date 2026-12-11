// The tools that ship with the app. Registering is explicit and idempotent, so tests control it.

import { Gamepad2, Timer, Tv } from "lucide-react";

import { ClockTab } from "@/components/tools/ClockTab";
import { PpuTab } from "@/components/tools/PpuTab";
import { ControllerTab } from "@/components/tools/ControllerTab";
import { NES_HARDWARE } from "@/lib/ppu/hardware";
import { defaultClockConfig } from "@/lib/tools/clock";
import { defaultControllerConfig } from "@/lib/tools/controller";
import { registerTool } from "@/lib/tools/registry";

export function registerBuiltinTools(): void {
    registerTool({
        kind: "controller",
        label: (t) => t("tool.controller"),
        icon: Gamepad2,
        defaultConfig: () => ({ ...defaultControllerConfig() }),
        Tab: ControllerTab,
    });
    registerTool({
        kind: "clock",
        label: (t) => t("tool.clock"),
        icon: Timer,
        defaultConfig: () => ({ ...defaultClockConfig() }),
        Tab: ClockTab,
    });
    registerTool({
        kind: "ppu",
        label: (t) => t("tool.ppu"),
        icon: Tv,
        single: true,
        defaultConfig: () => ({ hardware: NES_HARDWARE, presetName: "NES" }),
        Tab: PpuTab,
    });
}
