// The tools a project can add to the right panel (spec: tools design, section 1). Each
// tool module registers itself; the framework only knows this interface.

import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

import type { Translate } from "@/lib/i18n";
import type { Simulator } from "@/lib/simulator/Simulator";

export type ToolKind = string;

export type ToolConfig = Record<string, unknown>;

/** One tool added to a project; this is what is stored. */
export type ToolInstance = { id: string; kind: ToolKind; config: ToolConfig };

/** What a tool tab needs from the page. Later plans extend it (memory, registers, running...). */
export type ToolContext = {
    simulator: Simulator;
    projectId: string;
    /** Every tool of the project, for checks across tools (device numbers). */
    tools: ToolInstance[];
    /** The backend has no `interrupt` command yet: shown once, as a warning in the tool's tab. */
    interruptsUnavailable: boolean;
    /** Live button byte of each Controller tool, by tool id. */
    controllerBytes: Record<string, number>;
    /** The page's memory, and how many memory changes touched the PPU's regions (for redraws). */
    memory: ReadonlyMap<number, number>;
    memorySize: number;
    ppuRevision: number;
    /** Ticks sent and the measured rate of each Clock tool, by tool id. */
    clockStats: Record<string, { ticks: number; hz: number }>;
};

export type ToolTabProps = {
    tool: ToolInstance;
    onChange: (config: ToolConfig) => void;
    context: ToolContext;
};

export type ToolDefinition = {
    kind: ToolKind;
    label: (t: Translate) => string;
    icon: LucideIcon;
    defaultConfig: () => ToolConfig;
    /** At most one instance per project. */
    single?: boolean;
    Tab: ComponentType<ToolTabProps>;
};

const definitions = new Map<ToolKind, ToolDefinition>();

export function registerTool(definition: ToolDefinition): void {
    definitions.set(definition.kind, definition);
}

export function toolDefinitions(): ToolDefinition[] {
    return [...definitions.values()];
}

export function toolDefinition(kind: ToolKind): ToolDefinition | undefined {
    return definitions.get(kind);
}

/** Tests only: forget every registered tool. */
export function __resetToolsForTests(): void {
    definitions.clear();
}

/** "Controller (10)": the tool's name, plus its device number when its config has one. */
export function toolTabLabel(definition: ToolDefinition, tool: ToolInstance, t: Translate): string {
    const device = tool.config.device;
    const text = typeof device === "number" ? device.toString(16).toUpperCase().padStart(2, "0") : typeof device === "string" ? device : "";
    return text ? `${definition.label(t)} (${text})` : definition.label(t);
}
