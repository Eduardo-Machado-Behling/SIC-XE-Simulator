import { describe, expect, it, vi } from "vitest";

import type { ExecutionEvent } from "@/lib/simulator/ExecutionEvent";
import { createRunLoop, stopReasonOf, type StopReason } from "@/lib/simulator/runLoop";
import { AUTO_PAUSE_AFTER, MAX_BATCH, type Speed } from "@/lib/simulator/speed";

const executed = (): ExecutionEvent => ({ type: "InstructionExecuted", instruction: null });
const halted = (): ExecutionEvent => ({ type: "ProgramHalted" });
const breakpoint = (): ExecutionEvent => ({ type: "BreakpointHit", address: 6 });
const wantsInput = (): ExecutionEvent => ({ type: "InputRequested", device: 0xf1 });
const run = (count: number, ...tail: ExecutionEvent[]): ExecutionEvent[] => [
    ...Array.from({ length: count }, executed),
    ...tail,
];

// A manual animation frame clock and a step whose responses the test settles by hand.
function harness(options: { speed?: Speed; autoStep?: (count: number) => ExecutionEvent[] } = {}) {
    let speed: Speed = options.speed ?? 100;
    let now = 0;
    let nextId = 1;
    const frames = new Map<number, (now: number) => void>();
    const pending: { count: number; resolve: (events: ExecutionEvent[]) => void; reject: (error: unknown) => void }[] = [];
    const requests: number[] = [];
    const applied: ExecutionEvent[][] = [];
    const stops: { reason: StopReason; error?: unknown }[] = [];

    const loop = createRunLoop({
        step: (count) => {
            requests.push(count);
            if (options.autoStep) return Promise.resolve(options.autoStep(count));
            return new Promise<ExecutionEvent[]>((resolve, reject) => pending.push({ count, resolve, reject }));
        },
        speed: () => speed,
        apply: (events) => applied.push(events),
        onStop: (reason, error) => stops.push({ reason, error }),
        frame: (callback) => {
            const id = nextId++;
            frames.set(id, callback);
            return id;
        },
        cancelFrame: (id) => frames.delete(id),
    });

    // One animation frame, `ms` after the previous one.
    const frame = (ms = 16) => {
        now += ms;
        const due = [...frames.values()];
        frames.clear();
        due.forEach((callback) => callback(now));
    };

    return {
        loop,
        requests,
        applied,
        stops,
        setSpeed: (next: Speed) => { speed = next; },
        frame,
        // Starts a run and takes the first frame, which only sets the time to measure from.
        begin: () => {
            loop.start();
            frame(0);
        },
        pendingFrames: () => frames.size,
        pending,
        // Lets the promise callbacks of the loop run.
        settle: async () => {
            for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
        },
    };
}

describe("stopReasonOf", () => {
    it("reads a breakpoint, after HALT and input", () => {
        expect(stopReasonOf(run(2, breakpoint()))).toBe("breakpoint");
        expect(stopReasonOf(run(2, wantsInput(), breakpoint()))).toBe("input");
    });

    it("reads HALT and an input request", () => {
        expect(stopReasonOf(run(2))).toBeNull();
        expect(stopReasonOf(run(2, halted()))).toBe("halted");
        expect(stopReasonOf(run(2, wantsInput()))).toBe("input");
        expect(stopReasonOf([])).toBeNull();
    });
});

describe("createRunLoop", () => {
    it("runs until a response contains ProgramHalted", async () => {
        const h = harness();
        h.begin();
        expect(h.loop.running).toBe(true);
        expect(h.requests).toEqual([]);
        h.frame(16);
        expect(h.requests).toEqual([1]);              // 100/s over 16 ms owes 1.6: one now, 0.6 carried
        h.pending[0].resolve(run(1));
        await h.settle();
        expect(h.applied).toHaveLength(1);
        expect(h.stops).toEqual([]);

        h.frame(16);
        expect(h.requests).toEqual([1, 2]);           // 0.6 + 1.6
        h.pending[1].resolve(run(2, halted()));
        await h.settle();
        expect(h.applied).toHaveLength(2);
        expect(h.stops).toEqual([{ reason: "halted", error: undefined }]);
        expect(h.loop.running).toBe(false);
        h.frame();
        expect(h.requests).toHaveLength(2);           // nothing more is sent
    });

    it("sends one request at a time", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.frame();
        h.frame();
        expect(h.requests).toHaveLength(1);
        h.pending[0].resolve(run(160));
        await h.settle();
        h.frame();
        expect(h.requests).toHaveLength(2);
    });

    it("applies the response in flight when it is paused, then stops", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        expect(h.requests).toHaveLength(1);

        const paused = h.loop.pause();
        expect(h.loop.running).toBe(false);
        expect(h.stops).toEqual([]);                  // the request is still out
        h.pending[0].resolve(run(160));
        await paused;

        expect(h.applied).toHaveLength(1);
        expect(h.stops).toEqual([{ reason: "paused", error: undefined }]);
        h.frame();
        h.frame();
        expect(h.requests).toHaveLength(1);           // no further batch
    });

    it("pauses at once when no request is out", async () => {
        const h = harness();
        h.begin();
        await h.loop.pause();
        expect(h.stops).toEqual([{ reason: "paused", error: undefined }]);
        expect(h.pendingFrames()).toBe(0);
    });

    it("does nothing when paused while it is not running", async () => {
        const h = harness();
        await h.loop.pause();
        expect(h.stops).toEqual([]);
    });

    it("keeps the same run when started again before the paused request returns", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        const paused = h.loop.pause();
        h.loop.start();
        h.pending[0].resolve(run(160));
        await paused;
        await h.settle();

        expect(h.applied).toHaveLength(1);            // applied once, never lost
        expect(h.stops).toEqual([]);
        expect(h.loop.running).toBe(true);
        h.frame();
        h.frame();
        expect(h.requests).toHaveLength(2);
    });

    it("starts a fresh run after a pause", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        await h.loop.pause();
        h.begin();
        h.frame();
        expect(h.requests).toHaveLength(1);
        expect(h.loop.running).toBe(true);
    });

    it("drops a response that arrives after dispose", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.loop.dispose();
        h.pending[0].resolve(run(160));
        await h.settle();
        expect(h.applied).toHaveLength(0);
        expect(h.stops).toEqual([]);
        expect(h.loop.running).toBe(false);
    });

    it("stops with limit after AUTO_PAUSE_AFTER instructions of an endless program", async () => {
        const h = harness({ speed: "max", autoStep: (count) => run(count) });
        h.begin();
        for (let frames = 0; h.loop.running && frames < 2000; frames += 1) {
            await h.settle();
            h.frame();
        }
        await h.settle();
        expect(h.stops).toEqual([{ reason: "limit", error: undefined }]);
        expect(h.requests.every((count) => count === MAX_BATCH)).toBe(true);
        expect(h.requests).toHaveLength(AUTO_PAUSE_AFTER / MAX_BATCH);
    });

    it("stops with error when a step rejects", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        const failure = new Error("device 07 is not connected");
        h.pending[0].reject(failure);
        await h.settle();
        expect(h.stops).toEqual([{ reason: "error", error: failure }]);
        expect(h.loop.running).toBe(false);
    });

    it("stops with error when apply throws", async () => {
        const failure = new Error("bad events");
        const onStop = vi.fn();
        let tick: (now: number) => void = () => {};
        const loop = createRunLoop({
            step: async () => run(1),
            speed: () => "max",
            apply: () => { throw failure; },
            onStop,
            frame: (callback) => { tick = callback; return 1; },
            cancelFrame: () => {},
        });
        loop.start();
        tick(16);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(onStop).toHaveBeenCalledWith("error", failure);
        expect(loop.running).toBe(false);
    });

    it("stops at a breakpoint", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.pending[0].resolve(run(3, breakpoint()));
        await h.settle();
        expect(h.applied).toHaveLength(1);
        expect(h.stops).toEqual([{ reason: "breakpoint", error: undefined }]);
        expect(h.loop.running).toBe(false);
    });

    it("stops when the program waits for input", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.pending[0].resolve(run(3, wantsInput()));
        await h.settle();
        expect(h.stops).toEqual([{ reason: "input", error: undefined }]);
    });

    it("stops as halted when a step runs nothing and says nothing (already halted)", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.pending[0].resolve([]);
        await h.settle();
        expect(h.stops).toEqual([{ reason: "halted", error: undefined }]);
    });

    it("reads the speed again every frame", async () => {
        const h = harness({ speed: 100 });
        h.begin();
        h.frame(1000);
        expect(h.requests).toEqual([100]);
        h.pending[0].resolve(run(100));
        await h.settle();

        h.setSpeed(500);
        h.frame(1000);
        expect(h.requests).toEqual([100, 500]);
    });

    it("keeps the time owed while a request is out", async () => {
        const h = harness({ speed: 100 });
        h.begin();
        h.frame(1000);                                // 100 owed, sent
        h.frame(500);                                 // 50 more owed while the request is out
        h.frame(500);                                 // and 50 more
        h.pending[0].resolve(run(100));
        await h.settle();
        h.frame(0);
        expect(h.requests).toEqual([100, 100]);
    });
});

describe("createRunLoop beforeBatch while the CPU is idle", () => {
    it("is still called on every polling frame, so a Clock can wake the CPU", async () => {
        const times: number[] = [];
        const frames = new Map<number, (now: number) => void>();
        let nextId = 1;
        const loop = createRunLoop({
            step: () => Promise.resolve([{ type: "CpuIdle" } as ExecutionEvent]),
            speed: () => 1,
            apply: () => {},
            onStop: () => {},
            beforeBatch: (now) => times.push(now),
            frame: (callback) => { const id = nextId++; frames.set(id, callback); return id; },
            cancelFrame: (id) => frames.delete(id),
        });
        const frame = async (now: number) => {
            const due = [...frames.values()];
            frames.clear();
            due.forEach((callback) => callback(now));
            for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
        };
        loop.start();
        await frame(0);
        await frame(1000);            // the first poll answers CpuIdle: the loop idles from here on
        await frame(1016);
        await frame(1032);
        expect(times).toEqual([0, 1000, 1016, 1032]);
        expect(loop.running).toBe(true);
    });
});

describe("createRunLoop beforeBatch", () => {
    it("is called with the frame time on every frame of a run, and never when not running", () => {
        const times: number[] = [];
        const frames = new Map<number, (now: number) => void>();
        let nextId = 1;
        const loop = createRunLoop({
            step: () => Promise.resolve(run(1)),
            speed: () => 10,
            apply: () => {},
            onStop: () => {},
            beforeBatch: (now) => times.push(now),
            frame: (callback) => { const id = nextId++; frames.set(id, callback); return id; },
            cancelFrame: (id) => frames.delete(id),
        });
        const frame = (now: number) => { const due = [...frames.values()]; frames.clear(); due.forEach((callback) => callback(now)); };

        frame(5);                       // not started: no frame is scheduled
        expect(times).toEqual([]);
        loop.start();
        frame(100);
        frame(116);
        expect(times).toEqual([100, 116]);
        void loop.pause();
        frame(132);
        expect(times).toEqual([100, 116]);
    });
});

describe("createRunLoop with interrupts", () => {
    const taken = (): ExecutionEvent => ({ type: "InterruptTaken", class: 4, icode: 1, from: 0, to: 0x200 });
    const idle = (): ExecutionEvent => ({ type: "CpuIdle" });

    it("counts an interrupt entry as progress, not as an already halted program", async () => {
        const h = harness({ speed: 10000 });
        h.begin();
        h.frame();
        h.pending[0].resolve([taken()]);                 // an entry and no instruction
        await h.settle();
        expect(h.stops).toEqual([]);
        expect(h.loop.running).toBe(true);
        h.frame();
        expect(h.requests).toHaveLength(2);
    });

    it("keeps polling an idle CPU every frame, whatever the speed, until it wakes", async () => {
        const h = harness({ speed: 1 });
        h.begin();
        h.frame(1000);                                    // 1 instruction per second owes one now
        h.pending[0].resolve([idle()]);
        await h.settle();
        expect(h.stops).toEqual([]);

        for (let poll = 1; poll <= 3; poll += 1) {        // idle: one request per frame, 16 ms apart
            h.frame(16);
            expect(h.requests).toHaveLength(1 + poll);
            expect(h.requests.at(-1)).toBe(1);
            h.pending[poll].resolve([]);
            await h.settle();
            expect(h.stops).toEqual([]);
        }

        h.frame(16);
        h.pending[4].resolve([taken(), executed(), halted()]);
        await h.settle();
        expect(h.stops).toEqual([{ reason: "halted", error: undefined }]);
    });

    it("goes back to the speed once the CPU runs again", async () => {
        const h = harness({ speed: 100 });
        h.begin();
        h.frame(1000);
        h.pending[0].resolve([idle()]);
        await h.settle();
        h.frame(16);
        h.pending[1].resolve([taken(), executed()]);      // woke up and ran the handler
        await h.settle();
        h.frame(0);
        expect(h.requests).toHaveLength(2);               // 0 ms owed at 100/s: nothing to send
    });
});
