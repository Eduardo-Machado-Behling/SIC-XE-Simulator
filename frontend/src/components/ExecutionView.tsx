
"use client";

import { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import type { AssemblyLiteral, AssemblySymbol, LinkerTraceStep, LinkReport, MacroReport } from "@/lib/simulator/ExecutionEvent";
import RegisterTable, { RegisterState } from "@/components/RegisterTable";
import MemoryTable from "@/components/MemoryTable";
import { SpeedPanel } from "@/components/SpeedPanel";
import { InterruptsPanel } from "@/components/InterruptsPanel";
import type { Speed } from "@/lib/simulator/speed";
import SymbolTable from "@/components/SymbolTable";
import { MacroView } from "@/components/MacroView";
import { LinkerView } from "@/components/LinkerView";
import type { TraceLine } from "@/lib/simulator/macroBands";
import { Tabs, type TabDefinition } from "@/components/Tabs";
import { Separator } from "react-resizable-panels";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toolDefinition, toolTabLabel, type ToolContext, type ToolInstance } from "@/lib/tools/registry";
import { useT } from "@/lib/i18n";

export interface ArchProps {
    arch: ArchitectureInfo | null
    memorySize: number | undefined
    memory: Map<number,number>
    registers: RegisterState[]
    pc: number
    changedMemory: number[];
    changedRegisters: string[];
    changeRevision: number;
    consumedMemory: number[];
    symbols: AssemblySymbol[] | null;
    literals?: AssemblyLiteral[] | null;
    macros?: MacroReport | null;
    onSelectExpansion?: (serial: number) => void;
    selectedExpansion?: number | null;
    onSelectLine?: (target: TraceLine) => void;
    linked?: LinkReport | null;
    onSelectLinkStep?: (step: LinkerTraceStep) => void;
    speed: Speed;
    onSpeedChange: (speed: Speed) => void;
    /** The project's tools, after the essentials; a kind nobody registered is not shown. */
    tools?: ToolInstance[];
    toolContext?: ToolContext;
    onChangeTool?: (id: string, config: ToolInstance["config"]) => void;
    onRemoveTool?: (id: string) => void;
    onAddToolClick?: () => void;
    /** Set both to control the selected tab from the page (Ctrl+O). */
    selectedTab?: string;
    onSelectTab?: (id: string) => void;
    timerBase: number;
    onTimerBaseChange: (instructions: number) => void;
}

export function ExecutionView({ arch, registers, memory, memorySize, pc, changedMemory, changedRegisters, changeRevision, consumedMemory, symbols, literals = null, macros = null, onSelectExpansion, selectedExpansion = null, onSelectLine, linked = null, onSelectLinkStep, speed, onSpeedChange, timerBase, onTimerBaseChange, tools = [], toolContext, onChangeTool, onRemoveTool, onAddToolClick, selectedTab: controlledTab, onSelectTab }: ArchProps) {
    const t = useT();
    const [ownTab, setOwnTab] = useState("cpu");
    const selectedTab = controlledTab ?? ownTab;
    const setSelectedTab = (id: string) => { setOwnTab(id); onSelectTab?.(id); };

    // The memory table scrolls to the PC on every execution update, but a
    // hidden table has no layout and cannot scroll. Count the updates the CPU
    // tab has been shown for, so an update that arrived while it was hidden
    // scrolls the memory when the tab is shown again. Plain tab switches leave
    // the count, and so the user's scroll position, alone.
    const [pcScroll, setPcScroll] = useState({ revision: changeRevision, pc, count: 0 });
    if (selectedTab === "cpu" && (pcScroll.revision !== changeRevision || pcScroll.pc !== pc)) {
        setPcScroll({ revision: changeRevision, pc, count: pcScroll.count + 1 });
    }

    // The interval timer and the pending set are machine state, not registers to read in a grid: the
    // Interrupts section shows them.
    const internal = new Set(arch?.registers.filter((register) => register.type === "internal").map((register) => register.name));
    const gridRegisters = registers.filter((register) => !internal.has(register.name));

    if (!arch)
        return (
            <aside
                className="
                h-full
                bg-zinc-900
                border-r
                border-zinc-800
                flex
                flex-col
            "
            >
                <p role="status" className="px-3 py-3 text-xs text-zinc-400">{t("exec.noArch")}</p>
            </aside>
        );

    // Each entry is one view of the panel; add an entry to add a tab.
    const tabs: TabDefinition[] = [
        {
            id: "cpu",
            label: "CPU",
            content: (
                // Scrolls when the panel is short, so Memory keeps a usable height below the sections above it.
                <div className="flex h-full min-h-0 w-full flex-col overflow-y-auto">
                    <SpeedPanel speed={speed} onChange={onSpeedChange} />
                    <RegisterTable label={t("cpu.registers")} registers={gridRegisters} changedRegisters={changedRegisters} changeRevision={changeRevision} />
                    <InterruptsPanel registers={registers} timerBase={timerBase} onTimerBaseChange={onTimerBaseChange} />
                    <Separator></Separator>

                    <div className="flex min-h-72 flex-1 flex-col">
                        <MemoryTable label={t("cpu.memory")} memory={memory} addressSpaceSize={memorySize ? memorySize : 1 << 10} pcAddress={pc} pcScrollRevision={pcScroll.count} consumedAddresses={consumedMemory} changedAddresses={changedMemory} changeRevision={changeRevision}/>
                    </div>
                    <div className="w-full h-4"></div>
                </div>
            ),
        },
        {
            id: "assembler",
            label: t("asm.tab"),
            content: <SymbolTable symbols={symbols} literals={literals} />,
        },
        {
            id: "macros",
            label: t("macro.tab"),
            content: <MacroView report={macros} onSelectExpansion={onSelectExpansion ?? (() => {})} selectedExpansion={selectedExpansion} onSelectLine={onSelectLine} />,
        },
        {
            id: "linker",
            label: t("link.tab"),
            content: <LinkerView linked={linked} onSelectStep={onSelectLinkStep ?? (() => {})} />,
        },
    ];

    for (const tool of tools) {
        const definition = toolDefinition(tool.kind);
        if (!definition || !toolContext) continue;
        const label = toolTabLabel(definition, tool, t);
        tabs.push({
            id: tool.id,
            label,
            onClose: onRemoveTool ? () => onRemoveTool(tool.id) : undefined,
            content: <definition.Tab tool={tool} context={toolContext} onChange={(config) => onChangeTool?.(tool.id, config)} />,
        });
    }

    return (
        <Tabs
            label={t("exec.label")}
            tabs={tabs}
            selectedId={selectedTab}
            onSelect={setSelectedTab}
            trailing={onAddToolClick && (
                <button
                    type="button"
                    aria-label={t("tools.add")}
                    title={t("tools.add")}
                    onClick={onAddToolClick}
                    className="rounded p-1 text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400"
                >
                    <Plus size={14} aria-hidden="true" />
                </button>
            )}
        />
    );
}
