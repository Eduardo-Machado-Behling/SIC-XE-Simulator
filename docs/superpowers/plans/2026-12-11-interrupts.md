# SIC/XE Interrupts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Beck's interrupt model on our SIC/XE CPU: the status word, four classes with work areas, masking, pending interrupts and nesting, `LPS`/`STI`/`STSW`/`SVC`, privileged instructions, the interval timer with a configurable time base, IDLE, device signals, and their display; plus a second default project "Interrupts" with a tour.

**Architecture:** Everything SIC/XE-specific lives in the DLL. The interval timer, its tick counter and the pending set are **internal pseudo-registers** (`TIMER`, `TICKS`, `PEND`) written through `RegisterWrite`, so the frontend sees them and Step Back undoes them through the event log. A boundary check after every instruction, and at the start of every `step(count)`, takes the highest-priority unmasked pending interrupt by storing SW/PC/registers in the class's work area and loading the new SW/PC from it. The host only gains commands (`interrupt`, `timerbase`) and passes signals in.

**Tech Stack:** C++20 (host `backend/src`, SIC/XE DLL `backend/lib/sic-xe`), CTest (`test_load.cpp` `Machine` harness), Node API tests, Next.js / React 19 / TypeScript, Vitest + Testing Library.

**Spec:** [2026-12-11-interrupts-design.md](../specs/2026-12-11-interrupts-design.md) — read it fully first; this plan does not repeat its tables. Beck: `resources/parsed/system-software-…-beck….md` §6.2.1 (~line 17300) and Appendix C (~line 24630); the PDF in `resources/` page 519 has the SW table.

## Global Constraints

- Every rule in the spec's "The model" section is binding, including every "our call". Where this plan and the spec disagree, the spec wins; report it.
- Bit 0 = MSB of the 24-bit SW. MODE `0x800000`, IDLE `0x400000`, ID bits 2–5, CC bits 6–7 (`SW[0] & 0x03`; `<` 00, `=` 01, `>` 10), MASK I/II/III/IV `0x008000`/`0x004000`/`0x002000`/`0x001000`, ICODE = low byte.
- Work area base `w` = `0x100` (I), `0x130` (II), `0x160` (III), `0x190` (IV); `w+0` new SW, `w+3` new PC, `w+6` old SW, `w+9` old PC, `w+0xC` A X L B S T (3 bytes each) then F (6 bytes). `LPS m` loads the 30 bytes at m in the order SW, PC, A, X, L, B, S, T, F.
- After load, reset and clear: SW = `0x800000`, `TIMER` = 0, `TICKS` = 0, `PEND` = 0.
- `PEND` value layout (our call for this plan, as numeric masks of the 24-bit value): class I = `0x000001`, class II = `0x000002`, class III = `0x000004`, I/O channel c (0–F) = `0x000100 << c` (channel 0 = `0x000100` … channel F = `0x800000`). Document it in the register's description string.
- Existing programs that never touch SW/LPS/work areas must behave as today. Expected visible differences only: SW reads `0x800000` after load, and CC lives in bits 6–7. Update every existing test that asserted the old SW/CC bytes, and list them in the report.
- New WebSocket commands: `interrupt <1–2 hex digits>` and `timerbase <1–1000000>`, with the spec's error messages. New events: `InterruptTaken {class, icode, from, to}`, `CpuIdle`. New run-stop message for the idle dead-end (spec).
- UI strings in both languages in `frontend/src/lib/i18n.tsx`; no new dependencies; commit messages `[Feat]/[Fix]/[Test]/[Docs]`, **no Co-Authored-By or any Claude attribution line**.
- Runs on the branch that has T1+T2, T8 and T4 (agent A's `feat/exec` after T4, or a branch rebased on them). Use the real names from those features.

## Baseline

Take the counts at the start (CTest, API tests with a renamed `api.exe` + `API_BIN` because Application Verifier slows `api.exe`, frontend, lint). Lint's pre-existing `set-state-in-effect` error and 2 warnings stay; add none.

## Review Focus

1. **Nothing changes for old programs:** every existing CTest/API/frontend test passes after the SW/CC move except the ones that asserted raw SW bytes, which are updated, not deleted. Task 1.
2. **Nested interrupts and LPS round trip:** an I/O handler interrupted by the timer returns to the I/O handler with `LPS 166`, then to the program with `LPS 196`; every register, CC and PC equal their values before the first interrupt. Task 2/3 test reproducing Beck Fig. 6.6.
3. **Pending while masked:** a signal raised with class IV masked fires exactly once when an `LPS` unmasks it, and two channels pending at once fire lowest channel first, one after the other. Task 2.
4. **Step Back across an entry, and external input:** stepping back over an instruction plus the entry after it restores SW, PC, registers, the work area bytes, `TIMER`/`TICKS`/`PEND`; input typed while paused keeps its `PEND` bit after a Step Back. Task 4.
5. **Idle:** an idle CPU with class IV unmasked wakes on `interrupt 10` and runs the handler; with class IV masked the run stops with the dead-end message instead of polling forever. Task 3 (backend) and Task 5 (run loop).

---

### Task 1: Status word layout, internal registers, privileged flags

**Files:**
- Modify: `backend/lib/sic-xe/src/Instructions.cpp:23-26` and every CC reader/writer there (`set_condition_code`, `condition_code`).
- Modify: `backend/include/architecture/RegisterDescription.hpp` (`RegisterType::INTERNAL`), the serializer that sends `info.registers` to the client (find it with `grep -rn "registers" backend/src/*Serializer*`; send the type, e.g. `"type":"internal"`).
- Modify: `backend/lib/sic-xe/src/SICXE.cpp` (register list: add `TIMER` (id 100), `TICKS` (101), `PEND` (102), width 3, type `INTERNAL`; SW initial value in `reset`/`clear`/load paths).
- Modify: `backend/lib/sic-xe/include/InstructionTable.hpp`: `InstructionFlags::Privileged` on HIO, LPS, RD, SIO, SSK, STI, STSW, TD, TIO, WD (Appendix A "P" notes); do not reorder rows.
- Test: `backend/lib/sic-xe/test/test_load.cpp` (+ registrations), existing tests that asserted SW bytes.

**Interfaces:**
- Produces: `RegisterType::INTERNAL`; registers `TIMER`, `TICKS`, `PEND` readable/writable through `RegisterAccessor` like `SW`; client register info carries the type.

- [ ] **Step 1: Failing tests:** `sw_after_load_is_supervisor_masked` (SW bytes `80 00 00`); `cc_lives_in_bits_6_7` (after load SW byte 0 is `0x80`; `COMP` of equal values → byte 0 `0x81`, less → `0x80`, greater → `0x82`; bytes 1–2 unchanged; `JEQ`/`JLT`/`JGT` still branch correctly); `internal_registers_exist` (`TIMER`, `TICKS`, `PEND` in `info().registers` with type INTERNAL, all 0 after load).
- [ ] **Step 2: Run** `cmake --build backend/build --target sicxe_load_tests && ctest --test-dir backend/build -R "sw-|cc-|internal-" --output-on-failure` → FAIL.
- [ ] **Step 3: Implement.** Move CC, add the registers and the type, set the initial SW, add the Privileged flags.
- [ ] **Step 4: Full CTest + API tests.** Fix tests that asserted the old SW bytes (update the expected bytes; keep what they check). Run `ctest --test-dir backend/build --output-on-failure` and the API suite → all PASS.
- [ ] **Step 5: Commit** `[Fix]: Keep CC in status word bits 6-7 and start in supervisor mode` (one commit for this task is fine; mention the internal registers and privileged flags in the body).

---

### Task 2: Interrupt entry, LPS, STSW, SVC, program interrupts, privilege

**Files:**
- Create: `backend/include/architecture/events/InterruptTaken.hpp`, `backend/src/architecture/events/InterruptTaken.cpp` (non-mutating, like `ProgramHalted`; register the `.cpp` in host and DLL source lists).
- Create: `backend/lib/sic-xe/include/Interrupts.hpp`, `backend/lib/sic-xe/src/Interrupts.cpp`: constants (work-area bases, SW masks), `raise(cls, icode)`, `pending_unmasked()`, `take(...)` (the entry sequence), and the `PEND` bit helpers. Keep `SICXE.cpp` lean.
- Modify: `backend/lib/sic-xe/src/Instructions.cpp` (make `LPS`, `STSW`, `SVC` executable; `STI` comes in Task 3), `InstructionTable.hpp` `executable` flags for LPS/STSW/SVC, `backend/lib/sic-xe/src/SICXE.cpp` (`step(count)`: boundary checks), `DecodedInstruction` (privilege check before any write; program-fault classification), and wherever division happens (division by zero → class II code 04 when unmasked).
- Test: `test_load.cpp`.

**Interfaces:**
- Consumes: Task 1's registers.
- Produces: `InterruptTaken` event; `SICXE` methods used by Task 3: `void raise_io(std::uint8_t device)` (sets channel `device >> 4` in `PEND` through a `RegisterWrite`), and the boundary check `bool take_pending_interrupt()` (returns true if an entry happened).

- [ ] **Step 1: Failing tests** (each assembles a small program with `ORG 0x100`/`0x130`/`0x190` work areas, as in the spec's example; helper to read a register as unsigned):
  - `svc_enters_and_lps_returns`: work area I new SW `0x800000` (supervisor, everything masked inside the handler); the program enables all classes with `LPS` on a block whose SW is `0x80F000`, does `LDA #5`, `SVC 3`; the handler stores ICODE (from old SW at `0x106`) into a word and returns with `LPS 0x106`. After running to HALT: the word = 3, A = 5, the old PC at `0x109` = the address after SVC, and exactly one `InterruptTaken {class:1, icode:3}`.
  - `svc_masked_stays_pending`: same with MASK all 0 → no entry, `PEND` bit 0 set; then an `LPS` that unmasks I → the entry happens at that boundary.
  - `privileged_in_user_mode`: program LPS's into user mode (MODE 0) with class II unmasked and runs `RD` → class II entry, ICODE 01, saved PC = after RD; with class II masked → the run stops with the error message the plan's reviewer can compare to the current one for privileged use (define it: "privileged instruction in user mode").
  - `illegal_opcode_saves_its_own_address`: a `BYTE X'FF'`-style illegal opcode with class II unmasked → ICODE 00, old PC = the faulting address; masked → today's "Unknown opcode" stop unchanged.
  - `division_by_zero_code_04`: unmasked → ICODE 04, A unchanged; masked → today's behavior.
  - `two_io_channels_lowest_first`: raise devices `20` and `10` while masked, unmask with `LPS` → two entries in a row (channel 1 then 2), each handler run once, `PEND` 0 at the end.
  - `nested_timer_inside_io_like_fig_6_6` belongs to Task 3 (needs STI).
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement.** Boundary check placement: right after each executed instruction (before T4's breakpoint check) and once at the start of `step(count)` (where a single Step that takes an entry stops without executing; a batch may return 0 executed). SVC and synchronous program faults set their `PEND` bit at the instruction and are taken at the next boundary in the same call. Every state change goes through `RegisterAccessor`/`MemoryAccessor` writes (events). The entry emits its memory writes (old SW, old PC, registers), then its register writes (SW, PC, `PEND`), then `InterruptTaken`. All of them come after the interrupted instruction's `InstructionExecuted`, so T8's walk-back undoes them together with that instruction.
- [ ] **Step 4: Pass** these tests, then all of CTest and the API suite.
- [ ] **Step 5: Commit** `[Feat]: Take SVC, program and I/O interrupts through Beck's work areas`.

---

### Task 3: Interval timer, time base, IDLE, device signals, commands

**Files:**
- Modify: `Instructions.cpp` (`STI` executable), `SICXE.cpp` (`TICKS`/`TIMER` per executed instruction with time base N; IDLE handling and `CpuIdle`; the dead-end), `IArchictecture.hpp` (`virtual void raise_io(std::uint8_t device) = 0; virtual void set_timer_base(std::uint32_t n) = 0;`), `Simulator.hpp/.cpp` (`interrupt(std::uint8_t)`, `timer_base(std::uint32_t)` returning event batches), `Server.cpp` (commands `^interrupt ([0-9A-Fa-f]{1,2})$`, `^timerbase ([0-9]{1,7})$` with range check, and the plain-`interrupt`/bad-argument errors), T2's `input` path (also `raise_io(0xF1)`).
- Create: `backend/include/architecture/events/CpuIdle.hpp/.cpp`.
- Test: `test_load.cpp`; a new API suite `backend/tests/api/test/suites/ws-interrupts.js`.

**Interfaces:**
- Consumes: Task 2's `raise_io`, boundary check.
- Produces: commands `interrupt <dev>` (result: `{"pending": <PEND value>, "events": [...]}` or the batch shape the other commands use; pick the existing convention and say which) and `timerbase <n>`; event `CpuIdle`; the dead-end error string from the spec.

- [ ] **Step 1: Failing tests:**
  - `timer_counts_instructions_with_base`: `STI` with 3, base 1 → class III entry after exactly 3 more instructions; base 2 → after 6. `TICKS` resets on `STI`.
  - `timer_stops_while_idle`.
  - `nested_timer_inside_io_like_fig_6_6`: I/O handler (class IV entry from `raise_io(0x10)`) sets `STI 1`; the timer interrupts the I/O handler; `LPS 0x166` returns into the I/O handler, `LPS 0x196` to the program; all registers and CC equal their pre-interrupt values (Review Focus 2).
  - `idle_wakes_on_io`: program LPS's an SW with IDLE=1 and IV unmasked; `step(10)` returns 0 with one `CpuIdle`; `raise_io(0x10)` then `step(10)` → entry, handler runs.
  - `idle_with_io_masked_stops`: the dead-end error.
  - API `ws-interrupts.js`: `interrupt 10` returns the pending set; `interrupt G1` / `interrupt` / `interrupt 123` → the error; `timerbase 0` / `timerbase 1000001` → error, `timerbase 5` ok; `input A` raises channel F (visible in `PEND`).
- [ ] **Step 2–4:** fail, implement, pass + full CTest + API.
- [ ] **Step 5: Commit** `[Feat]: Add the interval timer, IDLE and device interrupt signals`.

---

### Task 4: Step Back and breakpoints across interrupts

**Files:** T8's `EventManager::undo_instruction` / `instruction_undone`, T4's breakpoint check, `SICXE.cpp`; tests in `test_load.cpp` and the step-back API suite.

- [ ] **Step 1: Failing tests:**
  - `step_back_undoes_entry_with_instruction`: run until just after an SVC entry; one Step Back restores SW, PC, A–T, the work-area bytes and `PEND`.
  - `step_back_keeps_external_signal`: pause, `interrupt 10` (or `input`), Step Back once → the channel bit is still set in `PEND`, and the next Step takes the entry.
  - `breakpoint_on_handler_first_line`: a breakpoint on the I/O handler's first instruction stops the batch right after the entry.
  - `single_step_takes_only_the_entry`: with an interrupt pending at the start, `step(1)` returns 0 executed, emits `InterruptTaken`, PC = handler.
- [ ] **Step 2–4:** fail, implement (external `PEND` raises are recorded so `instruction_undone` ORs them back; the T8 unit walk includes trailing entry writes), pass + full suites.
- [ ] **Step 5: Commit** `[Feat]: Step back and stop at breakpoints across interrupt entries`.

---

### Task 5: Frontend: events, run loop, the Interrupts section, terminal

**Files:**
- Modify: `frontend/src/lib/simulator/ExecutionEvent.ts` (`InterruptTaken`, `CpuIdle`), `ArchitectureInfo.ts` (register `type`), the run loop (`runLoop.ts`: `InterruptTaken` and `CpuIdle` count as progress; idle keeps polling once per frame; the dead-end error stops it like other errors), `RegisterTable.tsx` (skip internal registers), the transport + `Simulator.ts` (`interrupt(device)`, `timerBase(n)`), `Console.tsx` event lines (the spec's "⚡" line), `EditorPage.tsx` (terminal command `interrupt <dev>` + help line; send `timerbase` after every successful Run and on change), `frontend/src/lib/i18n.tsx`.
- Create: `frontend/src/components/InterruptsPanel.tsx` (+ test) in the CPU tab below the registers: decoded SW (MODE user/supervisor, IDLE, ID, CC as `<`/`=`/`>`, MASK as four toggles-looking read-only marks I II III IV, ICODE hex), `TIMER` (decimal and hex), `PEND` (classes and channels lit), and the editable time-base field (same validation style as the speed panel: whole numbers 1–1,000,000; bad input restores the previous value).
- Create/modify: the time base stored per project next to the link settings (extend `linkSettings.ts` with `timerBase` defaulting to 1, or a sibling module; say which).
- Test: `ExecutionEvent.test.ts`, `runLoop.test.ts`, `InterruptsPanel.test.tsx`, `Console` event-line test, an EditorPage test for `interrupt 10` and for sending `timerbase` after Run.

- [ ] Steps: failing tests → implement → `npm test` + `npm run lint` (baseline only) → commit `[Feat]: Show interrupts in the CPU tab and the terminal`.

---

### Task 6: The "Interrupts" default project, the tour and the doc

**Files:**
- Create: `frontend/src/lib/simulator/defaultInterruptsSource.ts` (`DEFAULT_INTERRUPTS_SOURCE`), `interruptsProjectFiles()` next to `defaultProjectFiles()`; `frontend/src/app/page.tsx` creates the "Interrupts" project on the first visit next to the existing one (follow how the first project is created there; both tests in `page.test.tsx` updated).
- Create: `docs/interrupts.md` (the model in one page, the work-area picture, LPS, a walk-through of the tour).
- Test: `backend/tests/api/test/suites/default-sources.js` (run the tour to HALT through the WebSocket with fixed input and check its output and final values), `page.test.tsx`.

The tour (`interrupts.asm`), commented like the macro tour, in this order: prestore the SVC (0x100) and I/O (0x190) and timer (0x160) work areas with `ORG`; enable with `LPS`; a main loop that counts in a word; an I/O handler (channel F) that reads one typed byte with `RD` and echoes it with `WD`, ending on X'00'; an `SVC 3` whose handler prints a fixed message with `WD`; `STI` to end the program through the timer handler (`HALT` inside it). State the expected output and final values in its header. Also show (in comments) a code-00 handler that ends the program instead of retrying.

- [ ] Steps: failing API/page tests → write the tour, the project creation and the doc → all suites → commit `[Docs]: Add the Interrupts project, its tour and the interrupts doc`.

---

## Report back (fixed format)

1. Tasks done, with commit hashes.
2. Test results vs baseline: CTest, API tests, frontend tests, lint; the list of pre-existing tests whose expected SW bytes changed.
3. Deviations from the plan or the spec, each with the reason (including event order at an entry, the `interrupt` result shape, where the time base is stored).
4. Open problems or doubts (Review Focus items not verified).
5. `git diff --stat <commit before Task 1>..HEAD`.
