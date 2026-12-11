// The tools that ship with the app. Registering is explicit and idempotent, so tests control it.

import { Gamepad2 } from "lucide-react";

import { ControllerTab } from "@/components/tools/ControllerTab";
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
}
