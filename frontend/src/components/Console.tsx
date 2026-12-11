"use client";

import { translate, useT, type Translate } from "@/lib/i18n";
import { useEffect, useRef } from "react";
import { Terminal as XTerminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as TerminalIcon } from "lucide-react";
import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import "@xterm/xterm/css/xterm.css";

// ============================================================
// Types
// ============================================================

export type ConsoleHandle = {
    /** Write raw text (with \r\n line endings) to the terminal. */
    write: (text: string) => void;
    /** Write the command prompt again (after a run that went on past its command). */
    prompt: () => void;
    /** Write one styled status line. */
    log: (text: string, level?: "info" | "success" | "warning" | "error") => void;
    /** Render simulator events as a readable execution trace. */
    writeEvents: (events: ExecutionEvent[]) => void;
    /** Clear the terminal screen. */
    clear: () => void;
};

function hex(value: number, width = 0): string {
    return Math.max(0, value).toString(16).toUpperCase().padStart(width, "0");
}

function bytesText(bytes: number[]): string {
    return bytes.map((byte) => hex(byte, 2)).join(" ");
}

/** What a byte written to the output device looks like in the terminal. */
export function deviceText(byte: number): string {
    if (byte === 0x0a || byte === 0x00) return "\r\n";
    if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
    return `<${hex(byte, 2)}>`;
}

const ENGLISH: Translate = (key, vars) => translate("en", key, vars);

// `t` is the page's translator: the interrupt lines follow the language. The rest of the trace is the
// machine log and stays as written.
export function eventLines(
    event: ExecutionEvent,
    t: Translate = ENGLISH,
): { text: string; level: "info" | "success" | "warning" | "error" }[] {
    switch (event.type) {
        case "InterruptTaken": {
            const to = hex(event.to, 6);
            const text = event.class === 1
                ? t("trace.interruptSvc", { code: event.icode, to })
                : event.class === 2
                    ? t("trace.interruptProgram", { code: hex(event.icode, 2), to })
                    : event.class === 3
                        ? t("trace.interruptTimer", { to })
                        : t("trace.interruptIo", { channel: hex(event.icode), to });
            return [{ text, level: "warning" }];
        }
        case "CpuIdle":
            return [{ text: t("trace.cpuIdle"), level: "warning" }];
        case "ProgramHalted":
            return [{ text: "HALT", level: "success" }];
        case "StepBack":
            return [{ text: "Stepped back one instruction", level: "warning" }];
        case "BreakpointHit":
            return [{ text: `Breakpoint at 0x${hex(event.address, 6)}`, level: "warning" }];
        case "InputRequested":
            return [{ text: `Waiting for input on device ${hex(event.device, 2)}`, level: "warning" }];
        // Output is written raw by writeEvents, not as a trace line.
        case "DeviceWrite":
            return [];
        case "ProgramAssembled":
            return [{ text: `Assembly complete · ${event.details.symbols.length} symbols`, level: "success" }];
        case "MacrosExpanded": {
            const count = event.details.expansions.length;
            if (!event.details.ok) {
                return [{ text: `Macro processor failed · ${event.details.file}`, level: "error" }];
            }
            // A source without macros runs exactly as before: no line of its own.
            return event.details.hasMacros
                ? [{
                    text: `Macro processor · ${count} ${count === 1 ? "expansion" : "expansions"} · ${event.details.file}`,
                    level: "success",
                }]
                : [];
        }
        case "ProgramLinked": {
            const sections = event.details.estab.filter((row) => row.symbol === "").length;
            // One section at address 0 links to itself: no line, as before the linker existed.
            if (sections <= 1 && event.details.loadAddress === 0) return [];
            return [{
                text: `Linker · ${sections} ${sections === 1 ? "section" : "sections"} · loaded at 0x${hex(event.details.loadAddress, 5)} · ${event.details.out.name}`,
                level: "success",
            }];
        }
        case "InstructionFetched":
            return [{
                text: `${event.preview ? "Next" : "Fetch"}  0x${hex(event.address, 5)}  ${bytesText(event.bytes)}`,
                level: "info",
            }];
        case "InstructionExecuted":
            return event.instruction
                ? [{ text: `Execute  ${event.instruction.mnemonic}`, level: "success" }]
                : [];
        case "RegisterWrite":
            return [{
                text: `${event.name.padEnd(3)}  ${event.old_value === undefined ? "" : `0x${hex(event.old_value)} → `}0x${hex(event.value)}`,
                level: "info",
            }];
        case "MemoryWrite":
            return [{
                text: `MEM[0x${hex(event.address, 5)}]  ${event.old_bytes ? `${bytesText(event.old_bytes)} → ` : ""}${bytesText(event.bytes)}`,
                level: "info",
            }];
        case "MemoryCleared":
            return [{ text: "Memory cleared", level: "warning" }];
        case "ProgramCleared":
            return [{ text: "Assembly state cleared", level: "warning" }];
        case "BatchSummary":
        case "InstructionDecoded":
        case "RegisterRead":
        case "MemoryRead":
            return [];
    }
}

// Terminals whose cursor sits after program output that did not end its line.
const midLine = new WeakSet<XTerminal>();

// Program output has no line end of its own: what comes next starts on a new line.
function startNewLine(terminal: XTerminal) {
    if (midLine.has(terminal)) {
        midLine.delete(terminal);
        terminal.write("\r\n");
    }
}

const COMMAND_PROMPT = "\x1b[38;5;75msicxe\x1b[38;5;245m › \x1b[0m";
const inputPromptText = (device: string) => `\x1b[38;5;221m${device}\x1b[38;5;245m › \x1b[0m`;

function attachHandle(terminal: XTerminal, translator: () => Translate): ConsoleHandle {
    const colors = {
        info: "\x1b[38;5;110m",
        success: "\x1b[38;5;114m",
        warning: "\x1b[38;5;221m",
        error: "\x1b[38;5;203m",
    };
    const startLine = () => startNewLine(terminal);
    return {
        write: (text) => terminal.write(text),
        prompt: () => {
            startLine();
            terminal.write(COMMAND_PROMPT);
        },
        log: (text, level = "info") => {
            const marker = level === "success" ? "✓" : level === "error" ? "✗" : level === "warning" ? "!" : "›";
            startLine();
            terminal.write(`${colors[level]}${marker}\x1b[0m  ${text}\r\n`);
        },
        writeEvents: (events) => {
            for (const event of events) {
                if (event.type === "DeviceWrite") {
                    const text = deviceText(event.byte);
                    terminal.write(text);
                    if (text.endsWith("\n")) midLine.delete(terminal);
                    else midLine.add(terminal);
                    continue;
                }
                for (const line of eventLines(event, translator())) {
                    startLine();
                    const color = line.level === "success"
                        ? colors.success
                        : line.level === "warning"
                            ? colors.warning
                            : line.level === "error"
                                ? colors.error
                                : colors.info;
                    terminal.write(`${color}│\x1b[0m  ${line.text}\r\n`);
                }
            }
        },
        clear: () => terminal.clear(),
    };
}

export type ConsoleProps = {
    /**
     * Called whenever the user submits a command (presses Enter with a
     * non-empty buffer). The Console does not know what any command does —
     * the caller decides, and writes output back via the exposed handle.
     */
    onCommand?: (command: string, handle: ConsoleHandle) => void;
    /** Text printed once when the terminal first mounts. */
    banner?: string;
    /** Label shown in the panel header. Defaults to "Terminal". */
    label?: string;
    /** Ref to imperatively write/clear the terminal from a parent. */
    handleRef?: React.MutableRefObject<ConsoleHandle | null>;
    /**
     * Set while the program waits for input on a device (for example "F1"): the prompt reads
     * `F1 › ` and Enter sends the line, exactly as typed, to `onInput` instead of `onCommand`.
     */
    inputPrompt?: string | null;
    onInput?: (line: string) => void;
};

// ============================================================
// Console
// ============================================================

export function Console({
    onCommand,
    banner = "SIC/XE Simulator\r\nCPU simulator · session ready\r\nType 'help' for commands.\r\n",
    label,
    handleRef,
    inputPrompt = null,
    onInput,
}: ConsoleProps) {
    const t = useT();
    const containerRef = useRef<HTMLDivElement>(null);
    const terminalRef = useRef<XTerminal | null>(null);
    const commandBufferRef = useRef("");
    const onCommandRef = useRef(onCommand);
    const translatorRef = useRef<Translate>(t);

    useEffect(() => {
        translatorRef.current = t;
    }, [t]);
    const inputPromptRef = useRef(inputPrompt);
    const onInputRef = useRef(onInput);

    useEffect(() => {
        onCommandRef.current = onCommand;
    }, [onCommand]);

    useEffect(() => {
        onInputRef.current = onInput;
    }, [onInput]);

    // When the program starts waiting, show its prompt where the cursor is.
    useEffect(() => {
        inputPromptRef.current = inputPrompt;
        const terminal = terminalRef.current;
        if (inputPrompt && terminal) {
            commandBufferRef.current = "";
            startNewLine(terminal);
            terminal.write(inputPromptText(inputPrompt));
        }
    }, [inputPrompt]);

    useEffect(() => {
        if (!containerRef.current) {
            return;
        }

        const terminal = new XTerminal({
            cursorBlink: true,
            cursorStyle: "bar",
            fontSize: 13,
            lineHeight: 1.25,
            scrollback: 2000,
            fontFamily:
                "JetBrains Mono, Cascadia Code, Consolas, monospace",
            theme: {
                background: "#101216",
                foreground: "#D5D9E0",
                cursor: "#7DD3FC",
                selectionBackground: "#334155",
                black: "#101216",
                red: "#F87171",
                green: "#86EFAC",
                yellow: "#FDE68A",
                blue: "#93C5FD",
                magenta: "#C4B5FD",
                cyan: "#67E8F9",
                white: "#E2E8F0",
                brightBlack: "#64748B",
                brightRed: "#FCA5A5",
                brightGreen: "#BBF7D0",
                brightYellow: "#FEF3C7",
                brightBlue: "#BFDBFE",
                brightMagenta: "#DDD6FE",
                brightCyan: "#A5F3FC",
                brightWhite: "#FFFFFF",
            },
        });

        const fit = new FitAddon();
        terminal.loadAddon(fit);
        terminal.open(containerRef.current);
        fit.fit();

        const bannerLines = banner.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
        terminal.write(`\x1b[1;38;5;117m${bannerLines[0]}\x1b[0m\r\n`);
        bannerLines.slice(1).forEach((line) => terminal.write(`\x1b[38;5;245m${line}\x1b[0m\r\n`));
        terminal.write("\r\n\x1b[38;5;75msicxe\x1b[38;5;245m › \x1b[0m");

        terminalRef.current = terminal;

        if (handleRef) {
            handleRef.current = attachHandle(terminal, () => translatorRef.current);
        }

        const resizeObserver = new ResizeObserver(() => {
            fit.fit();
        });
        resizeObserver.observe(containerRef.current);

        const disposable = terminal.onData((data) => {
            // Enter
            if (data === "\r") {
                // A line for the program: as typed, spaces and an empty line included.
                if (inputPromptRef.current) {
                    const line = commandBufferRef.current;
                    commandBufferRef.current = "";
                    terminal.write("\r\n");
                    onInputRef.current?.(line);
                    return;
                }

                const command = commandBufferRef.current.trim();
                terminal.write("\r\n");

                if (command.length > 0) {
                    onCommandRef.current?.(command, {
                        ...attachHandle(terminal, () => translatorRef.current),
                    });
                }

                commandBufferRef.current = "";
                terminal.write("\r\n\x1b[38;5;75msicxe\x1b[38;5;245m › \x1b[0m");
                return;
            }

            // Backspace
            if (data === "\u007f") {
                if (commandBufferRef.current.length > 0) {
                    commandBufferRef.current =
                        commandBufferRef.current.slice(0, -1);
                    terminal.write("\b \b");
                }
                return;
            }

            // Printable characters
            // A line for the program may hold any character: the simulator says which it rejects.
            const typable = inputPromptRef.current
                ? /^[^\u0000-\u001f\u007f]+$/.test(data)
                : data >= " " && data <= "~";
            if (typable) {
                commandBufferRef.current += data;
                terminal.write(data);
            }
        });

        return () => {
            disposable.dispose();
            resizeObserver.disconnect();
            terminal.dispose();
            terminalRef.current = null;

            if (handleRef) {
                handleRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <section
                className="flex h-full flex-col border-t border-white/[0.07] bg-[#101216]"
        >
            <div
                className="
                    h-10
                    shrink-0
                    px-3
                    flex
                    items-center
                    gap-2
                    border-b
                    border-white/[0.07]
                    text-xs
                    text-zinc-400
                "
            >
                <TerminalIcon size={14} aria-hidden="true" />
                <h2 className="font-semibold uppercase tracking-[0.14em] text-zinc-300">{label ?? t("term.title")}</h2>
                <span className="ml-auto flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                    {t("term.ready")}
                </span>
            </div>

            <div ref={containerRef} className="min-h-0 flex-1 px-3 py-2" />
        </section>
    );
}

export default Console;
