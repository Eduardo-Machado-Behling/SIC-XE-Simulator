// The tools that ship with the app. Registering is explicit and idempotent, so tests control it.

import { Gamepad2, Timer } from "lucide-react";

import { ClockTab } from "@/components/tools/ClockTab";
import { ControllerTab } from "@/components/tools/ControllerTab";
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
}
