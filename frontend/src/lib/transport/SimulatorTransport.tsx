import { Project } from "@/lib/simulator/Project"
import { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { ArchitectureInfo } from "@/lib/simulator/ArchitectureInfo";
import type { BreakpointSpec } from "@/lib/simulator/breakpoints";

export interface LoadProjectResponse {
    project: Project
    arch: ArchitectureInfo
}

export interface SimulatorTransport {
    connect(): Promise<void>;
    disconnect(): void;

    /** Runs `count` instructions (one when omitted); stops early at HALT or an RD that waits for input. */
    step(count?: number, lean?: boolean): Promise<ExecutionEvent[]>;
    /** How many completed instructions the backend lets Step Back undo (SICXE_UNDO_LIMIT). */
    undoLimit(): Promise<number>;
    /** Gives the program one line for device F1 (an empty line is allowed). */
    input(text: string): Promise<ExecutionEvent[]>;
    /** `device attach <dd> latch|clock`, `detach <dd>` or `set <dd> <hh>` (the text after "device "). */
    device(args: string): Promise<unknown>;
    /** `poke <address> <bytes>`: writes bytes into memory; answers the MemoryWrite events. */
    poke(address: number, bytes: number[]): Promise<ExecutionEvent[]>;
    /** Undoes the last executed instruction; the answer holds a StepBack event. */
    stepBack(): Promise<ExecutionEvent[]>;
    /** Replaces the breakpoints; the answer is the resolved addresses, ascending. */
    setBreakpoints(specs: BreakpointSpec[]): Promise<number[]>;
    /** Signals the CPU from a device (hex number): the answer is the pending set and the events that changed it. */
    /** `count` signals at once (a clock's ticks that came due together), 1 to 255. */
    interrupt(device: number, count?: number): Promise<{ pending: number; events: ExecutionEvent[] }>;
    /** The interval timer decreases after this many executed instructions. */
    timerBase(instructions: number): Promise<ExecutionEvent[]>;
    reset(): Promise<ExecutionEvent[]>;
    clear(): Promise<ExecutionEvent[]>;

    architectures(): Promise<string[]>;
    loadProject(sessionId: string, projectId: string): Promise<LoadProjectResponse>;
    loadFile(file: string): Promise<ExecutionEvent[]>;
    /**
     * Links `files` (the ENTRY file first) and loads the program at `loadAddress`. With
     * `relocateInLinker` the linker relocates and the loader is absolute.
     */
    loadFiles(files: string[], loadAddress: number, relocateInLinker?: boolean): Promise<ExecutionEvent[]>;
}

export interface SimulatorProblem {
    type: string;
    status: number;
    title: string;
    detail?: string;
}

export class SimulatorCommandError extends Error {
    constructor(
        readonly problem: SimulatorProblem,
        readonly events: ExecutionEvent[] | null = null,
    ) {
        super(problem.detail || problem.title);
        this.name = "SimulatorCommandError";
    }
}
