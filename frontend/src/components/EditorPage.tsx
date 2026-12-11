"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Eraser, FastForward, Gamepad2, LayoutList, PanelRightClose, PanelRightOpen, Pause, Play, Plus, RotateCcw, StepBack, StepForward, Trash2 } from "lucide-react";
import {
    breakpointSpecs,
    readBreakpoints,
    toggleBreakpoint,
    writeBreakpoints,
    type Breakpoint,
} from "@/lib/simulator/breakpoints";
import { nextStepBackDepth } from "@/lib/simulator/stepBack";

import { FileExplorer, type FileNode } from "@/components/FileExplorer";
import { CodeEditor } from "@/components/CodeEditor";
import { BottomPanel } from "@/components/BottomPanel";
import { Console, type ConsoleHandle } from "@/components/Console";
import { Toast } from "@/components/Toast";
import { newToolId, readTools, writeTools } from "@/lib/tools/storage";
import { registerBuiltinTools } from "@/lib/tools/builtin";
import { toolDefinition, toolDefinitions, toolTabLabel, type ToolInstance } from "@/lib/tools/registry";
import { useToolDevices } from "@/lib/tools/useToolDevices";
import { readPpuData } from "@/lib/ppu/data";
import { eventsTouchPpu, readHardware, type PpuHardware } from "@/lib/ppu/hardware";
import { ScreenView } from "@/components/ScreenView";

registerBuiltinTools();
import { CommandPalette } from "@/components/CommandPalette";
import { TopBar } from "@/components/TopBar";
import { Tabs } from "@/components/Tabs";
import { StatusBar } from "@/components/StatusBar";
import { ExecutionView } from "@/components/ExecutionView";
import { AUTO_PAUSE_AFTER, DEFAULT_SPEED, isLean, readSpeed, writeSpeed, type Speed } from "@/lib/simulator/speed";
import { createRunLoop, type RunLoop, type StopReason } from "@/lib/simulator/runLoop";
import { ErrorModal } from "@/components/ErrorModal";
import { useT } from "@/lib/i18n";
import type { TraceLine } from "@/lib/simulator/macroBands";
import { resolvePendingLine, resolvePendingReveal } from "@/components/pendingReveal";
import { useBandReveal } from "@/components/useBandReveal";

import { Simulator } from "@/lib/simulator/Simulator";
import { SimulatorCommandError } from "@/lib/transport/SimulatorTransport";
import { AssemblerLanguageClient } from "@/lib/language/LanguageClient";
import { setAssemblerLanguageClient } from "@/lib/language/sicxeLanguage";
import { OBJECT_LANGUAGE_ID } from "@/lib/language/objectLanguage";
import { simulatorWebSocketUrl } from "@/lib/transport/urls";
import { Project } from "@/lib/simulator/Project";
import { defaultProjectFiles } from "@/lib/simulator/defaultProjectFiles";
import { readLinkSettings, writeLinkSettings } from "@/lib/simulator/linkSettings";
import { DEFAULT_TIMER_BASE, readTimerBase, writeTimerBase } from "@/lib/simulator/timerSettings";
import { generatedTabs, macroReportsBySource, type GeneratedTabId } from "@/lib/simulator/generatedOutputs";
import { linkBands, sectionStartLine } from "@/lib/simulator/linkBands";
import {
    applyMacroReport,
    canCreate,
    canMove,
    canLink,
    canRename,
    dropFromLinkSet,
    fileToOpen,
    filesToLink,
    isEntryFile,
    isGeneratedFile,
    parseLoadAddress,
    MACRO_OUTPUT_FILE,
} from "@/lib/simulator/generatedFiles";
import {
    clearMacroViewOnEdit,
    editorDecorations,
    macroViewForRun,
    NO_MACRO_VIEW,
    type MacroViewState,
    sourceLineForOutput,
} from "@/lib/simulator/macroBands";
import {
    getStoredProject,
    saveStoredProject,
    syncProjectToSession,
} from "@/lib/simulator/ProjectSessionSync";
import { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import { RegisterState } from "./RegisterTable";
import {
    linkReportFromEvents,
    macroReportForFile,
    literalsFromEvents,
    symbolsFromEvents,
    type AssemblyLiteral,
    type AssemblySymbol,
    type ExecutionEvent,
    type LinkerTraceStep,
    type LinkReport,
    type MacroReport,
} from "@/lib/simulator/ExecutionEvent";

// ============================================================
// Helpers
// ============================================================

function getLanguage(path: string, architecture?: string): string {
    const extensionPath = path.toLowerCase();
    if (extensionPath.endsWith(".md")) return "markdown";
    if (extensionPath.endsWith(".json")) return "json";
    if ([".asm", ".sic", ".sicxe", ".sxe", ".s"].some((extension) => extensionPath.endsWith(extension)))
        return "sicxe";

    // Projects identify their source language independently of the filename.
    // Use that metadata for source files with a custom or missing extension.
    const architectureId = architecture?.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (architectureId === "sicxe") return "sicxe";

    return "plaintext";
}

function languageDocumentUri(projectId: string, path: string): string {
    const segments = path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
    return `sicxe://project/${encodeURIComponent(projectId)}/${segments}`;
}

/**
 * Turns a flat map of path -> content (as returned by the backend) into the
 * nested FileNode[] shape FileExplorer needs, splitting each path on "/".
 */
export function buildFileTree(files: Record<string, string>, folders: string[] = [], linkSet?: string[]): FileNode[] {
    const root: FileNode[] = [];
    const foldersById = new Map<string, FileNode[]>([["", root]]);

    const getChildren = (folderPath: string): FileNode[] => {
        const existing = foldersById.get(folderPath);
        if (existing) return existing;

        const segments = folderPath.split("/");
        const name = segments[segments.length - 1];
        const parentPath = segments.slice(0, -1).join("/");

        const node: FileNode = { id: folderPath, name, children: [] };
        getChildren(parentPath).push(node);
        foldersById.set(folderPath, node.children!);

        return node.children!;
    };

    for (const path of [...folders].sort()) {
        if (path) getChildren(path);
    }

    for (const path of Object.keys(files).sort()) {
        const segments = path.split("/");
        const fileName = segments[segments.length - 1];
        const folderPath = segments.slice(0, -1).join("/");

        const node: FileNode = { id: path, name: fileName };
        if (isGeneratedFile(path)) node.generated = true;
        if (linkSet && canLink(path, files)) {
            node.linkable = true;
            node.included = linkSet.includes(path);
            if (isEntryFile(files[path])) node.entry = true;
        }
        getChildren(folderPath).push(node);
    }

    return root;
}

function parentFolders(paths: string[]): string[] {
    const folders = new Set<string>();
    for (const path of paths) {
        const parts = path.split("/").slice(0, -1);
        for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    }
    return [...folders];
}

function validSegment(name: string): boolean {
    return Boolean(name) && name !== "." && name !== ".." && !/[\\/:]/.test(name);
}

type SavedProjectState = { files: Record<string, string>; folders: string[] };

function projectStateKey(projectId: string): string {
    return `sicxe-project-state:${projectId}`;
}

function readProjectState(projectId: string): SavedProjectState | null {
    try {
        const raw = localStorage.getItem(projectStateKey(projectId));
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<SavedProjectState>;
        if (!value.files || typeof value.files !== "object" || Array.isArray(value.files)) return null;
        return {
            files: Object.fromEntries(Object.entries(value.files).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
            folders: Array.isArray(value.folders) ? value.folders.filter((path): path is string => typeof path === "string") : [],
        };
    } catch {
        return null;
    }
}

function writeProjectState(projectId: string, state: SavedProjectState): void {
    try {
        localStorage.setItem(projectStateKey(projectId), JSON.stringify(state));
    } catch (error) {
        console.warn("Could not save project changes in browser storage:", error);
    }
}

// ============================================================
// Page
// ============================================================

interface PageProps {
    projectId: string
}

export default function EditorPage({ projectId }: PageProps) {
    const simulator = Simulator.get();

    const [memory, setMemory] = useState<Map<number, number>>(new Map());
    const [registers, setRegisters] = useState<RegisterState[]>([]);
    const [project, setProject] = useState<Project | null>(null);
    const [arch, setArch] = useState<ArchitectureInfo | null>(null);
    const [files, setFiles] = useState<Record<string, string>>({});
    const [folders, setFolders] = useState<string[]>([]);
    const [activeFile, setActiveFile] = useState("");
    // Stage 4: the files Run links (empty: the open file alone) and the load address as typed.
    const [linkSet, setLinkSet] = useState<string[]>([]);
    // What the last Run produced, per file: macro outputs and the link report (.obj, .out).
    const [macroReports, setMacroReports] = useState<Record<string, MacroReport>>({});
    // Breakpoints by file and editor line; whether a Run has loaded a program they can resolve against.
    const [breakpoints, setBreakpoints] = useState<Breakpoint[]>([]);
    const programLoadedRef = useRef(false);
    // What the last batch that hit a breakpoint reported, for the line the run loop prints.
    const breakpointStopRef = useRef<string | null>(null);
    const [linkReport, setLinkReport] = useState<LinkReport | null>(null);
    const [generatedTab, setGeneratedTab] = useState<GeneratedTabId>("macro");
    // The source line of the Linker trace step last clicked, lit in its file.
    const [linkerLine, setLinkerLine] = useState<{ file: string; line: number } | null>(null);
    // The project file of the instruction about to run, when a link put it in another file.
    const [executingFile, setExecutingFile] = useState<string | null>(null);
    // Paths renamed or moved since the last Run, from the name the simulator loaded to the
    // current one: the simulator keeps reporting the loaded names until the next Run.
    const renamedSinceRun = useRef(new Map<string, string>());
    const [loadAddressText, setLoadAddressText] = useState("0");
    // "ligador-relocador": the linker adds the load address instead of the loader.
    const [relocateInLinker, setRelocateInLinker] = useState(false);
    // The tools of the right panel, its selected tab, and the open finder (Add Tool or Go to tab).
    const [tools, setTools] = useState<ToolInstance[]>([]);
    const [rightTab, setRightTab] = useState("cpu");
    const [finder, setFinder] = useState<"add" | "tab" | null>(null);
    // The PPU: its hardware (when the tool is added), and how many memory changes touched its regions.
    const ppuConfig = tools.find((tool) => tool.kind === "ppu")?.config;
    const ppuHardware: PpuHardware | null = useMemo(() => (ppuConfig ? readHardware(ppuConfig.hardware) : null), [ppuConfig]);
    const ppuHardwareRef = useRef<PpuHardware | null>(null);
    useEffect(() => { ppuHardwareRef.current = ppuHardware; }, [ppuHardware]);
    const [ppuRevision, setPpuRevision] = useState(0);
    const [macroReport, setMacroReport] = useState<MacroReport | null>(null);
    const [macroView, setMacroView] = useState<MacroViewState>(NO_MACRO_VIEW);
    // The expansion last clicked in the Expansions table, with the report it
    // belongs to: a new Run, Clear or project load replaces the report and so
    // drops the selection.
    const [expansionPick, setExpansionPick] = useState<{ report: MacroReport; serial: number } | null>(null);
    const selectedExpansion = expansionPick !== null && expansionPick.report === macroReport ? expansionPick.serial : null;
    const [showMacroOutput, setShowMacroOutput] = useState(true);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [pc, setPc] = useState<number>(0)
    const [executingLine, setExecutingLine] = useState<number | null>(null);
    const [executingAddress, setExecutingAddress] = useState<number | null>(null);
    const [executionSourceFile, setExecutionSourceFile] = useState<string | null>(null);
    const [changedRegisters, setChangedRegisters] = useState<string[]>([]);
    const [changedMemory, setChangedMemory] = useState<number[]>([]);
    const [consumedMemory, setConsumedMemory] = useState<number[]>([]);
    const [changeRevision, setChangeRevision] = useState(0);
    const [symbols, setSymbols] = useState<AssemblySymbol[] | null>(null);
    const [literals, setLiterals] = useState<AssemblyLiteral[] | null>(null);
    const changeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const instructionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Instructions per second of a continuous run; the run loop reads it every frame.
    const [speed, setSpeed] = useState<Speed>(DEFAULT_SPEED);
    // Instructions per interval-timer millisecond (CPU tab, Interrupts section).
    const [timerBase, setTimerBase] = useState(DEFAULT_TIMER_BASE);
    // Instructions executed since the last load, reset or clear: how far Step Back can go.
    const [stepBackDepth, setStepBackDepth] = useState(0);
    // How many instructions the backend lets Step Back undo (SICXE_UNDO_LIMIT); unknown until it answers.
    const undoLimitRef = useRef(Infinity);
    const speedRef = useRef<Speed>(DEFAULT_SPEED);
    useEffect(() => {
        speedRef.current = speed;
    }, [speed]);
    // A continuous run (Continue until HALT, Pause, an error or a wait for input).
    const [running, setRunning] = useState(false);
    const canStepBack = stepBackDepth > 0 && !running;
    const runLoopRef = useRef<RunLoop | null>(null);
    // The program is waiting for a line on device F1 (an RD with nothing queued).
    const [waitingInput, setWaitingInput] = useState(false);
    // The wait began in a continuous run, which goes on when the line arrives.
    const resumeAfterInputRef = useRef(false);
    // A run went on after a line was typed: the command prompt comes back when it stops.
    const promptAfterRunRef = useRef(false);
    const runHandlersRef = useRef<{
        apply: (events: ExecutionEvent[]) => void;
        onStop: (reason: StopReason, error?: unknown) => void;
    }>({ apply: () => {}, onStop: () => {} });

    const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
    const t = useT();
    const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
    const [languageClient, setLanguageClient] = useState<AssemblerLanguageClient | null>(null);

    const consoleHandleRef = useRef<ConsoleHandle | null>(null);

    // The bottom panel fills everything below the top bar; the other panels are inert meanwhile.
    const [maximized, setMaximized] = useState(false);
    const [escHint, setEscHint] = useState(false);
    const escHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const setFullScreen = useCallback((on: boolean) => {
        setMaximized(on);
        setEscHint(on);
        if (escHintTimer.current) clearTimeout(escHintTimer.current);
        escHintTimer.current = on ? setTimeout(() => setEscHint(false), 3000) : null;
    }, []);
    useEffect(() => () => { if (escHintTimer.current) clearTimeout(escHintTimer.current); }, []);
    // Capture phase: runs before xterm and before the palette's Esc handler.
    useEffect(() => {
        if (!maximized) return;
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            setFullScreen(false);
        };
        window.addEventListener("keydown", onEscape, { capture: true });
        return () => window.removeEventListener("keydown", onEscape, { capture: true });
    }, [maximized, setFullScreen]);

    useEffect(() => {
        if (project) document.title = `${project.name} · ${t("app.name")}`;
    }, [project, t]);

    useEffect(() => {
        const client = new AssemblerLanguageClient(simulatorWebSocketUrl("/language"));
        setAssemblerLanguageClient(client);
        setLanguageClient(client);
        return () => {
            setAssemblerLanguageClient(null);
            client.dispose();
        };
    }, [projectId]);

    // `running`: the events come from a continuous run, which shows where the PC is now and
    // skips the one-instruction animation.
    const applyExecutionEvents = useCallback((events: ExecutionEvent[], animateInstruction = true, running = false) => {
        simulator.resolve(events, setMemory, setRegisters);
        if (ppuHardwareRef.current && eventsTouchPpu(events, ppuHardwareRef.current)) setPpuRevision((revision) => revision + 1);
        setStepBackDepth((depth) => nextStepBackDepth(depth, events, undoLimitRef.current));
        if (events.some((event) => event.type === "ProgramAssembled" || event.type === "ProgramCleared")) {
            setSymbols(symbolsFromEvents(events));
            setLiterals(literalsFromEvents(events));
        }
        setChangedRegisters([...new Set(events
            .filter((event) => event.type === "RegisterWrite")
            .map((event) => event.name))]);
        setChangedMemory([...new Set(events.flatMap((event) =>
            event.type === "MemoryWrite"
                ? event.bytes.map((_, index) => event.address + index)
                : [],
        ))]);

        if (instructionTimerRef.current) clearTimeout(instructionTimerRef.current);
        setConsumedMemory([]);

        const fetchedForSource = events.findLast((event) => event.type === "InstructionFetched");
        if (fetchedForSource?.type === "InstructionFetched") {
            setExecutingLine(fetchedForSource.source_line ?? null);
            setExecutingAddress(fetchedForSource.address);
            const file = fetchedForSource.source_file;
            setExecutingFile(file ? renamedSinceRun.current.get(file) ?? file : null);
        } else if (!animateInstruction || events.some((event) =>
            event.type === "ProgramAssembled" || event.type === "ProgramCleared"
        )) {
            setExecutingLine(null);
            setExecutingAddress(null);
            setExecutingFile(null);
        }

        const pcWrite = events.findLast((event) =>
            event.type === "RegisterWrite" && event.name === "PC",
        );

        if (running) {
            setConsumedMemory([]);
            if (pcWrite?.type === "RegisterWrite") setPc(pcWrite.value);
        } else if (animateInstruction) {
            const fetched = events.findLast((event) =>
                event.type === "InstructionFetched" && event.preview !== true,
            );
            // An RD that waits for input is fetched and decoded but does not run: the PC stays on it.
            const waitingForInput = events.some((event) => event.type === "InputRequested");
            if (fetched?.type === "InstructionFetched" && !waitingForInput) {
                const decoded = events.findLast((event) =>
                    event.type === "InstructionDecoded" && event.details.address === fetched.address,
                );
                const consumedLength = decoded?.type === "InstructionDecoded"
                    ? decoded.details.length
                    : fetched.bytes.length;
                const consumed = Array.from({ length: consumedLength }, (_, index) => fetched.address + index);
                const nextPc = pcWrite?.type === "RegisterWrite"
                    ? pcWrite.value
                    : fetched.address + consumedLength;

                setPc(fetched.address);
                setConsumedMemory(consumed);
                instructionTimerRef.current = setTimeout(() => {
                    setPc(nextPc);
                    setConsumedMemory([]);
                    instructionTimerRef.current = null;
                }, 720);
            } else if (pcWrite?.type === "RegisterWrite") {
                // Loading/assembling a file can set the entry PC without fetching an instruction.
                setPc(pcWrite.value);
            } else if (fetched?.type === "InstructionFetched") {
                setPc(fetched.address);
            }
        } else {
            setPc(pcWrite?.type === "RegisterWrite" ? pcWrite.value : 0);
        }

        setChangeRevision((revision) => revision + 1);
        if (changeTimerRef.current) clearTimeout(changeTimerRef.current);
        changeTimerRef.current = setTimeout(() => {
            setChangedRegisters([]);
            setChangedMemory([]);
        }, 720);
    }, [simulator]);

    // A fast run (lean batches, and the interrupts its devices raise) changes the machine dozens of times
    // a second, and re-rendering the whole page each time held a game like FAuLLty to a few frames a
    // second. So the Screen follows every change through liveMemory, and the other views (registers,
    // memory table, the executing line) take the buffered events at most every RUN_FLUSH_MS.
    const liveMemoryRef = useRef<Map<number, number>>(memory);
    const liveForkedRef = useRef(false);
    const screenListenersRef = useRef(new Set<() => void>());
    const pendingRunEventsRef = useRef<ExecutionEvent[]>([]);
    const runFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // The latest flushRunEvents and applyRunEvents (defined further down), for timers and device answers.
    const flushRunEventsRef = useRef<() => void>(() => {});
    const applyRunEventsRef = useRef<(events: ExecutionEvent[]) => void>(() => {});
    // Once every buffered event is in the state, the live map is the state's map again.
    useEffect(() => {
        if (pendingRunEventsRef.current.length > 0) return;
        liveMemoryRef.current = memory;
        liveForkedRef.current = false;
    }, [memory]);
    useEffect(() => () => { if (runFlushTimerRef.current) clearTimeout(runFlushTimerRef.current); }, []);
    const screenLive = useMemo(() => ({
        memory: liveMemoryRef,
        subscribe: (listener: () => void) => {
            screenListenersRef.current.add(listener);
            return () => { screenListenersRef.current.delete(listener); };
        },
    }), []);
    /** Writes the events' memory changes into the live map (a copy, never the state's map) and redraws the Screen. */
    const applyLive = useCallback((events: ExecutionEvent[]) => {
        if (!events.some((event) => event.type === "MemoryWrite" || event.type === "MemoryCleared")) return;
        if (!liveForkedRef.current) {
            liveMemoryRef.current = new Map(liveMemoryRef.current);
            liveForkedRef.current = true;
        }
        const live = liveMemoryRef.current;
        for (const event of events) {
            if (event.type === "MemoryCleared") live.clear();
            else if (event.type === "MemoryWrite") event.bytes.forEach((value, i) => live.set(event.address + i, value));
        }
        if (ppuHardwareRef.current && eventsTouchPpu(events, ppuHardwareRef.current))
            for (const listener of screenListenersRef.current) listener();
    }, []);

    const reportCommandError = useCallback((reason: unknown) => {
        if (reason instanceof SimulatorCommandError) {
            if (reason.events?.length) applyExecutionEvents(reason.events, false);
            // A Run that failed in the macro processor, or in the assembler
            // after it, still writes the processor's line before the error.
            // The failure's other events stay out of the console.
            const macroEvents = reason.events?.filter((event) => event.type === "MacrosExpanded") ?? [];
            if (macroEvents.length > 0) consoleHandleRef.current?.writeEvents(macroEvents);
            consoleHandleRef.current?.log(reason.problem.detail || reason.message, "error");
            setActionError({
                title: reason.problem.title,
                detail: reason.problem.detail || reason.message,
            });
            return;
        }
        consoleHandleRef.current?.log(
            reason instanceof Error ? reason.message : t("error.requestFailedDetail"),
            "error",
        );
        setActionError({
            title: t("error.requestFailed"),
            detail: reason instanceof Error ? reason.message : t("error.requestFailedDetail"),
        });
    }, [applyExecutionEvents, t]);

    useEffect(() => () => {
        if (changeTimerRef.current) clearTimeout(changeTimerRef.current);
        if (instructionTimerRef.current) clearTimeout(instructionTimerRef.current);
    }, []);

    // --------------------------------------------------------
    // Fetch the project on mount (and whenever projectId changes)
    // --------------------------------------------------------

    useEffect(() => {
        let cancelled = false;

        async function loadProject() {
            try {
                const storedProject = getStoredProject(projectId);
                if (!storedProject) {
                    throw new Error("This project is not available in browser storage.");
                }

                const savedState = readProjectState(projectId) ?? readProjectState(storedProject.id);
                const existingFiles = savedState?.files ?? storedProject.files;
                const projectFiles = Object.keys(existingFiles).length > 0
                    ? existingFiles
                    : defaultProjectFiles();
                const projectFolders = [...new Set([
                    ...(savedState?.folders ?? []),
                    ...parentFolders(Object.keys(projectFiles)),
                ])];
                const projectToLoad = { ...storedProject, files: projectFiles };
                const sessionId = await syncProjectToSession(projectToLoad);
                const data = await simulator.loadProject(sessionId, storedProject.id);
                try {
                    undoLimitRef.current = await simulator.undoLimit();
                } catch {
                    undoLimitRef.current = Infinity;   // no limit is known: the backend refuses a step back it cannot do
                }

                if (cancelled) {
                    return;
                }

                setProject(projectToLoad);
                setBreakpoints(readBreakpoints(projectToLoad.id));
                setTimerBase(readTimerBase(projectToLoad.id));
                setSpeed(readSpeed(projectToLoad.id));
                programLoadedRef.current = false;
                const link = readLinkSettings(projectToLoad.id);
                setLinkSet(link.linkSet);
                setLoadAddressText(link.loadAddress.toString(16).toUpperCase());
                setRelocateInLinker(link.relocateInLinker);
                setTools(readTools(projectToLoad.id));
                setFiles(projectFiles);
                setFolders(projectFolders);
                setMemory(new Map());
                setPc(0);
                setSymbols(null);
                setLiterals(null);
                setMacroReport(null);
                setMacroReports({});
                setLinkReport(null);
                setExecutingFile(null);
                setLinkerLine(null);
                renamedSinceRun.current = new Map();
                setMacroView(NO_MACRO_VIEW);
                setExecutingLine(null);
                setExecutingAddress(null);
                setExecutionSourceFile(null);

                const firstPath = fileToOpen(projectFiles, data.project.architecture);
                setArch(data.arch)

                setRegisters(data.arch.registers.map((reg) => {
                    return {
                        id: reg.id,
                        name: reg.name,
                        value: 0
                    }
                }))

                setActiveFile(firstPath);
            } catch (err) {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : "Failed to load project",
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        loadProject();

        return () => {
            cancelled = true;
        };
    }, [projectId, simulator]);

    // --------------------------------------------------------
    // File tree (derived from files)
    // --------------------------------------------------------

    const fileTree = useMemo(() => buildFileTree(files, folders, linkSet), [files, folders, linkSet]);
    const loadAddress = parseLoadAddress(loadAddressText, arch?.memory.address_space_size ?? 1 << 20);
    const linkedCount = linkSet.filter((path) => canLink(path, files)).length;

    // The switches and the address belong to the project, in this browser.
    useEffect(() => {
        if (!project) return;
        writeLinkSettings(project.id, {
            linkSet,
            loadAddress: loadAddress ?? readLinkSettings(project.id).loadAddress,
            relocateInLinker,
        });
    }, [linkSet, loadAddress, project, relocateInLinker]);

    useEffect(() => {
        if (project) writeTools(project.id, tools);
    }, [project, tools]);

    const essentialTabs = useMemo(() => [
        { id: "cpu", label: "CPU" },
        { id: "assembler", label: t("asm.tab") },
        { id: "macros", label: t("macro.tab") },
        { id: "linker", label: t("link.tab") },
    ], [t]);
    // The tabs in the order the panel shows them: unknown tool kinds have none.
    const rightTabs = useMemo(() => [
        ...essentialTabs,
        ...tools.flatMap((tool) => {
            const definition = toolDefinition(tool.kind);
            return definition ? [{ id: tool.id, label: toolTabLabel(definition, tool, t) }] : [];
        }),
    ], [essentialTabs, tools, t]);

    // The bottom panel's selected tab, for the Controller: keys count while Screen is maximised.
    const [bottomTab, setBottomTab] = useState("terminal");
    // Controller capture (Ctrl+Shift+K): every key but Ctrl+Shift+K and Ctrl+Shift+P goes to the controllers.
    const [padCapture, setPadCapture] = useState(false);
    const [padHint, setPadHint] = useState<"on" | "off" | null>(null);
    const padHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const togglePadCapture = useCallback(() => {
        setPadCapture((on) => {
            setPadHint(on ? "off" : "on");
            return !on;
        });
        if (padHintTimer.current) clearTimeout(padHintTimer.current);
        padHintTimer.current = setTimeout(() => setPadHint(null), 3000);
    }, []);
    useEffect(() => () => { if (padHintTimer.current) clearTimeout(padHintTimer.current); }, []);
    const toolDevices = useToolDevices({
        simulator, tools, maximizedOnScreen: maximized && bottomTab === "screen", captured: padCapture,
        // The answer to an `interrupt` says what changed (PEND, an interrupt taken): show it.
        onEvents: (events) => applyRunEventsRef.current(events),
    });
    const { programLoaded, clockTick } = toolDevices;

    const addTool = useCallback((kind: string) => {
        const definition = toolDefinition(kind);
        if (!definition || (definition.single && tools.some((tool) => tool.kind === kind))) return;
        const tool = { id: newToolId(kind, tools), kind, config: definition.defaultConfig() };
        setTools([...tools, tool]);
        setRightTab(tool.id);
    }, [tools]);
    const removeTool = useCallback((id: string) => {
        const index = rightTabs.findIndex((tab) => tab.id === id);
        if (rightTab === id) setRightTab(rightTabs[Math.max(index - 1, 0)].id);
        setTools((current) => current.filter((tool) => tool.id !== id));
    }, [rightTab, rightTabs]);
    const changeTool = useCallback((id: string, config: ToolInstance["config"]) => {
        setTools((current) => current.map((tool) => tool.id === id ? { ...tool, config } : tool));
    }, []);

    // Ctrl+O: the tab finder; Ctrl+Shift+K: controller capture. Capture phase, so they also work inside
    // the editor and the terminal.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "KeyK") {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) togglePadCapture();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "o") {
                event.preventDefault();
                event.stopPropagation();
                setFinder("tab");
            }
        };
        window.addEventListener("keydown", onKey, { capture: true });
        return () => window.removeEventListener("keydown", onKey, { capture: true });
    }, [togglePadCapture]);

    const toggleLink = useCallback((path: string) => {
        setLinkSet((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path]);
    }, []);
    const bandReveal = useBandReveal(macroView.bands);

    // --------------------------------------------------------
    // Active file
    // --------------------------------------------------------

    const activeContent = files[activeFile] ?? "";
    const activeLanguage = getLanguage(activeFile, project?.architecture);
    const activeDocumentUri = project && activeFile
        ? languageDocumentUri(project.id, activeFile)
        : undefined;

    // After a Run with macros, MASMAPRG.ASM opens next to the Run's source, and
    // only next to it: another open file did not produce that output.
    // Stepping into another linked file: that file shows the line, mapped back through its
    // own MASMAPRG.ASM when it has macros; the Run's file and its output show none.
    const executingElsewhere = executingFile !== null && executingFile !== executionSourceFile;
    const decorationContext = {
        report: macroReport, view: macroView, executingLine: executingElsewhere ? null : executingLine,
        executionSourceFile, selectedExpansion,
    };
    const baseDecorations = editorDecorations(activeFile, decorationContext);
    const elsewhereReport = executingElsewhere ? macroReports[executingFile] : undefined;
    const activeDecorations = executingElsewhere && activeFile === executingFile
        ? {
            ...baseDecorations,
            executingLine: executingLine !== null && elsewhereReport?.hasMacros
                ? sourceLineForOutput(elsewhereReport, executingLine)
                : executingLine,
        }
        : baseDecorations;
    const outputDecorations = editorDecorations(MACRO_OUTPUT_FILE, decorationContext);
    const canShowMacroOutput = Boolean(macroReport?.hasMacros) && activeFile === macroView.sourceFile;
    const macroOutput = canShowMacroOutput && showMacroOutput ? macroReport : null;
    // The right pane: the open file's MASMAPRG.ASM, its .obj, and the linked .out (from every file).
    const paneTabs = generatedTabs(activeFile, macroReports, linkReport);
    const paneShown = paneTabs.length > 0 && showMacroOutput;
    // Breakpoints are set on editable source files only, never on the generated outputs.
    const activeBreakpointLines = useMemo(
        () => breakpoints.filter((bp) => bp.file === activeFile).map((bp) => bp.line),
        [activeFile, breakpoints],
    );
    const canToggleBreakpoint = activeLanguage === "sicxe" && !isGeneratedFile(activeFile);

    // A click on an expansion row reveals it in both panes, opening the split
    // view first when it is hidden. The request stays pending until the editors
    // it needs are mounted (the output editor mounts after the click's render),
    // and runs once. When MASMAPRG.ASM is itself the active file there is no
    // split view: the request reveals the expansion in that editor, and leaves
    // no deferred "open" behind. Nothing happens once the Run's source was
    // edited (the line numbers are stale) or when another file than the Run's
    // source is open in the source pane.
    const pendingExpansion = useRef<number | null>(null);
    const [, setRevealTick] = useState(0);
    const selectExpansion = (serial: number) => {
        if (macroReport) setExpansionPick({ report: macroReport, serial });
        pendingExpansion.current = serial;
        if (canShowMacroOutput) {
            setShowMacroOutput(true);
            setGeneratedTab("macro");
        }
        setRevealTick((count) => count + 1); // renders even when the split view is already open
    };
    // A Linker trace step opens its file with its object program (pass 2) or the linked
    // program (pass 1, loader) beside it, and lights its line. The step's line is a line
    // of the file's MASMAPRG.ASM: mapped back when the file has macros.
    const selectLinkStep = (step: LinkerTraceStep) => {
        setShowMacroOutput(true);
        setGeneratedTab(step.pass === "2" ? "obj" : "out");
        if (!step.file || !(step.file in files)) return;
        const report = macroReports[step.file];
        const line = report?.hasMacros ? sourceLineForOutput(report, step.line) : step.line;
        setActiveFile(step.file);
        setLinkerLine(line ? { file: step.file, line } : null);
    };
    // The .out's bands, one per control section: a click opens the section in its file
    // (under its current name, if renamed since the Run) and lights its START/ENTRY/CSECT.
    const outBands = linkReport ? linkBands(linkReport, t) : [];
    const openLinkedSection = (index: number) => {
        const band = outBands[index];
        const file = band && (renamedSinceRun.current.get(band.file) ?? band.file);
        if (!file || !(file in files)) return;
        const line = sectionStartLine(files[file], band.section);
        setActiveFile(file);
        setLinkerLine(line ? { file, line } : null);
    };
    // A trace step pointing at a line behaves the same way, for one line.
    const pendingLine = useRef<TraceLine | null>(null);
    const selectTraceLine = (target: TraceLine) => {
        pendingLine.current = target;
        if (target.file === "output" && canShowMacroOutput) {
            setShowMacroOutput(true);
            setGeneratedTab("macro");
        }
        setRevealTick((count) => count + 1);
    };
    useEffect(() => {
        const state = {
            report: macroReport,
            bands: macroView.bands,
            splitPossible: canShowMacroOutput,
            splitShown: macroOutput !== null,
            outputMounted: bandReveal.outputMounted(),
            generatedActive: isGeneratedFile(activeFile),
            sourceActive: activeFile === macroView.sourceFile,
        };
        const expansion = resolvePendingReveal(pendingExpansion.current, state);
        const line = resolvePendingLine(pendingLine.current, state);
        pendingExpansion.current = expansion.pending;
        pendingLine.current = line.pending;
        for (const action of [...expansion.actions, ...line.actions]) {
            if (action.kind === "band") {
                if (action.editor === "output") bandReveal.showOutputBand(action.index);
                else bandReveal.showSourceBand(action.index);
            } else if (action.editor === "output") bandReveal.revealOutputLine(action.line);
            else bandReveal.revealSourceLine(action.line);
        }
    });

    useEffect(() => {
        if (project && project.id === projectId && !loading) {
            writeProjectState(project.id, { files, folders });
            saveStoredProject({ ...project, files });
        }
    }, [files, folders, loading, project, projectId]);

    const updateFile = useCallback(
        (content: string) => {
            setExecutingLine(null);
            setExecutingAddress(null);
            setMacroView((view) => clearMacroViewOnEdit(view, activeFile));
            setFiles((current) => ({
                ...current,
                [activeFile]: content,
            }));
        },
        [activeFile],
    );

    const selectFile = useCallback(
        (path: string) => {
            if (!(path in files)) return;
            setActiveFile(path);
        },
        [files],
    );

    const createFile = useCallback((folder: string) => {
        const name = window.prompt(t("editor.newFilePrompt"), "main.asm")?.trim();
        if (!name || !validSegment(name)) return;
        const path = [folder, name].filter(Boolean).join("/");
        if (!canCreate(path)) {
            setActionError({ title: t("error.reserved"), detail: t("error.reservedGenerated", { name }) });
            return;
        }
        if (path in files || folders.includes(path)) {
            setActionError({ title: t("error.exists"), detail: t("error.existsNamed", { name }) });
            return;
        }
        setFiles((current) => ({ ...current, [path]: "" }));
        setFolders((current) => [...new Set([...current, ...parentFolders([path])])]);
        setActiveFile(path);
    }, [files, folders, t]);

    const createFolder = useCallback((parent: string) => {
        const name = window.prompt(t("editor.newFolderPrompt"))?.trim();
        if (!name || !validSegment(name)) return;
        const path = [parent, name].filter(Boolean).join("/");
        // A root folder named MASMAPRG.ASM would sit where the next Run writes the file.
        if (!canCreate(path)) {
            setActionError({ title: t("error.reserved"), detail: t("error.reservedGenerated", { name }) });
            return;
        }
        if (path in files || folders.includes(path)) {
            setActionError({ title: t("error.exists"), detail: t("error.existsNamed", { name }) });
            return;
        }
        setFolders((current) => [...new Set([...current, ...parentFolders([`${path}/.folder`]), path])]);
    }, [files, folders, t]);

    const deletePaths = useCallback((paths: string[]) => {
        const removed = (candidate: string) => paths.some((path) =>
            candidate === path || candidate.startsWith(`${path}/`),
        );
        const nextFiles = Object.fromEntries(Object.entries(files).filter(([path]) => !removed(path)));
        const nextFolders = folders.filter((path) => !removed(path));
        setFiles(nextFiles);
        setFolders(nextFolders);
        setLinkSet((current) => paths.reduce(dropFromLinkSet, current));
        if (removed(activeFile)) setActiveFile(fileToOpen(nextFiles, project?.architecture));
    }, [activeFile, files, folders, project?.architecture]);

    // A rename or move takes the last Run's source with it: Run with
    // MASMAPRG.ASM open, and the bands, follow the file to its new path.
    const followRunSource = useCallback((destinations: ReadonlyMap<string, string>) => {
        const follow = (path: string | null) => path === null ? null : destinations.get(path) ?? path;
        setLinkSet((current) => current.map((path) => destinations.get(path) ?? path));
        // Everything the last Run produced per file follows the file.
        setMacroReports((reports) => Object.fromEntries(
            Object.entries(reports).map(([path, report]) => [destinations.get(path) ?? path, report]),
        ));
        setLinkReport((report) => report && {
            ...report,
            objects: report.objects.map((object) => ({ ...object, source: destinations.get(object.source) ?? object.source })),
        });
        setExecutingFile(follow);
        setLinkerLine((line) => line && { ...line, file: destinations.get(line.file) ?? line.file });
        const renamed = renamedSinceRun.current;
        for (const [loaded, current] of renamed) {
            const next = destinations.get(current);
            if (next) renamed.set(loaded, next);
        }
        for (const [source, destination] of destinations) if (!renamed.has(source)) renamed.set(source, destination);
        setExecutionSourceFile(follow);
        setMacroView((view) => {
            const sourceFile = follow(view.sourceFile);
            return sourceFile === view.sourceFile ? view : { ...view, sourceFile };
        });
    }, []);

    const renamePath = useCallback((path: string, name: string) => {
        if (!validSegment(name) || !canRename(path)) return;
        const isFolder = folders.includes(path) || Object.keys(files).some((file) => file.startsWith(`${path}/`));
        const destination = [...path.split("/").slice(0, -1), name].filter(Boolean).join("/");
        const sourcePaths = isFolder
            ? [...Object.keys(files).filter((file) => file.startsWith(`${path}/`)), ...folders.filter((folder) => folder === path || folder.startsWith(`${path}/`))]
            : [path];
        const remap = (candidate: string) => candidate === path ? destination : `${destination}${candidate.slice(path.length)}`;
        const moving = new Set(sourcePaths);
        const destinationPaths = sourcePaths.map(remap);
        if (destinationPaths.some((candidate) => !canCreate(candidate))) {
            setActionError({ title: t("error.reserved"), detail: t("error.reservedOutput", { name }) });
            return;
        }
        if (destinationPaths.some((candidate) => (candidate in files && !moving.has(candidate)) || (folders.includes(candidate) && !moving.has(candidate)))) {
            setActionError({ title: t("error.exists"), detail: t("error.existsHere") });
            return;
        }
        const nextFiles = Object.fromEntries(Object.entries(files).map(([file, content]) => [
            isFolder && file.startsWith(`${path}/`) ? remap(file) : file === path ? destination : file,
            content,
        ]));
        const nextFolders = folders.map((folder) =>
            folder === path || folder.startsWith(`${path}/`) ? remap(folder) : folder,
        );
        setFiles(nextFiles);
        setFolders([...new Set([...nextFolders, ...parentFolders(Object.keys(nextFiles))])]);
        if (activeFile === path || activeFile.startsWith(`${path}/`)) setActiveFile(remap(activeFile));
        followRunSource(new Map(sourcePaths.map((source, index) => [source, destinationPaths[index]])));
    }, [activeFile, files, folders, followRunSource, t]);

    const movePaths = useCallback((paths: string[], targetFolder: string) => {
        const isFolder = (path: string) => folders.includes(path) || Object.keys(files).some((file) => file.startsWith(`${path}/`));
        const movingFiles = new Set<string>();
        const movingFolders = new Set<string>();
        const destinations = new Map<string, string>();

        for (const source of paths) {
            if (!canMove(source)) return;
            if (!source || (targetFolder && (targetFolder === source || targetFolder.startsWith(`${source}/`)))) return;
            const name = source.split("/").at(-1)!;
            const destination = [targetFolder, name].filter(Boolean).join("/");
            if (destination === source) continue;
            const folder = isFolder(source);
            const sourceFiles = folder ? Object.keys(files).filter((file) => file.startsWith(`${source}/`)) : [source];
            const sourceFolders = folder ? folders.filter((item) => item === source || item.startsWith(`${source}/`)) : [];
            for (const item of sourceFiles) {
                movingFiles.add(item);
                destinations.set(item, folder ? `${destination}${item.slice(source.length)}` : destination);
            }
            for (const item of sourceFolders) {
                movingFolders.add(item);
                destinations.set(item, item === source ? destination : `${destination}${item.slice(source.length)}`);
            }
            if (folder) movingFolders.add(source);
        }

        const destinationValues = [...destinations.values()];
        if (destinationValues.some((destination) => !canCreate(destination))) {
            setActionError({ title: t("error.cannotMove"), detail: t("error.moveReserved") });
            return;
        }
        if (new Set(destinationValues).size !== destinationValues.length || destinationValues.some((destination) =>
            (destination in files && !movingFiles.has(destination)) ||
            (folders.includes(destination) && !movingFolders.has(destination)),
        )) {
            setActionError({ title: t("error.cannotMove"), detail: t("error.moveExists") });
            return;
        }

        const nextFiles = Object.fromEntries(Object.entries(files).map(([path, content]) => [destinations.get(path) ?? path, content]));
        const nextFolders = [...new Set([
            ...folders.map((path) => destinations.get(path) ?? path),
            ...parentFolders(Object.keys(nextFiles)),
            ...(targetFolder ? [targetFolder] : []),
        ])];
        setFiles(nextFiles);
        setFolders(nextFolders);
        const newActivePath = destinations.get(activeFile);
        if (newActivePath) setActiveFile(newActivePath);
        followRunSource(destinations);
    }, [activeFile, files, folders, followRunSource, t]);

    // --------------------------------------------------------
    // Simulator actions
    // --------------------------------------------------------

    // Stops a continuous run and waits until no request of it is out, so what the next
    // command shows is not overwritten by a batch that arrives later.
    const stopRun = useCallback(async () => {
        // Run, Reset and Clear also end a wait for input: that program is gone or rewound.
        setWaitingInput(false);
        promptAfterRunRef.current = false;
        await runLoopRef.current?.pause();
    }, []);

    // Tells the backend where the breakpoints are, once a program is loaded (it resolves them to
    // addresses itself, and again after every load).
    const sendBreakpoints = useCallback(async (list: Breakpoint[], reports: Record<string, MacroReport>) => {
        if (!programLoadedRef.current) return;
        try {
            await simulator.setBreakpoints(breakpointSpecs(list, reports));
        } catch (error) {
            reportCommandError(error);
        }
    }, [reportCommandError, simulator]);

    const changeBreakpoints = useCallback((next: Breakpoint[]) => {
        setBreakpoints(next);
        writeBreakpoints(project?.id ?? projectId, next);
        void sendBreakpoints(next, macroReports);
    }, [macroReports, project, projectId, sendBreakpoints]);

    const toggleBreakpointAt = useCallback((line: number) => {
        changeBreakpoints(toggleBreakpoint(breakpoints, { file: activeFile, line }));
    }, [activeFile, breakpoints, changeBreakpoints]);

    const clearBreakpoints = useCallback(() => changeBreakpoints([]), [changeBreakpoints]);

    // The interval timer's time base lives in the CPU; it is sent once a program is loaded.
    const sendTimerBase = useCallback(async (instructions: number) => {
        if (!programLoadedRef.current) return;
        try {
            await simulator.timerBase(instructions);
        } catch (error) {
            reportCommandError(error);
        }
    }, [reportCommandError, simulator]);

    const changeSpeed = useCallback((next: Speed) => {
        setSpeed(next);
        writeSpeed(project?.id ?? projectId, next);
    }, [project, projectId]);
    const changeTimerBase = useCallback((instructions: number) => {
        setTimerBase(instructions);
        writeTimerBase(project?.id ?? projectId, instructions);
        void sendTimerBase(instructions);
    }, [project, projectId, sendTimerBase]);

    const run = useCallback(async () => {
        await stopRun();
        const linked = filesToLink(files, linkSet, activeFile, executionSourceFile, project?.architecture);
        const startFile = linked[0] ?? "";
        try {
            if (!startFile) {
                setActionError({ title: t("error.noSource"), detail: t("error.noSourceDetail") });
                return;
            }
            if (loadAddress === null) {
                setActionError({ title: t("top.loadAddressInvalid"), detail: t("top.loadAddressHint") });
                return;
            }
            const single = linked.length === 1 && loadAddress === 0;
            setLinkerLine(null);
            renamedSinceRun.current = new Map();
            consoleHandleRef.current?.log(single
                ? t("term.assembling", { file: startFile })
                : t("term.linking", { files: linked.join(", "), address: `0x${loadAddress.toString(16).toUpperCase()}` }), "info");
            setActiveFile(startFile);
            setExecutionSourceFile(startFile);
            setExecutingLine(null);
            setExecutingAddress(null);
            writeProjectState(project?.id ?? projectId, { files, folders });

            if (!project) throw new Error("No project is loaded.");
            const sessionId = await syncProjectToSession({ ...project, files });
            await simulator.loadProject(sessionId, project.id);

            const source = files[startFile] ?? "";
            const startDocumentUri = project
                ? languageDocumentUri(project.id, startFile)
                : undefined;
            if (languageClient && startDocumentUri) {
                try {
                    await languageClient.saveDocument(startDocumentUri, source);
                } catch (languageError) {
                    console.warn("Assembler language service save sync failed:", languageError);
                }
            }

            // One file at address 0 is the load Run always sent; anything else links.
            const steps = single ? await simulator.loadFile(startFile) : await simulator.loadFiles(linked, loadAddress, relocateInLinker);

            const report = macroReportForFile(steps, startFile);
            setMacroReport(report);
            setMacroReports(macroReportsBySource(steps, startFile));
            setLinkReport(linkReportFromEvents(steps));
            setMacroView(macroViewForRun(report, startFile));
            setFiles((current) => applyMacroReport(current, report));

            setSymbols(symbolsFromEvents(steps));
            setLiterals(literalsFromEvents(steps));
            applyExecutionEvents(steps);
            consoleHandleRef.current?.writeEvents(steps);
            consoleHandleRef.current?.log(t("term.loaded", { file: startFile }), "success");
            programLoaded();
            // A data preset marked "load at Run" is written into memory before anything runs.
            const loadData = ppuConfig && ppuHardware ? readPpuData(ppuConfig.data) : null;
            if (loadData?.loadAtRun && ppuHardware) {
                applyExecutionEvents(await simulator.poke(ppuHardware.patterns, loadData.patterns), false);
                applyExecutionEvents(await simulator.poke(ppuHardware.palettes, loadData.palettes), false);
            }

            // The backend resolves the breakpoints against what this Run loaded.
            programLoadedRef.current = true;
            await sendBreakpoints(breakpoints, macroReportsBySource(steps, startFile));
            // A load starts the CPU again: tell it the timer's time base too.
            await sendTimerBase(timerBase);
        } catch (error) {
            programLoadedRef.current = false;
            // The previous program's symbols no longer describe what is loaded.
            setSymbols(null);
            setLiterals(null);
            // A failure after the macro processor ran still carries its report;
            // one before it leaves no report to show.
            const failedEvents = error instanceof SimulatorCommandError && error.events ? error.events : [];
            const report = failedEvents.length > 0 ? macroReportForFile(failedEvents, startFile) : null;
            setMacroReport(report);
            // What was built before the failure, and nothing from the previous Run.
            setMacroReports(macroReportsBySource(failedEvents, startFile));
            setLinkReport(linkReportFromEvents(failedEvents));
            setMacroView(macroViewForRun(report, startFile));
            if (report) setFiles((current) => applyMacroReport(current, report));
            reportCommandError(error);
            console.error("Run failed:", error);
        }
    }, [activeFile, applyExecutionEvents, breakpoints, executionSourceFile, files, folders, languageClient, linkSet, loadAddress, project, ppuConfig, ppuHardware, projectId, programLoaded, relocateInLinker, reportCommandError, sendBreakpoints, sendTimerBase, simulator, stopRun, t, timerBase]);

    // After a step or a reset, open the file the next instruction is in (a linked program
    // spans files). MASMAPRG.ASM of the Run's own file stays open when execution is there.
    const followExecution = useCallback((events: ExecutionEvent[]) => {
        const fetched = events.findLast((event) => event.type === "InstructionFetched");
        const loaded = fetched?.type === "InstructionFetched" ? fetched.source_file : undefined;
        const file = loaded ? renamedSinceRun.current.get(loaded) ?? loaded : undefined;
        if (!file || file === activeFile || !(file in files)) return;
        if (isGeneratedFile(activeFile) && file === executionSourceFile) return;
        setActiveFile(file);
    }, [activeFile, executionSourceFile, files]);

    const RUN_FLUSH_MS = 100;
    /** Everything buffered so far into the page's state; a stop calls it so the views end exact. */
    const flushRunEvents = useCallback(() => {
        if (runFlushTimerRef.current) clearTimeout(runFlushTimerRef.current);
        runFlushTimerRef.current = null;
        const events = pendingRunEventsRef.current;
        if (events.length === 0) return;
        pendingRunEventsRef.current = [];
        applyExecutionEvents(events, false, true);
        followExecution(events);
    }, [applyExecutionEvents, followExecution]);
    /** The events of a continuous run: at once when it is slow enough to watch, else buffered (see liveMemory). */
    const applyRunEvents = useCallback((events: ExecutionEvent[]) => {
        if (!isLean(speedRef.current)) {
            flushRunEvents();
            applyExecutionEvents(events, false, true);
            followExecution(events);
            return;
        }
        applyLive(events);
        pendingRunEventsRef.current.push(...events);
        if (runFlushTimerRef.current === null) runFlushTimerRef.current = setTimeout(() => flushRunEventsRef.current(), RUN_FLUSH_MS);
    }, [applyExecutionEvents, applyLive, flushRunEvents, followExecution]);
    useEffect(() => {
        flushRunEventsRef.current = flushRunEvents;
        applyRunEventsRef.current = applyRunEvents;
    });

    const step = useCallback(async () => {
        if (runLoopRef.current?.running) return;
        // Nothing loaded: the CPU would run through empty memory until it fell off its end.
        if (executionSourceFile === null) {
            consoleHandleRef.current?.log(t("top.runFirst"), "warning");
            return;
        }
        consoleHandleRef.current?.log(t("term.stepping"), "info");
        try {
            const steps = await simulator.step();
            applyExecutionEvents(steps);
            followExecution(steps);
            consoleHandleRef.current?.writeEvents(steps);
            if (steps.some((event) => event.type === "InputRequested")) {
                // The user steps on once the line is sent; nothing resumes by itself.
                resumeAfterInputRef.current = false;
                setWaitingInput(true);
                consoleHandleRef.current?.log(t("term.waitingInput"), "warning");
            }
        } catch (error) {
            reportCommandError(error);
        }
    }, [applyExecutionEvents, executionSourceFile, followExecution, reportCommandError, simulator, t]);

    // Continue: runs the program at the speed of the panel until it stops.
    const continueRun = useCallback(() => {
        if (executionSourceFile === null && !runLoopRef.current?.running) {
            consoleHandleRef.current?.log(t("top.runFirst"), "warning");
            return;
        }
        if (!runLoopRef.current) {
            runLoopRef.current = createRunLoop({
                step: (count, lean) => simulator.step(count, lean),
                speed: () => speedRef.current,
                apply: (events) => runHandlersRef.current.apply(events),
                onStop: (reason, error) => runHandlersRef.current.onStop(reason, error),
                beforeBatch: clockTick,
                frame: (callback) => requestAnimationFrame(callback),
                cancelFrame: (id) => cancelAnimationFrame(id),
            });
        }
        if (runLoopRef.current.running) return;
        setRunning(true);
        runLoopRef.current.start();
    }, [clockTick, executionSourceFile, simulator, t]);

    const pauseRun = useCallback(() => {
        void runLoopRef.current?.pause();
    }, []);

    const toggleRun = useCallback(() => {
        if (running) pauseRun();
        else continueRun();
    }, [continueRun, pauseRun, running]);

    // While running the terminal shows only the program's output and why it stopped,
    // never the trace of each instruction.
    useEffect(() => {
        runHandlersRef.current = {
            apply: (events) => {
                applyRunEvents(events);
                // Program output, the interrupts it takes and the CPU idling: never the per-instruction trace.
                const output = events.filter((event) =>
                    event.type === "DeviceWrite" || event.type === "InterruptTaken" || event.type === "CpuIdle");
                if (output.length > 0) consoleHandleRef.current?.writeEvents(output);

                // Where it stopped: the last fetch is the preview of the instruction not yet run,
                // mapped to the source line like the editor highlight.
                const hit = events.find((event) => event.type === "BreakpointHit");
                if (hit?.type === "BreakpointHit") {
                    const fetched = events.findLast((event) => event.type === "InstructionFetched");
                    const loaded = fetched?.type === "InstructionFetched" ? fetched.source_file : undefined;
                    const file = loaded ? renamedSinceRun.current.get(loaded) ?? loaded : executionSourceFile;
                    const report = file ? macroReports[file] : undefined;
                    let line = fetched?.type === "InstructionFetched" ? fetched.source_line : undefined;
                    if (line !== undefined && report?.hasMacros) line = sourceLineForOutput(report, line) ?? line;
                    breakpointStopRef.current = t("term.breakpointHit", {
                        address: hit.address.toString(16).toUpperCase().padStart(6, "0"),
                        where: file && line !== undefined ? `${file}:${line}` : "?",
                    });
                }
            },
            onStop: (reason, error) => {
                flushRunEvents();
                setRunning(false);
                const log = consoleHandleRef.current?.log;
                if (reason === "input") {
                    resumeAfterInputRef.current = true;
                    setWaitingInput(true);
                    log?.(t("term.waitingInput"), "warning");
                    return;
                }
                if (promptAfterRunRef.current) {
                    promptAfterRunRef.current = false;
                    // After the stop line that follows (the error line goes through reportCommandError).
                    queueMicrotask(() => consoleHandleRef.current?.prompt());
                }
                switch (reason) {
                    case "halted":
                        log?.(t("term.halted"), "success");
                        break;
                    case "paused":
                        log?.(t("term.paused"), "warning");
                        break;
                    case "limit":
                        log?.(t("term.autoPaused", { count: String(AUTO_PAUSE_AFTER) }), "warning");
                        break;
                    case "breakpoint":
                        log?.(breakpointStopRef.current ?? "Breakpoint", "warning");
                        breakpointStopRef.current = null;
                        break;
                    case "error":
                        // The CPU idles and nothing can wake it: a message in the user's language, no dialog.
                        if (error instanceof Error && /CPU idle with I\/O interrupts masked/.test(error.message)) {
                            log?.(t("term.idleMasked"), "error");
                        } else {
                            reportCommandError(error);
                        }
                        break;
                }
            },
        };
    }, [applyRunEvents, executionSourceFile, flushRunEvents, macroReports, reportCommandError, t]);

    useEffect(() => () => runLoopRef.current?.dispose(), []);
    // The line typed for the program (device F1). It is sent as typed; the simulator rejects
    // what is not Latin-1, and then the program still waits.
    const submitInput = useCallback(async (line: string) => {
        setWaitingInput(false);
        try {
            const events = await simulator.input(line);
            if (events.length > 0) applyExecutionEvents(events, false, true);
        } catch (error) {
            setWaitingInput(true);
            if (error instanceof SimulatorCommandError) {
                consoleHandleRef.current?.log(error.problem.detail || error.message, "error");
            } else {
                reportCommandError(error);
            }
            return;
        }
        if (resumeAfterInputRef.current) {
            promptAfterRunRef.current = true;
            continueRun();
        } else {
            consoleHandleRef.current?.prompt();
        }
    }, [applyExecutionEvents, continueRun, reportCommandError, simulator]);

    // Undoes the last executed instruction; the backend refuses when there is none.
    const stepBack = useCallback(async () => {
        if (runLoopRef.current?.running) return;
        consoleHandleRef.current?.log(t("term.steppingBack"), "info");
        try {
            const events = await simulator.stepBack();
            // The undone instruction may have been the one waiting for input.
            setWaitingInput(false);
            applyExecutionEvents(events);
            followExecution(events);
            consoleHandleRef.current?.writeEvents(events);
        } catch (error) {
            reportCommandError(error);
        }
    }, [applyExecutionEvents, followExecution, reportCommandError, simulator, t]);

    const reset = useCallback(async () => {
        await stopRun();
        if (instructionTimerRef.current) clearTimeout(instructionTimerRef.current);
        setConsumedMemory([]);
        consoleHandleRef.current?.log(t("term.resetting"), "warning");
        setStepBackDepth(0);
        try {
            const steps = await simulator.reset();
            applyExecutionEvents(steps, false);
            followExecution(steps);
            consoleHandleRef.current?.writeEvents(steps);
        } catch (error) {
            reportCommandError(error);
        }
    }, [applyExecutionEvents, followExecution, reportCommandError, simulator, stopRun, t]);

    const clearMachine = useCallback(async () => {
        if (!window.confirm(t("top.clearConfirm"))) return;
        await stopRun();
        if (instructionTimerRef.current) clearTimeout(instructionTimerRef.current);
        setConsumedMemory([]);
        consoleHandleRef.current?.log(t("term.clearing"), "warning");
        setStepBackDepth(0);
        programLoadedRef.current = false;
        try {
            const events = await simulator.clear();
            applyExecutionEvents(events, false);
            consoleHandleRef.current?.writeEvents(events);
            setSymbols(null);
            setLiterals(null);
            setMacroReport(null);
            setMacroReports({});
            setLinkReport(null);
            setMacroView(NO_MACRO_VIEW);
            setExecutionSourceFile(null);
        } catch (error) {
            reportCommandError(error);
        }
    }, [applyExecutionEvents, reportCommandError, simulator, stopRun, t]);

    // --------------------------------------------------------
    // Console command handling
    // --------------------------------------------------------

    const handleConsoleCommand = useCallback(
        (command: string, handle: ConsoleHandle) => {
            // input <text>: a line for the program (device F1), at any time. An interrupt-driven program
            // is not waiting in an RD, so the "F1 ›" prompt never asks for it; the line signals channel F.
            if (/^input(\s|$)/.test(command)) {
                const text = command.slice("input".length).replace(/^ /, "");
                void (async () => {
                    try {
                        const events = await simulator.input(text);
                        if (events.length > 0) applyExecutionEvents(events, false, true);
                    } catch (error) {
                        if (error instanceof SimulatorCommandError) handle.log(error.problem.detail || error.message, "error");
                        else reportCommandError(error);
                    }
                })();
                return;
            }

            // interrupt <hex device>: a device signals the CPU, as the console and the tools will.
            if (/^interrupt(\s|$)/.test(command)) {
                const device = command.slice("interrupt".length).trim();
                if (!/^[0-9a-fA-F]{1,2}$/.test(device)) {
                    handle.log(t("term.interruptUsage"), "error");
                    return;
                }
                const number = Number.parseInt(device, 16);
                void (async () => {
                    try {
                        const answer = await simulator.interrupt(number);
                        applyExecutionEvents(answer.events, false, true);
                        handle.log(t("term.interruptRaised", {
                            channel: (number >> 4).toString(16).toUpperCase(),
                            pending: answer.pending.toString(16).toUpperCase().padStart(6, "0"),
                        }), "info");
                    } catch (error) {
                        reportCommandError(error);
                    }
                })();
                return;
            }

            switch (command) {
                case "help":
                    handle.log(t("term.commands"), "success");
                    handle.write(
                        [
                            ["run", t("term.helpRun")],
                            ["step", t("term.helpStep")],
                            ["back", t("term.helpBack")],
                            ["continue", t("term.helpContinue")],
                            ["pause", t("term.helpPause")],
                            ["input <text>", t("term.helpInput")],
                            ["interrupt <dev>", t("term.helpInterrupt")],
                            ["reset", t("term.helpReset")],
                            ["clear machine", t("term.helpClearMachine")],
                            ["clear", t("term.helpClear")],
                            ["help", t("term.helpHelp")],
                        ].map(([command, help]) => `  \x1b[38;5;117m${command.padEnd(15)}\x1b[0m${help}\r\n`).join(""),
                    );
                    break;

                case "clear":
                    handle.clear();
                    break;

                case "run":
                    run();
                    break;

                case "step":
                    if (running) handle.log(t("term.running"), "warning");
                    else step();
                    break;

                case "back":
                    if (running) handle.log(t("term.running"), "warning");
                    else stepBack();
                    break;

                case "continue":
                    continueRun();
                    break;

                case "pause":
                    pauseRun();
                    break;

                case "reset":
                    reset();
                    break;

                case "clear machine":
                    clearMachine();
                    break;

                default:
                    handle.log(t("term.unknown", { command }), "error");
                    break;
            }
        },
        [run, step, stepBack, reset, clearMachine, continueRun, pauseRun, running, simulator, applyExecutionEvents, reportCommandError, t],
    );

    // --------------------------------------------------------
    // Command palette shortcut
    // --------------------------------------------------------

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            const key = event.key.toLowerCase();
            const commandKey = event.ctrlKey || event.metaKey;

            if (event.key === "F5" || event.key === "F7" || event.key === "F8" || event.key === "F10") {
                event.preventDefault();
                if (event.key === "F5") run();
                else if (event.key === "F7") { if (canStepBack) stepBack(); }
                else if (event.key === "F8") toggleRun();
                else step();
                return;
            }

            if (event.key === "F2") {
                event.preventDefault();
                if (activeFile && canRename(activeFile)) {
                    const currentName = activeFile.split("/").at(-1) ?? activeFile;
                    const nextName = window.prompt(t("editor.renameFilePrompt"), currentName)?.trim();
                    if (nextName && nextName !== currentName) renamePath(activeFile, nextName);
                }
                return;
            }

            if (commandKey && event.shiftKey && key === "n") {
                event.preventDefault();
                const parent = activeFile.split("/").slice(0, -1).join("/");
                createFolder(parent);
                return;
            }

            if (commandKey && !event.shiftKey && key === "n") {
                event.preventDefault();
                const parent = activeFile.split("/").slice(0, -1).join("/");
                createFile(parent);
                return;
            }

            if (
                event.ctrlKey &&
                event.shiftKey &&
                key === "p"
            ) {
                event.preventDefault();
                setCommandPaletteOpen((current) => !current);
            }

            if (event.key === "Escape") {
                setCommandPaletteOpen(false);
                setFinder(null);
            }
        };

        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [activeFile, canStepBack, createFile, createFolder, renamePath, run, step, stepBack, toggleRun, t]);

    // --------------------------------------------------------
    // Loading / error states
    // --------------------------------------------------------

    if (loading) {
        return (
            <div
                className="
                    h-screen
                    w-screen
                    bg-zinc-950
                    text-zinc-400
                    flex
                    items-center
                    justify-center
                    text-sm
                "
            >
                {t("editor.loading")}
            </div>
        );
    }

    if (error || !project) {
        return (
            <div className="flex h-screen w-screen items-center justify-center bg-zinc-950 px-6 text-sm text-zinc-400">
                <div className="text-center">
                    <p>{error ?? t("editor.notFound")}</p>
                    <Link href="/" className="mt-3 inline-block text-blue-300 hover:text-blue-200">{t("top.back")}</Link>
                </div>
                {error && <ErrorModal title={t("editor.openFailed")} detail={error} onClose={() => setError(null)} />}
            </div>
        );
    }

    return (
        <div
            className="
                h-screen
                w-screen
                bg-zinc-950
                text-zinc-200
                flex
                flex-col
                overflow-hidden
            "
        >
            <TopBar
                title={project.name}
                runLabel={linkedCount === 0 ? t("top.run") : linkedCount === 1 ? t("top.runFile") : t("top.runFiles", { count: linkedCount })}
                loadAddress={loadAddressText}
                loadAddressInvalid={loadAddress === null}
                onLoadAddressChange={setLoadAddressText}
                linkVariant={relocateInLinker ? "linker-relocator" : "linker"}
                onLinkVariantChange={(variant) => setRelocateInLinker(variant === "linker-relocator")}
                onRun={run}
                onStepBack={stepBack}
                canStepBack={canStepBack}
                onStep={step}
                running={running}
                canExecute={executionSourceFile !== null}
                onContinue={continueRun}
                onPause={pauseRun}
                onReset={reset}
                onClear={clearMachine}
                onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            />

            <main className="flex-1 min-h-0">
                <Group orientation="horizontal" className="h-full">
                    <Panel defaultSize="18%" minSize="12%" maxSize="35%" inert={maximized}>
                        <FileExplorer
                            tree={fileTree}
                            activeFile={activeFile}
                            onSelectFile={selectFile}
                            onCreateFile={createFile}
                            onCreateFolder={createFolder}
                            onDelete={deletePaths}
                            onRename={renamePath}
                            onMove={movePaths}
                            onToggleLink={toggleLink}
                        />
                    </Panel>

                    <Separator
                        aria-label={t("resize.explorer")}
                        className="w-1 bg-zinc-900 hover:bg-blue-500 transition-colors"
                    />

                    <Panel>
                        <Group orientation="vertical" className="h-full">
                            <Panel defaultSize="75%" minSize="30%" inert={maximized}>
                                <Group orientation="horizontal" className="h-full">
                                    <Panel id="active-editor" minSize="20%">
                                        <CodeEditor
                                            key={activeDocumentUri ?? activeFile}
                                            path={activeFile}
                                            value={activeContent}
                                            language={activeLanguage}
                                            executingLine={activeDecorations.executingLine}
                                            executingAddress={executingAddress}
                                            bands={activeDecorations.bands}
                                            breakpointLines={activeBreakpointLines}
                                            onToggleBreakpoint={canToggleBreakpoint ? toggleBreakpointAt : undefined}
                                            secondaryLine={activeDecorations.secondaryLine ?? (linkerLine?.file === activeFile ? linkerLine.line : null)}
                                            selectedLines={activeDecorations.selectedLines}
                                            onBandClick={macroOutput ? bandReveal.showOutputBand : undefined}
                                            onMount={bandReveal.trackSource}
                                            headerActions={paneTabs.length > 0 ? (
                                                <button
                                                    type="button"
                                                    aria-expanded={showMacroOutput}
                                                    onClick={() => setShowMacroOutput((shown) => !shown)}
                                                    className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400"
                                                >
                                                    {showMacroOutput ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                                                    {t(showMacroOutput ? "editor.hideOutput" : "editor.showOutput", {
                                                        file: paneTabs[0]?.id === "macro" ? MACRO_OUTPUT_FILE : t("editor.generatedFiles"),
                                                    })}
                                                </button>
                                            ) : undefined}
                                            documentUri={activeLanguage === "sicxe" ? activeDocumentUri : undefined}
                                            languageClient={activeLanguage === "sicxe" ? languageClient : null}
                                            onChange={updateFile}
                                            readOnly={isGeneratedFile(activeFile)}
                                        />
                                    </Panel>

                                    {paneShown && (
                                        <>
                                            <Separator aria-label={t("resize.output")} className="w-1 bg-zinc-900 hover:bg-blue-500 transition-colors" />

                                            <Panel id="macro-output-editor" defaultSize="50%" minSize="20%">
                                                <Tabs
                                                    label={t("editor.generatedPane")}
                                                    selectedId={generatedTab}
                                                    onSelect={(id) => setGeneratedTab(id as GeneratedTabId)}
                                                    tabs={paneTabs.map((tab) => ({
                                                        id: tab.id,
                                                        label: tab.label,
                                                        content: tab.id === "macro" ? (
                                                                <CodeEditor
                                                                    key="macro-output"
                                                                    path={MACRO_OUTPUT_FILE}
                                                                    value={tab.text}
                                                                    language="sicxe"
                                                                    executingLine={canShowMacroOutput ? outputDecorations.executingLine : null}
                                                                    executingAddress={executingAddress}
                                                                    bands={canShowMacroOutput ? outputDecorations.bands : []}
                                                                    selectedLines={canShowMacroOutput ? outputDecorations.selectedLines : null}
                                                                    onBandClick={activeDecorations.bands.length > 0 ? bandReveal.showSourceBand : undefined}
                                                                    onMount={(instance, monaco) => {
                                                                        bandReveal.trackOutput(instance, monaco);
                                                                        setRevealTick((count) => count + 1); // runs a reveal that waited for this editor
                                                                    }}
                                                                    documentUri={languageDocumentUri(project.id, MACRO_OUTPUT_FILE)}
                                                                    languageClient={languageClient}
                                                                    onChange={() => {}}
                                                                    readOnly
                                                                />
                                                        ) : (
                                                            <CodeEditor
                                                                key={`generated-${tab.id}`}
                                                                path={tab.label}
                                                                value={tab.text}
                                                                language={OBJECT_LANGUAGE_ID}
                                                                bands={tab.id === "out" ? outBands : undefined}
                                                                onBandClick={tab.id === "out" && outBands.length > 0 ? openLinkedSection : undefined}
                                                                onChange={() => {}}
                                                                readOnly
                                                            />
                                                        ),
                                                    }))}
                                                />
                                            </Panel>
                                        </>
                                    )}
                                </Group>
                            </Panel>

                            <Separator
                                aria-label={t("resize.terminal")}
                                className="h-1 bg-zinc-900 hover:bg-blue-500 transition-colors"
                            />

                            <Panel defaultSize="25%" minSize="10%" maxSize="60%">
                                {/* Maximised: lifted over the area below the top bar (h-12), nothing re-parented. */}
                                <div className={maximized ? "fixed inset-x-0 bottom-0 top-12 z-40 bg-zinc-950" : "h-full"}>
                                    <BottomPanel
                                        maximized={maximized}
                                        onToggleMaximized={() => setFullScreen(!maximized)}
                                        onSelectedChange={setBottomTab}
                                        screen={ppuHardware ? <ScreenView memory={memory} hardware={ppuHardware} revision={ppuRevision} live={screenLive} /> : undefined}
                                        terminal={
                                            <Console
                                                onCommand={handleConsoleCommand}
                                                handleRef={consoleHandleRef}
                                                inputPrompt={waitingInput ? t("term.inputPrompt") : null}
                                                onInput={submitInput}
                                            />
                                        }
                                    />
                                </div>
                            </Panel>
                        </Group>
                    </Panel>

                    <Separator
                        aria-label={t("resize.machine")}
                        className="w-1 bg-zinc-900 hover:bg-blue-500 transition-colors"
                    />

                    <Panel defaultSize="30%" minSize="20%" maxSize="70%" inert={maximized}>
                        <ExecutionView arch={arch} memory={memory} registers={registers} memorySize={arch?.memory.address_space_size} pc={pc} changedMemory={changedMemory} changedRegisters={changedRegisters} changeRevision={changeRevision} consumedMemory={consumedMemory} symbols={symbols} literals={literals} macros={macroReport} onSelectExpansion={selectExpansion} selectedExpansion={selectedExpansion} onSelectLine={selectTraceLine} linked={linkReport} onSelectLinkStep={selectLinkStep} speed={speed} onSpeedChange={changeSpeed} timerBase={timerBase} onTimerBaseChange={changeTimerBase} tools={tools} toolContext={{ simulator, projectId: project.id, tools, interruptsUnavailable: toolDevices.interruptsUnavailable, controllerBytes: toolDevices.controllerBytes, clockStats: toolDevices.clockStats, memory, memorySize: arch?.memory.address_space_size ?? 1 << 20, ppuRevision }} onChangeTool={changeTool} onRemoveTool={removeTool} onAddToolClick={() => setFinder("add")} selectedTab={rightTab} onSelectTab={setRightTab} />
                    </Panel>
                </Group>
            </main>

            <div inert={maximized} className="shrink-0">
                <StatusBar
                    left={project.name}
                    activeFile={activeFile}
                    loadedFile={executionSourceFile}
                    language={project.architecture}
                    notice={padCapture ? t("pad.captureStatus") : null}
                />
            </div>
            <Toast message={padHint ? t(padHint === "on" ? "pad.captureOn" : "pad.captureOff") : escHint ? t("bottom.escHint") : null} />

            <CommandPalette
                open={commandPaletteOpen}
                onOpenChange={setCommandPaletteOpen}
                heading={t("palette.heading")}
                placeholder={t("palette.placeholder")}
                emptyText={t("palette.empty")}
                actions={[
                    { id: "run", label: t("palette.run"), shortcut: "F5", icon: Play, onSelect: run },
                    { id: "clearBreakpoints", label: t("palette.clearBreakpoints"), icon: Trash2, onSelect: clearBreakpoints },
                    { id: "stepBack", label: t("palette.stepBack"), shortcut: "F7", icon: StepBack, onSelect: () => { if (canStepBack) stepBack(); } },
                    { id: "step", label: t("palette.step"), shortcut: "F10", icon: StepForward, onSelect: step },
                    running
                        ? { id: "pause", label: t("palette.pause"), shortcut: "F8", icon: Pause, onSelect: pauseRun }
                        : { id: "continue", label: t("palette.continue"), shortcut: "F8", icon: FastForward, onSelect: continueRun },
                    { id: "reset", label: t("palette.reset"), icon: RotateCcw, onSelect: reset },
                    { id: "clear", label: t("palette.clear"), icon: Eraser, onSelect: clearMachine },
                    { id: "add-tool", label: t("palette.addTool"), icon: Plus, onSelect: () => setFinder("add") },
                    { id: "go-to-tab", label: t("palette.goToTab"), shortcut: "Ctrl+O", icon: LayoutList, onSelect: () => setFinder("tab") },
                    { id: "pad-capture", label: t("palette.padCapture"), shortcut: "Ctrl+Shift+K", icon: Gamepad2, onSelect: togglePadCapture },
                ]}
            />
            <CommandPalette
                open={finder === "add"}
                onOpenChange={(open) => { if (!open) setFinder(null); }}
                heading=""
                actions={[]}
                placeholder={t("tools.addPlaceholder")}
                emptyText={t("tools.none")}
                groups={[{
                    heading: t("tools.addHeading"),
                    actions: toolDefinitions().map((definition) => {
                        const taken = definition.single === true && tools.some((tool) => tool.kind === definition.kind);
                        return {
                            id: definition.kind,
                            label: definition.label(t),
                            icon: definition.icon,
                            disabled: taken,
                            hint: taken ? t("tools.single") : undefined,
                            onSelect: () => addTool(definition.kind),
                        };
                    }),
                }]}
            />
            <CommandPalette
                open={finder === "tab"}
                onOpenChange={(open) => { if (!open) setFinder(null); }}
                heading=""
                actions={[]}
                placeholder={t("tools.goPlaceholder")}
                groups={[{
                    heading: t("tools.goHeading"),
                    actions: rightTabs.map((tab) => ({ id: tab.id, label: tab.label, icon: LayoutList, onSelect: () => setRightTab(tab.id) })),
                }]}
            />
            {actionError && <ErrorModal title={actionError.title} detail={actionError.detail} onClose={() => setActionError(null)} />}
        </div>
    );
}
