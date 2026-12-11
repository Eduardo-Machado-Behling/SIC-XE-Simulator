export type ExecutionEvent =
    | InstructionFetchedEvent
    | InstructionDecodedEvent
    | InstructionExecutedEvent
    | RegisterWriteEvent
    | RegisterReadEvent
    | MemoryReadEvent
    | MemoryWriteEvent
    | MemoryClearedEvent
    | ProgramClearedEvent
    | ProgramAssembledEvent
    | MacrosExpandedEvent
    | ProgramLinkedEvent
    | ProgramHaltedEvent
    | InputRequestedEvent
    | DeviceWriteEvent
    | StepBackEvent
    | BreakpointHitEvent
    | BatchSummaryEvent
    | InterruptTakenEvent
    | CpuIdleEvent;

export type InstructionFormat =
    | "format1"
    | "format2"
    | "format3"
    | "format4";

export type OperandType =
    | "none"
    | "address"
    | "value"
    | "register"
    | "register_register"
    | "register_immediate";

export type InstructionFlag =
    | "none"
    | "privileged"
    | "extended"
    | "floating"
    | "sets_cc";

export interface InstructionDescription {
    id: number;
    mnemonic: string;
    opcode: number;
    formats: number;
    operand_type: number;
    flags: number;
}

export type DecodedOperand =
    | { kind: "value"; value: number }
    | { kind: "float"; bits: number }
    | { kind: "address"; address: number }
    | { kind: "registers"; r1: number; r2: number }
    | { kind: "register_value"; register: number; value: number }
    | { kind: "register"; register: number }
    | { kind: "none" };

export interface InstructionDecodedDetails {
    address: number;
    instruction_bytes: number[];
    instruction_value: number;
    fetched_bytes: number[];
    fetched_value: number;
    format: number;
    length: number;
    displacement: number;
    target_address: number;
    flags: { n: boolean; i: boolean; x: boolean; b: boolean; p: boolean; e: boolean };
    instruction: {
        id: number;
        mnemonic: string;
        opcode: number;
        formats: number;
        operand_type: number;
        instruction_flags: number;
    };
    operand: DecodedOperand;
}

export interface InstructionDecodedEvent {
    type: "InstructionDecoded";
    details: InstructionDecodedDetails;
}

export interface InstructionFetchedEvent {
    type: "InstructionFetched";
    address: number;
    bytes: number[];
    value: number;
    source_line?: number;
    /** The project file of the instruction, when several files were linked. */
    source_file?: string;
    preview?: boolean;
}

/** The program executed HALT. Sent once. */
export interface ProgramHaltedEvent {
    type: "ProgramHalted";
}

/** An RD is waiting for a byte of `device` (F1 is 241) and no input is queued. */
export interface InputRequestedEvent {
    type: "InputRequested";
    device: number;
}

/** A WD sent `byte` to `device` (05 is the output). */
export interface DeviceWriteEvent {
    type: "DeviceWrite";
    device: number;
    byte: number;
}

/** The last instruction was undone: writes are the restored register and memory values. */
export interface StepBackEvent {
    type: "StepBack";
    writes: ExecutionEvent[];
}

/** A batch stopped because the PC reached a breakpoint; the instruction at `address` has not run. */
export interface BreakpointHitEvent {
    type: "BreakpointHit";
    address: number;
}

/**
 * The CPU took an interrupt (class 1 SVC, 2 program, 3 timer, 4 I/O) and now runs the handler at `to`.
 * `icode` is the service number, the program interrupt code or the I/O channel. The register and
 * memory writes of the entry are separate events.
 */
export interface InterruptTakenEvent {
    type: "InterruptTaken";
    class: 1 | 2 | 3 | 4;
    icode: number;
    from: number;
    to: number;
}

/** The status word says IDLE: nothing runs until an I/O interrupt arrives. Sent once per wait. */
export interface CpuIdleEvent {
    type: "CpuIdle";
}

/**
 * What a lean batch adds to the events it stands for: how many instructions it ran, and how many Step Back
 * can still undo (the backend trims its history to that).
 */
export interface BatchSummaryEvent {
    type: "BatchSummary";
    executed: number;
    undoable: number;
}

export interface InstructionExecutedEvent {
    type: "InstructionExecuted";
    instruction: InstructionDescription | null;
}

export interface RegisterWriteEvent {
    type: "RegisterWrite";
    name: string;
    bytes: number[];
    value: number;
    /** What the register held before: absent in the writes a lean batch stands for. */
    old_bytes?: number[];
    old_value?: number;
}

export interface RegisterReadEvent {
    type: "RegisterRead";
    name: string;
    bytes: number[];
    value: number;
}

export interface MemoryWriteEvent {
    type: "MemoryWrite";
    address: number;
    bytes: number[];
    value: number;
    old_bytes?: number[];
    old_value?: number;
}

export interface MemoryReadEvent {
    type: "MemoryRead";
    address: number;
    bytes: number[];
    value: number;
}

// A label and its assembled address (or EQU value).
export interface AssemblySymbol {
    name: string;
    value: number;
    /** The control section and file that define it (stage 4). */
    section?: string;
    file?: string;
}

// A literal in a pool (the LITTAB row): its text, bytes in hex, size and loaded address.
export interface AssemblyLiteral {
    name: string;
    value: string;
    length: number;
    address: number;
    section: string;
    file: string;
}

// Emitted by SICXE::load_file when it assembles a source file (not for hex
// dumps), as {"type":"ProgramAssembled","details":{"symbols":[{"name":string,"value":integer}]}}.
// Extra detail fields are ignored.
export interface ProgramAssembledEvent {
    type: "ProgramAssembled";
    details: {
        symbols: AssemblySymbol[];
        /** The literal table; empty in payloads that predate literals. */
        literals: AssemblyLiteral[];
    };
}

export type MacroLineKind = "verbatim" | "call" | "label" | "expanded";

export type MacroTraceAction =
    | "copy"
    | "define-start"
    | "prototype"
    | "store"
    | "define-end"
    | "call"
    | "read-prototype"
    | "expansion-end"
    | "error";

export interface MacroDiagnostic {
    severity: "error" | "warning";
    line: number;
    column: number;
    length: number;
    message: string;
}

export interface MacroName {
    name: string;
    definition: number;
    line: number;
}

export interface MacroFormal {
    name: string;
    default: string | null;
}

export interface MacroBodyLine {
    text: string;
    // Source line when the definition was written in the source, else null.
    line: number | null;
}

export interface MacroDefinition {
    index: number;
    name: string;
    prototype: string;
    labelFormal: string | null;
    formals: MacroFormal[];
    active: boolean;
    origin: { kind: "source"; line: number } | { kind: "expansion"; serial: number };
    // Prototype first, MCEND last, in display form.
    body: MacroBodyLine[];
}

export interface MacroActual {
    index: number;
    formal: string;
    value: string;
}

export interface MacroExpansion {
    serial: number;
    macro: string;
    definition: number;
    parent: number | null;
    depth: number;
    callLine: number;
    callText: string;
    actuals: MacroActual[];
    // Output (MASMAPRG.ASM) line range of the expansion.
    output: { from: number; to: number };
}

export interface MacroLineOrigin {
    output: number;
    source: number | null;
    kind: MacroLineKind;
    serial: number | null;
}

export interface MacroTraceStep {
    step: number;
    read: { from: "source"; line: number } | { from: "expansion"; serial: number; bodyLine: number };
    // Definition-mode counter before the line was processed.
    d: number;
    // Expansion-mode flag.
    e: boolean;
    depth: number;
    text: string;
    action: MacroTraceAction;
    target: { output: number } | { definition: number; bodyLine: number } | { serial: number } | null;
}

export interface MacroReport {
    file: "MASMAPRG.ASM";
    ok: boolean;
    hasMacros: boolean;
    text: string;
    diagnostics: MacroDiagnostic[];
    names: MacroName[];
    definitions: MacroDefinition[];
    expansions: MacroExpansion[];
    lineMap: MacroLineOrigin[];
    trace: { truncated: boolean; steps: MacroTraceStep[] };
    /** The project file the report belongs to (one report per linked file). */
    source?: string;
}

// Emitted by SICXE::load_file before assembling, on success and on failure.
export interface MacrosExpandedEvent {
    type: "MacrosExpanded";
    details: MacroReport;
}

// One step of the linker (pass 1 and 2) or of the relocating loader.
export interface LinkerTraceStep {
    pass: "1" | "2" | "load";
    text: string;
    file: string;
    line: number;
    address: number;
    before: number;
    after: number;
    symbol: string;
}

export interface EstabRow {
    section: string;
    /** Empty on a control-section row. */
    symbol: string;
    /** Relative to the start of the linked program. */
    address: number;
    length: number;
    file: string;
}

export interface LinkReport {
    loadAddress: number;
    /**
     * "linker": the loader relocates (ESTAB addresses are relative to 0).
     * "linker-relocator": the linker relocated (ESTAB addresses are already absolute).
     */
    mode: "linker" | "linker-relocator";
    estab: EstabRow[];
    /** Each file's object program, as readable .obj text. */
    objects: { source: string; text: string }[];
    /** The linked program as .out text, with one band per control section. */
    out: { name: string; text: string; bands: { firstLine: number; lastLine: number; label: string }[] };
    trace: LinkerTraceStep[];
}

// Emitted by SICXE::load_files after the MacrosExpanded events, on success and on failure.
export interface ProgramLinkedEvent {
    type: "ProgramLinked";
    details: LinkReport;
}

export interface MemoryClearedEvent {
    type: "MemoryCleared";
}

export interface ProgramClearedEvent {
    type: "ProgramCleared";
}

function byteArray(value: unknown, field: string): number[] {
    if (!Array.isArray(value) || value.some((byte) =>
        typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255
    )) {
        throw new TypeError(`Invalid byte array in execution event field '${field}'`);
    }

    return value;
}

function symbolArray(value: unknown): AssemblySymbol[] {
    if (!Array.isArray(value) || value.some((symbol) =>
        symbol === null ||
        typeof symbol !== "object" ||
        typeof symbol.name !== "string" ||
        typeof symbol.value !== "number" ||
        !Number.isInteger(symbol.value)
    )) {
        throw new TypeError("Invalid symbol table in ProgramAssembled event");
    }

    return value.map((symbol) => ({
        name: symbol.name,
        value: symbol.value,
        ...(typeof symbol.section === "string" ? { section: symbol.section } : {}),
        ...(typeof symbol.file === "string" ? { file: symbol.file } : {}),
    }));
}

// Rows of the wrong shape are dropped: the literal table is informative, never worth a failed load.
function literalArray(value: unknown): AssemblyLiteral[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((row) => {
        if (row === null || typeof row !== "object") return [];
        const { name, value: bytes, length, address, section, file } = row as Record<string, unknown>;
        if (typeof name !== "string" || typeof bytes !== "string" || typeof length !== "number" ||
            typeof address !== "number" || typeof section !== "string" || typeof file !== "string") return [];
        return [{ name, value: bytes, length, address, section, file }];
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function recordArray(value: unknown, field: string): Record<string, unknown>[] {
    if (!Array.isArray(value) || !value.every(isRecord)) {
        throw new TypeError(`Invalid '${field}' in MacrosExpanded event`);
    }
    return value;
}

function requireFields(
    items: Record<string, unknown>[],
    field: string,
    checks: Record<string, "string" | "number" | "boolean">,
): void {
    for (const item of items) {
        for (const [key, type] of Object.entries(checks)) {
            if (typeof item[key] !== type) {
                throw new TypeError(`Invalid '${field}.${key}' in MacrosExpanded event`);
            }
        }
    }
}

function normalizeMacroReport(raw: unknown): MacroReport {
    if (!isRecord(raw)) {
        throw new TypeError("Invalid details in MacrosExpanded event");
    }
    if (typeof raw.text !== "string" || typeof raw.ok !== "boolean" || typeof raw.hasMacros !== "boolean") {
        throw new TypeError("Invalid text or flags in MacrosExpanded event");
    }
    requireFields(recordArray(raw.lineMap, "lineMap"), "lineMap", { output: "number", kind: "string" });
    requireFields(recordArray(raw.expansions, "expansions"), "expansions", {
        serial: "number", macro: "string", callLine: "number",
    });
    for (const expansion of raw.expansions as Record<string, unknown>[]) {
        if (!isRecord(expansion.output)) {
            throw new TypeError("Invalid 'expansions.output' in MacrosExpanded event");
        }
    }
    const definitions = recordArray(raw.definitions, "definitions");
    requireFields(definitions, "definitions", { index: "number", name: "string" });
    for (const definition of definitions) {
        recordArray(definition.body, "definitions.body");
    }
    requireFields(recordArray(raw.names, "names"), "names", { name: "string", definition: "number" });
    recordArray(raw.diagnostics, "diagnostics");
    if (!isRecord(raw.trace) || typeof raw.trace.truncated !== "boolean") {
        throw new TypeError("Invalid 'trace' in MacrosExpanded event");
    }
    requireFields(recordArray(raw.trace.steps, "trace.steps"), "trace.steps", {
        step: "number", text: "string", action: "string",
    });
    return raw as unknown as MacroReport;
}

function linkFields(value: unknown, field: string, checks: Record<string, "string" | "number">): Record<string, unknown>[] {
    if (!Array.isArray(value) || !value.every(isRecord)) {
        throw new TypeError(`Invalid '${field}' in ProgramLinked event`);
    }
    for (const item of value) {
        for (const [key, type] of Object.entries(checks)) {
            if (typeof item[key] !== type) throw new TypeError(`Invalid '${field}.${key}' in ProgramLinked event`);
        }
    }
    return value;
}

function normalizeLinkReport(raw: unknown): LinkReport {
    if (!isRecord(raw) || typeof raw.loadAddress !== "number") {
        throw new TypeError("Invalid details in ProgramLinked event");
    }
    linkFields(raw.estab, "estab", { section: "string", symbol: "string", address: "number", length: "number", file: "string" });
    linkFields(raw.objects, "objects", { source: "string", text: "string" });
    if (!isRecord(raw.out) || typeof raw.out.name !== "string" || typeof raw.out.text !== "string") {
        throw new TypeError("Invalid 'out' in ProgramLinked event");
    }
    linkFields(raw.out.bands, "out.bands", { firstLine: "number", lastLine: "number", label: "string" });
    const trace = linkFields(raw.trace, "trace", { text: "string", address: "number" });
    if (trace.some((step) => step.pass !== "1" && step.pass !== "2" && step.pass !== "load")) {
        throw new TypeError("Invalid 'trace.pass' in ProgramLinked event");
    }
    // Reports from before the option existed have no mode.
    return { ...raw, mode: raw.mode === "linker-relocator" ? "linker-relocator" : "linker" } as unknown as LinkReport;
}

export function bytesToNumber(bytes: number[]): number {
    return bytes.reduce((value, byte) => value * 256 + byte, 0);
}

// A device number or a byte: an integer from 0 to 255.
function byteField(value: unknown, name: string, event: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
        throw new TypeError(`Invalid ${name} in ${event} event`);
    }
    return value;
}

function addressField(value: unknown, name: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        throw new TypeError(`Invalid ${name} in InterruptTaken event`);
    }
    return value;
}

export function normalizeExecutionEvent(raw: unknown): ExecutionEvent {
    if (raw === null || typeof raw !== "object") {
        throw new TypeError("Invalid execution event");
    }

    const event = raw as Record<string, unknown>;

    switch (event.type) {
        case "InstructionFetched": {
            const bytes = byteArray(event.value, "value");
            const sourceLine = event.source_line;
            if (sourceLine !== undefined &&
                (typeof sourceLine !== "number" || !Number.isInteger(sourceLine) || sourceLine < 1)) {
                throw new TypeError("Invalid source line in InstructionFetched event");
            }
            if (event.source_file !== undefined && typeof event.source_file !== "string") {
                throw new TypeError("Invalid source file in InstructionFetched event");
            }
            if (event.preview !== undefined && typeof event.preview !== "boolean") {
                throw new TypeError("Invalid preview flag in InstructionFetched event");
            }
            return {
                type: "InstructionFetched",
                address: event.address as number,
                bytes,
                value: bytesToNumber(bytes),
                ...(sourceLine === undefined ? {} : { source_line: sourceLine as number }),
                ...(typeof event.source_file === "string" ? { source_file: event.source_file } : {}),
                ...(event.preview === true ? { preview: true } : {}),
            };
        }
        case "RegisterWrite": {
            const bytes = byteArray(event.value, "value");
            const old_bytes = byteArray(event.old_value, "old_value");
            return {
                type: "RegisterWrite",
                name: event.name as string,
                bytes,
                value: bytesToNumber(bytes),
                old_bytes,
                old_value: bytesToNumber(old_bytes),
            };
        }
        case "RegisterRead": {
            const bytes = byteArray(event.value, "value");
            return {
                type: "RegisterRead",
                name: event.name as string,
                bytes,
                value: bytesToNumber(bytes),
            };
        }
        case "MemoryWrite": {
            const bytes = byteArray(event.value, "value");
            const old_bytes = byteArray(event.old_value, "old_value");
            return {
                type: "MemoryWrite",
                address: event.address as number,
                bytes,
                value: bytesToNumber(bytes),
                old_bytes,
                old_value: bytesToNumber(old_bytes),
            };
        }
        case "MemoryRead": {
            const bytes = byteArray(event.value, "value");
            return {
                type: "MemoryRead",
                address: event.address as number,
                bytes,
                value: bytesToNumber(bytes),
            };
        }
        case "InstructionDecoded": {
            const details = event.details as Record<string, unknown>;
            const instruction_bytes = byteArray(details.instruction_bytes, "instruction_bytes");
            const fetched_bytes = byteArray(details.fetched_bytes, "fetched_bytes");
            return {
                type: "InstructionDecoded",
                details: {
                    ...details,
                    instruction_bytes,
                    instruction_value: bytesToNumber(instruction_bytes),
                    fetched_bytes,
                    fetched_value: bytesToNumber(fetched_bytes),
                } as InstructionDecodedDetails,
            };
        }
        case "InstructionExecuted":
            return event as unknown as InstructionExecutedEvent;
        case "ProgramAssembled": {
            const details = (event.details ?? {}) as Record<string, unknown>;
            return {
                type: "ProgramAssembled",
                details: { symbols: symbolArray(details.symbols), literals: literalArray(details.literals) },
            };
        }
        case "MacrosExpanded":
            return { type: "MacrosExpanded", details: normalizeMacroReport(event.details) };
        case "ProgramLinked":
            return { type: "ProgramLinked", details: normalizeLinkReport(event.details) };
        case "StepBack": {
            if (!Array.isArray(event.writes)) throw new TypeError("Invalid writes in StepBack event");
            const writes = event.writes.map(normalizeExecutionEvent);
            if (writes.some((write) => write.type !== "RegisterWrite" && write.type !== "MemoryWrite")) {
                throw new TypeError("StepBack event writes must be register or memory writes");
            }
            return { type: "StepBack", writes };
        }
        case "CpuIdle":
            return { type: "CpuIdle" };
        case "InterruptTaken": {
            const interruptClass = event.class;
            if (interruptClass !== 1 && interruptClass !== 2 && interruptClass !== 3 && interruptClass !== 4) {
                throw new TypeError("Invalid class in InterruptTaken event");
            }
            return {
                type: "InterruptTaken",
                class: interruptClass,
                icode: byteField(event.icode, "icode", "InterruptTaken"),
                from: addressField(event.from, "from"),
                to: addressField(event.to, "to"),
            };
        }
        case "BreakpointHit": {
            if (typeof event.address !== "number" || !Number.isInteger(event.address) || event.address < 0) {
                throw new TypeError("Invalid address in BreakpointHit event");
            }
            return { type: "BreakpointHit", address: event.address };
        }
        case "ProgramHalted":
            return { type: "ProgramHalted" };
        case "InputRequested":
            return { type: "InputRequested", device: byteField(event.device, "device", "InputRequested") };
        case "DeviceWrite":
            return {
                type: "DeviceWrite",
                device: byteField(event.device, "device", "DeviceWrite"),
                byte: byteField(event.byte, "byte", "DeviceWrite"),
            };
        case "MemoryCleared":
            return { type: "MemoryCleared" };
        case "ProgramCleared":
            return { type: "ProgramCleared" };
        default:
            throw new TypeError(`Unknown execution event type '${String(event.type)}'`);
    }
}

export function normalizeExecutionEvents(raw: unknown): ExecutionEvent[] {
    if (!Array.isArray(raw)) {
        throw new TypeError("Expected the simulator response to be an event array");
    }
    return raw.map(normalizeExecutionEvent);
}

// The symbol table of the last assembly in a batch of events, or null when the
// batch assembled nothing (for example, a hex dump was loaded).
export function symbolsFromEvents(events: ExecutionEvent[]): AssemblySymbol[] | null {
    const assembled = events.findLast((event) =>
        event.type === "ProgramAssembled" || event.type === "ProgramCleared",
    );
    return assembled?.type === "ProgramAssembled" ? assembled.details.symbols : null;
}

// The literal table of the last assembly in a batch, or null when the batch assembled nothing.
export function literalsFromEvents(events: ExecutionEvent[]): AssemblyLiteral[] | null {
    const assembled = events.findLast((event) =>
        event.type === "ProgramAssembled" || event.type === "ProgramCleared",
    );
    return assembled?.type === "ProgramAssembled" ? assembled.details.literals : null;
}

// The report of the last macro expansion in a batch of events, or null when the
// batch has none.
export function macroReportFromEvents(events: ExecutionEvent[]): MacroReport | null {
    const expanded = events.findLast((event) => event.type === "MacrosExpanded");
    return expanded?.type === "MacrosExpanded" ? expanded.details : null;
}

// The report of the last link in a batch of events, or null when the batch has none
// (a hex dump, or a load that failed before linking).
export function linkReportFromEvents(events: ExecutionEvent[]): LinkReport | null {
    const linked = events.findLast((event) => event.type === "ProgramLinked");
    return linked?.type === "ProgramLinked" ? linked.details : null;
}

// The report of `file` in a batch of events (a load of several files sends one per file),
// else the last report, else null.
export function macroReportForFile(events: ExecutionEvent[], file: string): MacroReport | null {
    const reports = events.flatMap((event) => (event.type === "MacrosExpanded" ? [event.details] : []));
    return reports.find((report) => report.source === file) ?? reports.at(-1) ?? null;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * Turns the answer of `step <n> lean` into the events an ordinary batch would have brought: a register
 * write for each register that changed, a memory write for each range, the events the backend listed,
 * and one BatchSummary. The writes have no old values: nothing the client does with a run needs them.
 */
export function expandLeanResult(raw: unknown): ExecutionEvent[] {
    if (raw === null || typeof raw !== "object") throw new TypeError("Invalid lean batch");
    const lean = raw as Record<string, unknown>;
    if (lean.lean !== true || !isCount(lean.executed)) throw new TypeError("Invalid lean batch");
    const registers = lean.registers;
    if (registers === null || typeof registers !== "object" || Array.isArray(registers)) {
        throw new TypeError("Invalid registers in a lean batch");
    }
    if (!Array.isArray(lean.memory) || !Array.isArray(lean.events)) throw new TypeError("Invalid lean batch");

    const events: ExecutionEvent[] = [];
    for (const [name, value] of Object.entries(registers)) {
        const bytes = byteArray(value, name);
        events.push({ type: "RegisterWrite", name, bytes, value: bytesToNumber(bytes) });
    }
    for (const range of lean.memory) {
        if (!Array.isArray(range) || range.length !== 2 || !isCount(range[0])) {
            throw new TypeError("Invalid memory range in a lean batch");
        }
        const bytes = byteArray(range[1], "memory");
        events.push({ type: "MemoryWrite", address: range[0], bytes, value: bytesToNumber(bytes) });
    }
    events.push(...normalizeExecutionEvents(lean.events));
    events.push({ type: "BatchSummary", executed: lean.executed, undoable: isCount(lean.undoable) ? lean.undoable : 0 });
    return events;
}
