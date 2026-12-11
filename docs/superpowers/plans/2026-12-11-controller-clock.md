# Controller and Clock Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generic attachable devices in the DLL (`latch`, `clock`), a `device` WebSocket command, and the Controller and Clock tools that drive them and raise I/O interrupts.

**Architecture:** `Devices` (T2) gains a map of attached devices; `RD`/`WD`/`TD` consult it after F1/05. The host forwards `device …` commands. The frontend registers two tool kinds in the tools registry (previous plan); their tabs edit configs, the page reattaches them after every successful Run, the Controller turns key events into `device set` + `interrupt`, and the Clock sends `interrupt` from the run loop by wall-clock time.

**Tech Stack:** C++20 (DLL `backend/lib/sic-xe`, host `backend/src`), CTest, Node API tests, React 19 / TypeScript, Vitest.

**Spec:** [2026-12-11-tools-design.md](../specs/2026-12-11-tools-design.md), section 2. Depends on the tools framework plan (already on this branch).

## Global Constraints

- Commands (exact): `device attach <dd> latch`, `device attach <dd> clock`, `device detach <dd>`, `device set <dd> <hh>`, where `dd`/`hh` are exactly 2 hex digits (any case). Result: `{"devices": [{"device": n, "kind": "latch"|"clock", "value": n}]}` (the attached list after the command). Errors (exact, tested): `device F1 and 05 are reserved for the terminal`, `device <DD> is already attached`, `device <DD> is not attached`, `device takes: attach <dd> latch|clock, detach <dd>, set <dd> <hh>` (anything malformed). `<DD>` is upper-case hex.
- Semantics: `latch` — `RD` loads the latched byte into A's rightmost byte (never blocks, never emits `InputRequested`), `TD` sets CC `<` (ready), `WD` stores A's rightmost byte into the latch. `clock` — `RD` loads 0, `TD` ready, `WD` ignored. Unattached devices other than F1/05 keep T2's "device XX is not connected" error.
- Attachments are cleared by every load (`load_file`/`load_files`) and by `clear`, kept by `reset` (our call). The frontend reattaches all tools after every successful Run and after adding/editing a tool while a program is loaded.
- Interrupt signals use the `interrupt <dd>` command from the interrupts feature (other branch). Until it is merged, the transport call exists, tests mock it, and a runtime error from the server is shown once per session in the tool tab as a warning (pt "Interrupções ainda não disponíveis neste backend" / en "Interrupts are not available in this backend yet"), never as a modal.
- Controller: config `{ device: 0x10, trigger: "change", keys: { [button]: KeyboardEvent.code } }`; buttons and bits: A 0, B 1, Select 2, Start 3, Up 4, Down 5, Left 6, Right 7; default keys `KeyX`, `KeyZ`, `ShiftLeft`, `Enter`, `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`; `Escape` refused with pt "Esc é reservado para sair da tela cheia" / en "Esc is reserved for leaving full screen"; a code already used moves to the new button (the old one becomes unmapped). Keys are captured only while the Screen tab panel has focus or the bottom panel is maximised on Screen; `preventDefault` on mapped keys then.
- Controller signalling: on keydown/keyup of a mapped key, update the byte; if the trigger matches (`press` = a bit went 0→1, `release` = 1→0, `change` = either), mark a send. At most once per animation frame: `device set <dd> <byte>` then `interrupt <dd>` (only if marked). Key repeat events (`event.repeat`) are ignored.
- Clock: config `{ device: 0x20, hz: 60, enabled: true }`, hz 1–1000 whole. While the run loop runs or the CPU is idle (not paused, not stopped), before each frame's batch: if `now - lastTick >= 1000/hz`, send `interrupt <dd>` once and set `lastTick = now` (extra due ticks coalesce). Counters shown in the tab: ticks sent, measured Hz over the last second.
- Device numbers: 2 hex digits, unique across the project's tools, not F1/05; the tab shows the derived channel (`dd >> 4`) as read-only text "channel N".
- Both tools use `PresetSelect` for their config (kinds `controller` and `clock`); built-in presets: Controller "Default keys", Clock "60 Hz".
- UI strings in both languages; no new dependencies; commit messages `[Feat]/[Test]`, **no Co-Authored-By or any Claude attribution line**. Agent B's worktree and ports; API tests with the stock `api.exe`.

## Baseline
The end of the tools framework plan (take the numbers then).

## Review Focus
1. **`RD` on a latch never waits**, even with the run loop at MAX, and returns the latest `device set` value. Task 1.
2. **Reattach after Run:** Run twice; the second program still reads the controller. Task 2 (EditorPage test) and Task 1 (load clears).
3. **Typing in the editor or terminal never reaches the controller.** Task 2.
4. **Clock at 60 Hz with the run loop paused sends nothing; resumed, it does not burst** (coalesced). Task 3.
5. **Two tools with the same device number are refused** in the tab with a message, and nothing is attached twice. Task 2.

---

### Task 1: Attachable devices in the DLL and the `device` command

**Files:** `backend/lib/sic-xe/include/Devices.hpp` (`std::map<std::uint8_t, AttachedDevice> attached;` with `struct AttachedDevice { enum class Kind { Latch, Clock } kind; byte_t value = 0; };`), `backend/lib/sic-xe/src/Instructions.cpp` (RD/WD/TD branches), `SICXE.hpp/.cpp` (clear on load/clear; `attach/detach/set` methods), `backend/include/architecture/IArchictecture.hpp` (`virtual nlohmann::json device_command(const std::string& args) = 0;` or three typed methods — choose typed methods, our call: `attach_device(dd, kind)`, `detach_device(dd)`, `set_device(dd, value)`, `attached_devices()`), `backend/include/Simulator.hpp`, `backend/src/Simulator.cpp`, `backend/src/Server.cpp` (`^device (.*)$` then parse), `backend/docs/websocket-protocol.md`.
**Tests:** `test_load.cpp` (`device.*` cases: latch RD/TD/WD, clock RD/TD, unattached error unchanged, reserved F1/05, load clears, reset keeps), new API suite `ws-devices.js` (every command and every error string; RD on a latch inside `step 100`).

- [ ] Failing tests → implement → full CTest + API → commit `[Feat]: Attach latch and clock devices through the device command`.

### Task 2: The Controller tool

**Files:** create `frontend/src/lib/tools/controller.ts` (pure logic: byte from pressed set, trigger edges, key-map editing rules) + test, `frontend/src/components/tools/ControllerTab.tsx` + test; register the kind in the registry; extend `ToolContext` with what it needs (simulator transport `device`/`interrupt`, `screenFocused` flag); `Simulator.ts` + transport (`device(args)`, `interrupt(dd)`); `EditorPage.tsx` (reattach after Run and on tool change; key capture tied to the Screen tab focus/maximised state from the bottom-panel plan); i18n.
**Tab content:** device number field (validated), trigger select, the 8 buttons each with its key and a "Change" button that waits for the next key (Esc cancels the capture without leaving full screen), live byte (8 boxes), `PresetSelect`.

- [ ] Failing tests (logic: edges per trigger, repeat ignored, Esc refused, code moves between buttons; tab: renders, edits config; EditorPage: after Run, `device attach 10 latch` sent; keydown with Screen focused sends `device set 10 01` + `interrupt 10` once per frame; with the editor focused nothing is sent; duplicate device number refused) → implement → vitest/tsc/lint → commit `[Feat]: Add the Controller tool`.

### Task 3: The Clock tool

**Files:** `frontend/src/lib/tools/clock.ts` (+ test: due/coalescing logic with an injected clock), `frontend/src/components/tools/ClockTab.tsx` (+ test), registry, the run loop hook point (`runLoop.ts`: an optional `beforeBatch(now)` callback the page supplies; keep the loop generic), `EditorPage.tsx`, i18n.

- [ ] Failing tests (60 Hz → one interrupt per ≥16.67 ms; paused → none; resume after 5 s → exactly one; disabled → none; idle CPU still ticks; hz validation) → implement → vitest/tsc/lint → commit `[Feat]: Add the Clock tool`.

## Report back (fixed format)
1. Tasks and commits. 2. CTest/API/vitest/tsc/lint vs baseline. 3. Deviations with reasons. 4. Open problems (Review Focus not verified; headless-Edge smoke: add a Controller and a Clock, Run, see the attach commands in the WebSocket log). 5. `git diff --stat <commit before Task 1>..HEAD`.
