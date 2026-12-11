// Breakpoints are kept by file and editor line, per project, in this browser only: like the link
// settings, the project files (and the API) do not carry them. The backend turns them into
// addresses after every load, so they survive relocation and a different link set.
//
// shortcut: they are not renamed with their file and not moved when lines are inserted above
// them; upgrade if the editor ever tracks line moves.

import type { MacroReport } from "@/lib/simulator/ExecutionEvent";
import { outputLinesForSource } from "@/lib/simulator/macroBands";

export type Breakpoint = { file: string; line: number };

/** What the backend resolves: it stops before the lowest address among `lines` of `file`. */
export type BreakpointSpec = { file: string; lines: number[] };

const key = (projectId: string) => `sicxe.breakpoints.${projectId}`;

const sorted = (list: Breakpoint[]) =>
    [...list].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));

/** Adds the breakpoint, or removes it when the list already has it. */
export function toggleBreakpoint(list: Breakpoint[], bp: Breakpoint): Breakpoint[] {
    const has = list.some((item) => item.file === bp.file && item.line === bp.line);
    return sorted(has ? list.filter((item) => item.file !== bp.file || item.line !== bp.line) : [...list, bp]);
}

export function readBreakpoints(projectId: string): Breakpoint[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(key(projectId)) ?? "[]");
        if (!Array.isArray(parsed)) return [];
        const valid = parsed.every((item) =>
            typeof item === "object" && item !== null &&
            typeof (item as Breakpoint).file === "string" &&
            Number.isInteger((item as Breakpoint).line) && (item as Breakpoint).line >= 1);
        return valid ? sorted(parsed as Breakpoint[]) : [];
    } catch {
        return [];
    }
}

export function writeBreakpoints(projectId: string, list: Breakpoint[]): void {
    try {
        localStorage.setItem(key(projectId), JSON.stringify(list));
    } catch {
        // Private windows and blocked storage: the breakpoints last until the page closes.
    }
}

/**
 * One spec per breakpoint. For a file with macros the backend sees MASMAPRG.ASM, so the line
 * becomes every output line it expanded into (none: the breakpoint is dropped).
 */
export function breakpointSpecs(list: Breakpoint[], reports: Record<string, MacroReport>): BreakpointSpec[] {
    return list.flatMap(({ file, line }) => {
        const report = reports[file];
        const lines = report?.hasMacros ? outputLinesForSource(report, line) : [line];
        return lines.length > 0 ? [{ file, lines }] : [];
    });
}
