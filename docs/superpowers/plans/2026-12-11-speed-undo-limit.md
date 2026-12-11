# Speed, Lean Batches and Undo Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a program run for minutes at game speed on a weak server: an optimised build, lean batches for continuous runs, bounded event memory through an undo limit in instructions, and run-loop limits fit for a game.

**Architecture:** The DLL still emits every event (Step Back needs them). The host trims history to the last `SICXE_UNDO_LIMIT` completed instructions, so memory is bounded. A lean step summarises a batch (final registers, coalesced memory, the events the UI acts on) instead of serialising every event; the frontend expands a summary into ordinary register/memory events so `applyExecutionEvents` and the Screen keep working unchanged.

**Tech Stack:** C++20 host + DLL, CMake, CTest, Node API tests, React 19 / TypeScript, Vitest.

**Spec:** [2026-12-11-tools-design.md](../specs/2026-12-11-tools-design.md), section 4 (decided with the user: undo limit in instructions, env var, default 100).

## Global Constraints

- `SICXE_UNDO_LIMIT`: environment variable read once at backend start; a whole number ≥ 0; default **100**; invalid values log a warning and use 100; `0` disables Step Back (`back` answers "nothing to step back"). The limit counts **completed instructions** (an interrupt entry belongs to the instruction before it, as in the interrupts design).
- Memory bound: after any run, retained events ≤ (events of the last N instructions) + (events since the last instruction) + the load's events needed to reconstruct nothing else (our call: the load's own events may be dropped once older than N instructions; Step Back never goes below the floor anyway). Absolute event positions (`from`/`to` in batches, the Step Back floor, `event_batch(from)`) stay valid: positions are global counters; asking for a trimmed position returns from the oldest retained event.
- Lean step: `step <n> lean` (same `n` rules as `step <n>`). Result (replaces the event array for that command): `{"lean": true, "executed": <n>, "registers": {"<name>": [bytes…]}, "memory": [[<address>, [bytes…]]…], "events": [<serialized events of these types only: DeviceWrite, InputRequested, ProgramHalted, BreakpointHit, InterruptTaken, CpuIdle, InstructionFetched with preview:true (the last one only)>], "undoable": <instructions Step Back can still undo>}`. `memory` ranges are coalesced (adjacent or overlapping writes merged, current bytes after the batch), sorted by address. Only registers whose value changed in the batch are listed.
- Frontend: lean mode is used by the run loop when speed > 60 instructions/s or MAX; single Step and slow speeds keep full batches (the trace still prints). The transport expands a lean result into synthetic `RegisterWrite`/`MemoryWrite` events (with `old_value` omitted; make the frontend types accept that) followed by the listed events, plus one `{type:"BatchSummary", executed, undoable}` event; `nextStepBackDepth` sets depth to `undoable` on a `BatchSummary`, and every full batch caps depth at the limit reported by a new command `undolimit` (fetched once per connection; result `{"limit": n}`).
- Run loop: `MAX_BATCH` becomes **20,000** in lean mode (1,000 in full mode). The automatic pause counts only instructions executed **since the last `InterruptTaken` or `CpuIdle`**: a program that sleeps or takes interrupts every frame (a game) never auto-pauses; a busy loop still pauses after 1,000,000 (same message).
- Build: `backend/CMakeLists.txt` defaults `CMAKE_BUILD_TYPE` to `RelWithDebInfo` when it is empty and the generator is single-config. Check the Render build (`render.yaml`, any Dockerfile under `backend/`) and make it build Release if it does not already (config only; do **not** deploy). Document in `backend/README` (or the docs page the project already has for building) and in `backend/docs/websocket-protocol.md` the new commands.
- Commits `[Feat]/[Perf]/[Test]/[Docs]`, **no Co-Authored-By or any Claude attribution line**. Agent A's worktree and ports; stock `api.exe` (Application Verifier is off). Reconfigure your build dir once (`cmake -S backend -B backend/build -DCMAKE_BUILD_TYPE=RelWithDebInfo`) after Task 1.

## Baseline
The end of the interrupts plan.

## Review Focus
1. **Long run memory:** 5,000,000 instructions of a tight loop at limit 100 keep the history size bounded (assert a retained-event count ≤ 100 × (max events per instruction) + a small constant). Task 2.
2. **Step Back at the limit:** after 150 instructions with limit 100, exactly 100 step backs succeed and the 101st says "nothing to step back"; the restored state equals the state 100 instructions earlier. Task 2.
3. **Lean equals full:** for the same program and n, applying a lean summary to the frontend state gives the same registers and memory as applying the full batch. Task 3 (backend test comparing the summary with a full replay, and a frontend test on the expansion).
4. **The game case:** a program that idles every frame and is woken by a 60 Hz `interrupt 20` runs past 1,000,000 instructions without auto-pausing. Task 4.
5. **Speed:** report instructions per second for a tight loop at MAX in lean mode (target ≥ 200,000 locally); not a test assertion, a number in the report.

---

### Task 1: Optimised build by default
- [ ] Change `backend/CMakeLists.txt`; check/adjust the Render build config; reconfigure; full CTest + API; measure a 1,000,000-instruction `step` loop through the API before/after (report both numbers). Commit `[Perf]: Build the backend optimised by default`.

### Task 2: Undo limit and bounded history
**Files:** `EventManager.hpp/.cpp` (retain only the active path; trim to the limit; global positions), `Simulator.cpp` (read the env var; floor handling; `undolimit` command via `Server.cpp`), tests in `test_load.cpp` (Machine harness: give `EventManager` a `set_undo_limit` so tests do not depend on the environment) and an API test that starts the server with `SICXE_UNDO_LIMIT=5` (extend `test/support/server.js` to pass extra env vars) and checks 5 step backs succeed and the 6th fails.
- [ ] Failing tests (Review Focus 1, 2; `0` disables; invalid env value → 100) → implement → all suites → commit `[Feat]: Bound the event history with SICXE_UNDO_LIMIT`.

### Task 3: Lean batches
**Files:** an `IEvent` hook to summarise without serialising (e.g. `virtual void summarize(BatchSummary&) const` with defaults, overridden by `RegisterWrite`, `MemoryWrite`, `InstructionExecuted` (count) and the listed event types), `Simulator::step(count, lean)`, `Server.cpp` (`^step(?: ([0-9]{1,6}))?( lean)?$`), API suite `ws-lean.js`; frontend transport expansion, `BatchSummary` type, `nextStepBackDepth`, run loop chooses lean by speed.
- [ ] Failing tests (Review Focus 3; coalescing; only changed registers; last preview only; frontend expansion and depth) → implement → all suites → commit `[Feat]: Summarise continuous runs with lean batches`.

### Task 4: Run-loop limits for games
**Files:** `runLoop.ts` (+ tests), `speed.ts` (`MAX_BATCH_LEAN = 20000`), `EditorPage.run.test.tsx`.
- [ ] Failing tests (Review Focus 4; a busy loop still auto-pauses at 1,000,000; MAX sends 20,000 per frame in lean mode) → implement → vitest/tsc/lint → commit `[Feat]: Let interrupt-driven programs run without the automatic pause`.

## Report back (fixed format)
1. Tasks and commits. 2. CTest/API/vitest/tsc/lint vs baseline. 3. Deviations. 4. Open problems + the measured speeds (Task 1 before/after, Review Focus 5). 5. `git diff --stat <commit before Task 1>..HEAD`.
