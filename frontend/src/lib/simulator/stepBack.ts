import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";

// A StepBack event carries the values it restored; the simulator state applies RegisterWrite
// and MemoryWrite events, so they are put right after it, in the order the backend restored them.
export function expandStepBack(events: ExecutionEvent[]): ExecutionEvent[] {
    return events.flatMap((event) => (event.type === "StepBack" ? [event, ...event.writes] : [event]));
}

// How many instructions can be stepped back: those executed since the last load, reset or clear, but no more
// than the backend keeps (its undo limit). A lean batch says it: the backend counted what it kept.
export function nextStepBackDepth(depth: number, events: ExecutionEvent[], limit = Infinity): number {
    if (events.some((event) => event.type === "ProgramAssembled" || event.type === "ProgramLinked" || event.type === "ProgramCleared")) {
        return 0;
    }
    const summary = events.findLast((event) => event.type === "BatchSummary");
    if (summary?.type === "BatchSummary") return Math.min(summary.undoable, limit);
    const executed = events.filter((event) => event.type === "InstructionExecuted").length;
    const undone = events.filter((event) => event.type === "StepBack").length;
    return Math.min(limit, Math.max(0, depth + executed - undone));
}
