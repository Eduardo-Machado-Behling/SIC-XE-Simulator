import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { AUTO_PAUSE_AFTER, isLean, maxBatch, stepsDue, type Speed } from "@/lib/simulator/speed";

/**
 * Why a run stopped. "input" is a program waiting for a line on device F1; "breakpoint" is the
 * PC reaching a breakpoint.
 */
export type StopReason = "paused" | "halted" | "input" | "breakpoint" | "error" | "limit";

/** What the events of one response say about the run: HALT, a wait for input, a breakpoint, or nothing. */
export function stopReasonOf(events: ExecutionEvent[]): "halted" | "input" | "breakpoint" | null {
    if (events.some((event) => event.type === "ProgramHalted")) return "halted";
    if (events.some((event) => event.type === "InputRequested")) return "input";
    if (events.some((event) => event.type === "BreakpointHit")) return "breakpoint";
    return null;
}

export interface RunLoopDeps {
    /** Runs `count` instructions on the simulator; `lean` asks for the summary form of the batch. */
    step: (count: number, lean: boolean) => Promise<ExecutionEvent[]>;
    /** The speed, read every frame, so a change applies from the next frame. */
    speed: () => Speed;
    /** Called with the frame time on every frame of a run, before that frame's batch (the Clock tool). */
    beforeBatch?: (now: number) => void;
    /** Shows the events of one response. */
    apply: (events: ExecutionEvent[]) => void;
    /** The run ended; `error` is set for "error". */
    onStop: (reason: StopReason, error?: unknown) => void;
    /** requestAnimationFrame in the app. */
    frame: (callback: (now: number) => void) => number;
    cancelFrame: (id: number) => void;
}

export interface RunLoop {
    /** Starts a run. If a Pause is still waiting for its request, the same run goes on. */
    start(): void;
    /**
     * Stops the run. The request in flight is still applied, and no other is sent. Resolves
     * once no request is out, after `onStop("paused")`. Does nothing when not running.
     */
    pause(): Promise<void>;
    /** Forgets the run without telling anyone; a response that arrives later is dropped. */
    dispose(): void;
    readonly running: boolean;
}

// Sends `step <n>` once per animation frame, n owed by the speed. One request is out at a time.
export function createRunLoop(deps: RunLoopDeps): RunLoop {
    let running = false;
    // Paused while a request is still out: its response is applied, then the run stops.
    let pausing = false;
    let inFlight = false;
    // A response that belongs to an older generation (the run ended, or was disposed) is dropped.
    let generation = 0;
    let frameId: number | null = null;
    let lastFrame: number | null = null;
    let carry = 0;
    let executedTotal = 0;
    // The CPU said it idles: nothing runs until an I/O interrupt wakes it, so the loop polls every frame.
    let idling = false;
    let waiters: (() => void)[] = [];

    const settleWaiters = () => {
        const done = waiters;
        waiters = [];
        done.forEach((resolve) => resolve());
    };

    const cancelPendingFrame = () => {
        if (frameId !== null) deps.cancelFrame(frameId);
        frameId = null;
    };

    const finish = (reason: StopReason, error?: unknown) => {
        running = false;
        pausing = false;
        generation += 1;
        cancelPendingFrame();
        deps.onStop(reason, error);
        settleWaiters();
    };

    const schedule = () => {
        frameId = deps.frame(tick);
    };

    const onResponse = (sent: number, events: ExecutionEvent[]) => {
        inFlight = false;
        if (sent !== generation) {
            settleWaiters();
            return;
        }
        try {
            deps.apply(events);
        } catch (error) {
            finish("error", error);
            return;
        }

        // A lean batch has no InstructionExecuted events: its summary says how many ran.
        const ran = events.reduce(
            (total, event) => total + (event.type === "InstructionExecuted" ? 1 : event.type === "BatchSummary" ? event.executed : 0),
            0,
        );
        const interrupted = events.some((event) => event.type === "InterruptTaken");
        // The auto-pause is for a program that spins: an interrupt or an idle CPU shows it is waiting on devices, so the count starts again.
        const idled = events.some((event) => event.type === "CpuIdle");
        executedTotal = interrupted || idled ? 0 : executedTotal + ran;
        if (idled) idling = true;
        else if (ran > 0 || interrupted) idling = false;
        const reason = stopReasonOf(events);
        if (reason) {
            finish(reason);
        } else if (ran === 0 && !interrupted && !idling) {
            // Nothing ran, no interrupt was taken and the CPU is not idle: the program had halted before this run.
            finish("halted");
        } else if (executedTotal >= AUTO_PAUSE_AFTER) {
            finish("limit");
        } else if (pausing) {
            finish("paused");
        } else {
            schedule();
            settleWaiters();
        }
    };

    const onFailure = (sent: number, error: unknown) => {
        inFlight = false;
        if (sent !== generation) {
            settleWaiters();
            return;
        }
        finish("error", error);
    };

    const send = (count: number, lean: boolean) => {
        inFlight = true;
        const sent = generation;
        let request: Promise<ExecutionEvent[]>;
        try {
            request = deps.step(count, lean);
        } catch (error) {
            request = Promise.reject(error);
        }
        request.then(
            (events) => onResponse(sent, events),
            (error) => onFailure(sent, error),
        );
    };

    function tick(now: number) {
        frameId = null;
        if (!running) return;
        deps.beforeBatch?.(now);

        const elapsed = lastFrame === null ? 0 : now - lastFrame;
        lastFrame = now;

        const speed = deps.speed();
        const lean = isLean(speed);
        if (idling) {
            // Waiting for a device: ask once per frame, whatever the speed, so a signal wakes it at once.
            carry = 0;
            if (inFlight) schedule();
            else send(1, lean);
            return;
        }
        const due = stepsDue(speed, elapsed, carry, maxBatch(speed));

        if (inFlight) {
            // The time keeps running while a request is out: what it owes is kept for the next.
            carry = due.carry + due.count;
            schedule();
            return;
        }
        carry = due.carry;
        if (due.count === 0) {
            schedule();
            return;
        }
        send(due.count, lean);
    }

    return {
        start() {
            if (running) return;
            if (pausing) {
                // Pause, then Continue before the request returned: the run never stopped.
                pausing = false;
                running = true;
                return;
            }
            generation += 1;
            running = true;
            lastFrame = null;
            carry = 0;
            executedTotal = 0;
            idling = false;
            schedule();
        },

        pause() {
            if (pausing) return new Promise<void>((resolve) => waiters.push(resolve));
            if (!running) return Promise.resolve();
            running = false;
            if (inFlight) {
                pausing = true;
                cancelPendingFrame();
                return new Promise<void>((resolve) => waiters.push(resolve));
            }
            finish("paused");
            return Promise.resolve();
        },

        dispose() {
            running = false;
            pausing = false;
            generation += 1;
            cancelPendingFrame();
            settleWaiters();
        },

        get running() {
            return running;
        },
    };
}
