# Run to HALT and Terminal I/O Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a program run continuously, at a speed the user picks, from Continue until HALT, Pause, an error, or an RD waiting for input. Make RD, WD and TD talk to the terminal.

**Architecture:**
- **Backend.** The DLL executes instructions in batches, `IArchitecture::step(count)`, and stops early on HALT or on an RD with no input. Three new events cross to the frontend: `ProgramHalted`, `InputRequested` and `DeviceWrite`. RD, WD and TD use a `Devices` object the DLL passes in `ExecutionContext`: an input queue for device F1, with output to device 05 sent as an event. The WebSocket protocol gains `step <n>` and `input <text>`.
- **Frontend.** A run loop sends one `step <n>` per animation frame, with n set by the speed panel. The panel is fixed above the registers. While the program waits for input, the terminal reads the next line as input for the program.

**Tech Stack:** C++20 (host, plus the SIC/XE DLL in `backend/lib/sic-xe`), nlohmann/json, CTest. Next.js / React 19 / TypeScript, Vitest with Testing Library, and the Node API tests in `backend/tests/api`.

**Spec:** [2026-12-10-final-video-features.md](../specs/2026-12-10-final-video-features.md), items T1 and T2 and decisions D1–D3. The speed panel's approved look is in [2026-12-10-speed-panel-preview.html](../specs/2026-12-10-speed-panel-preview.html).

## Global Constraints

- D1: **Run** stays assemble-and-load. A separate **Continue/Pause** button runs the program, with shortcut **F8**. Step (F10) and Reset keep working as they do today.
- D2: Beck's devices. **F1 is input, 05 is output.** TD on F1 or 05 sets CC to `<` (ready). RD, WD or TD on any other device, RD on 05, or WD on F1 throw `std::runtime_error("device XX is not connected")`, where XX is two uppercase hex digits.
- D3: speeds are **instructions per second**. Presets are **1, 10, 100, 5000, 10000, MAX**. The slider is logarithmic from 1 to 10000, with MAX as the last notch. The editable field takes a whole number from 1 to 10000, or `max` in any case. The panel is a fixed section in the CPU tab, **above the registers**, with the title "Velocidade" (pt) / "Speed" (en). Default speed: **100**.
- Each submitted input line is sent as its characters, one byte each, **followed by X'00'**, Beck's end-of-record (RDREC's `COMPR A,S` test). A character above U+00FF is rejected with "input must be Latin-1".
- `step <n>` accepts 1 ≤ n ≤ 10000. Plain `step` means `step 1`. Anything else is the error "step count must be between 1 and 10000".
- A batch never runs past HALT or past an RD that is waiting for input. It returns what it executed.
- Run-loop batch sizes: speed × elapsed time, capped at **1000** per request. MAX always requests 1000. One Continue **pauses automatically after 1,000,000 instructions**, with a message.
- While running, the terminal shows only program output (`DeviceWrite`) and the stop reason, never the per-instruction trace. A single Step still prints the full trace.
- Every new UI string exists in both languages in `frontend/src/lib/i18n.tsx`. No new dependencies. Follow the existing Tailwind zinc style (see `RegisterTable.tsx`).
- Commit messages follow the repo style (`[Feat]: …`, `[Test]: …`), with **no Co-Authored-By line**.
- `normalizeExecutionEvent` throws on unknown event types. So between Task 1 and Task 3, a Step that reaches HALT fails in the app. **Tasks 1–3 go into master together**: keep them on one branch and don't deploy in between.

## Baseline (pre-flight, 2026-12-10)

- CTest: 135/135 pass (`ctest --test-dir backend/build --output-on-failure`). Build one target with `cmake --build backend/build --target <sicxe_load_tests|sicxe_macro_tests|sicxe_linker_tests|sic-xe_tests|api>`.
- API tests: 148/148 pass (`cd backend/tests/api && API_TEST_PORTS=18440-18449 npm test`).
- Frontend: 276/276 (`cd frontend && npm test`). `EditorPage.linker.test.tsx` (rename test, line 255) is flaky under load: if only it fails, re-run that file alone (`npx vitest run src/components/EditorPage.linker.test.tsx`) before treating it as a failure.
- Lint: `npm run lint` already fails with **1 error** (`EditorPage.tsx:252`, `react-hooks/set-state-in-effect`) and 2 warnings (unused imports in `src/app/editor/[projectId]/page.tsx`). "Lint passes" in this plan means **no new errors or warnings beyond these**. Do not fix them here.

## Review Focus

1. **An endless loop at MAX** (`LOOP J LOOP`): the page stays responsive, Pause stops it within a frame, and it pauses on its own after 1,000,000 instructions. Test in Task 6.
2. **Pause while a batch is in flight:** that batch's events are still applied, and no further batch is sent. Test in Task 6.
3. **Reset, Run or Clear while running:** the loop stops before the command runs, and a batch that arrives afterwards is dropped, not applied over the new state. Test in Task 6 (a generation counter).
4. **Input with a character above U+00FF, or an empty line:** the first is rejected with a message, and the empty line sends only X'00'. Tests in Task 2 (server) and Task 7 (the terminal sends the raw, untrimmed line).
5. **A speed typed as 0, -5, 99999, `abc` or an empty string:** out-of-range numbers are clamped to 1–10000, and text that isn't a number restores the previous value. A change made while running applies from the next frame. Tests in Task 4.

---

### Task 1: Batched step and HALT reporting (backend)

**Files:**
- Create: `backend/include/architecture/events/ProgramHalted.hpp`, `backend/src/architecture/events/ProgramHalted.cpp`
- Modify: `backend/include/architecture/IArchictecture.hpp` (`step`), `backend/lib/sic-xe/include/SICXE.hpp`, `backend/lib/sic-xe/src/SICXE.cpp:122-142`, `backend/include/Simulator.hpp`, `backend/src/Simulator.cpp:104-117`, `backend/src/Server.cpp:120-129` and `:227-231`
- Test: `backend/lib/sic-xe/test/test_load.cpp`, registered in `backend/lib/sic-xe/CMakeLists.txt` with `add_sicxe_load_test`; `backend/tests/api/test/suites/` (a new suite file, required from `api.test.js` the same way as the others)

**Interfaces:**
- Produces:
  - `virtual std::size_t IArchitecture::step(std::size_t count) = 0;`, which returns the number of instructions executed.
  - `EventBatch Simulator::step(std::size_t count = 1);`
  - The event `ProgramHalted`, serialized as `{"type":"ProgramHalted"}`. Its `mutates()` returns false, and `commit` and `restore` do nothing. Same class shape as `InstructionExecuted`.
  - The WebSocket command `step <n>`.

- [ ] **Step 1: Write the failing tests** in `test_load.cpp`:

```cpp
TEST(step_count_stops_at_halt) {
  Machine m;
  std::string src = "PROG START 0\n LDA #1\n ADD #2\n HALT\n END PROG\n";
  m.arch.load_file(src);
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(10) == 3);                       // LDA, ADD, HALT, then stops
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(countEvents(ev, "ProgramHalted") == 1);
  CHECK(Word::from_bytes(m.registerAccessor.read("A")).as_unsigned() == 3);
  const std::size_t after = m.events.size();
  CHECK(m.arch.step(5) == 0);                        // halted: nothing runs, no events
  CHECK(m.events.size() == after);
}
TEST(step_count_runs_exactly_n) {
  Machine m;
  std::string src = "PROG START 0\nLOOP J LOOP\n END PROG\n";
  m.arch.load_file(src);
  CHECK(m.arch.step(250) == 250);
}
```

Add the helper `static int countEvents(const nlohmann::json& events, const char* type)` next to `firstEvent`.

- [ ] **Step 2: Run them and check they fail**

Run: `cmake --build backend/build --target sicxe_load_tests && ctest --test-dir backend/build -R "sicxe\.load\.step-count" --output-on-failure`
Expected: a compile error (`step` takes no argument).

- [ ] **Step 3: Implement**
  - `SICXE::step(count)`: loop the current single-step body up to `count` times. After executing HALT, emit `ProgramHalted` through `m_instructionExecutor` and stop. If already halted, return 0 without emitting anything.
  - `Simulator::step(count)` passes the count to the DLL.
  - Server: replace the `^step$` pattern with `^step(?: ([0-9]{1,6}))?$`, and reject counts outside 1..10000 (message in Global Constraints).
  - `reset()`, `clear()` and loads still clear `m_halted`, as they do now.

- [ ] **Step 4: Run them and check they pass**, then run the whole backend suite

Run: `ctest --test-dir backend/build --output-on-failure`
Expected: all pass. The existing single-step callers now pass 1.

- [ ] **Step 5: API test.** New suite `step.test.js`, following `suites/`:
  - after loading a 3-instruction program ending in HALT, `step 10` returns an event array with exactly one `ProgramHalted`;
  - `step 0` and `step 10001` return an error whose message is "step count must be between 1 and 10000";
  - plain `step` still works.

Run: `cmake --build backend/build && cd backend/tests/api && API_TEST_PORTS=18440-18449 npm test` (the suite starts its own `backend/bin/api.exe`, so rebuild first; no server needs to be running). Expected: PASS, 148 + the new tests.

- [ ] **Step 6: Commit** `[Feat]: Step several instructions per command and report HALT`

---

### Task 2: Devices F1 and 05 (backend)

**Files:**
- Create: `backend/lib/sic-xe/include/Devices.hpp`, `backend/include/architecture/events/InputRequested.hpp` and `DeviceWrite.hpp`, with their `.cpp` files in `backend/src/architecture/events/`
- Modify: `backend/include/architecture/ExecutionContext.hpp`, `backend/lib/sic-xe/src/DecodedInstruction.cpp:326-340` and its header, `backend/lib/sic-xe/src/Instructions.cpp:349,356,358` (remove those three `DEFINE_UNIMPLEMENTED_INSTRUCTION` lines and implement them), `SICXE.hpp/.cpp`, `IArchictecture.hpp`, `Simulator.hpp/.cpp`, `Server.cpp` (patterns and switch)
- Test: `test_load.cpp`, plus the API suite from Task 1

**Interfaces:**
- Consumes: `IArchitecture::step(count)` and `ProgramHalted` from Task 1.
- Produces:
  - `struct Devices { std::deque<byte_t> input; architecture::events::InstructionExecutor& events; };` with `constexpr std::uint8_t INPUT_DEVICE = 0xF1, OUTPUT_DEVICE = 0x05;`, in `Devices.hpp`.
  - `ExecutionContext` gains `Devices* devices = nullptr;`. `Devices` is only forward-declared in the host header.
  - `std::optional<std::uint32_t> DecodedInstruction::value_operand() const`, the operand when it's a `ValueOperand`.
  - `virtual void IArchitecture::provide_input(const std::vector<std::uint8_t>& bytes) = 0;`
  - `EventBatch Simulator::input(const std::string& text);`
  - The events:
    - `InputRequested`, serialized as `{"type":"InputRequested","device":241}`;
    - `DeviceWrite`, serialized as `{"type":"DeviceWrite","device":5,"byte":<0-255>}`.

    Neither changes state (`mutates()` false).
  - The WebSocket command `input <text>`, matched by `^input(?: (.*))?$`. With no text, the input is the empty line.

- [ ] **Step 1: Write the failing tests** in `test_load.cpp`. Beck's devices are memory bytes, as in Fig. 2.5:

```cpp
// echo: reads F1 until X'00', writes each byte to 05, then HALT
static const char* ECHO =
  "ECHO START 0\nLOOP TD IN\n JEQ LOOP\n RD IN\n COMP #0\n JEQ DONE\n"
  " WD OUT\n J LOOP\nDONE HALT\nIN BYTE X'F1'\nOUT BYTE X'05'\n END ECHO\n";
TEST(rd_without_input_waits_without_executing) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.step(2);                                    // TD, JEQ (ready, so it falls through)
  const auto pc = Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned();
  const std::size_t from = m.events.size();
  CHECK(m.arch.step(100) == 0);                      // RD with an empty F1: stops
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(countEvents(ev, "InputRequested") == 1);
  CHECK(countEvents(ev, "InstructionExecuted") == 0);
  CHECK(Word::from_bytes(m.registerAccessor.read("PC")).as_unsigned() == pc);
}
TEST(echo_writes_input_to_device_05) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.provide_input({'O', 'K', 0x00});
  const std::size_t from = m.events.size();
  m.arch.step(1000);
  const nlohmann::json ev = m.events.events_since(from);
  CHECK(bytesWritten(ev, 0x05) == std::vector<int>{'O', 'K'});
  CHECK(countEvents(ev, "ProgramHalted") == 1);
}
TEST(unknown_device_is_an_error) {
  Machine m; std::string s = "P START 0\n WD D\nD BYTE X'07'\n END P\n"; m.arch.load_file(s);
  bool threw = false;
  try { m.arch.step(1); } catch (const std::runtime_error& e) { threw = contains(e.what(), "device 07 is not connected"); }
  CHECK(threw);
}
TEST(reset_discards_pending_input) {
  Machine m; std::string s = ECHO; m.arch.load_file(s);
  m.arch.provide_input({'X', 0x00});
  m.arch.reset();
  m.arch.step(2);
  CHECK(m.arch.step(100) == 0);                      // waits again: the queue was emptied
}
```

Helper: `static std::vector<int> bytesWritten(const nlohmann::json& events, int device)`.

- [ ] **Step 2: Run them and check they fail** (`ctest … -R "sicxe\.load\.(rd|echo|unknown|reset-discards)"`): they don't compile (`provide_input` is missing).

- [ ] **Step 3: Implement**
  - `SICXE` owns a `Devices m_devices{{}, m_instructionExecutor};` and passes `&m_devices` into `DecodedInstruction::execute(Devices*)`, which fills `context.devices`.
  - Before executing, `SICXE::step` checks: if the mnemonic is `RD`, `value_operand() == INPUT_DEVICE` and `m_devices.input` is empty, emit `InputRequested{0xF1}` and stop the batch, leaving the PC unchanged.
  - RD pops one byte into the rightmost byte of A. WD emits `DeviceWrite` with the rightmost byte of A. TD sets CC `<`. Device errors are as in Global Constraints.
  - `reset()`, `clear()` and `load_files()` empty the input queue.
  - `Simulator::input` decodes the UTF-8 text and rejects code points above 0xFF ("input must be Latin-1"). It appends 0x00, then calls `provide_input`.
  - Server: the `input` pattern, answered with the batch's events (an empty array is fine).

- [ ] **Step 4: Run the whole backend suite and check it passes** (`ctest --test-dir backend/build --output-on-failure`).

- [ ] **Step 5: API test.** Add to the suite:
  - `input OK` followed by `step 1000` on the echo program gives `DeviceWrite` bytes 79 and 75, then `ProgramHalted`;
  - `input` with no text sends only X'00' (the echo halts with no output);
  - `input ç` is accepted as 0xE7, and `input €` returns "input must be Latin-1".

  Run: `cmake --build backend/build && cd backend/tests/api && API_TEST_PORTS=18440-18449 npm test` (the suite starts its own `backend/bin/api.exe`, so rebuild first; no server needs to be running). Expected: PASS.

- [ ] **Step 6: Commit** `[Feat]: Connect RD, WD and TD to devices F1 and 05`

---

### Task 3: Frontend events and transport

**Files:**
- Modify: `frontend/src/lib/simulator/ExecutionEvent.ts` (types and `normalizeExecutionEvent`), `frontend/src/lib/transport/SimulatorTransport.tsx:14`, `frontend/src/lib/transport/WebTransport.tsx:261`, `frontend/src/lib/simulator/Simulator.ts:20`, and `frontend/src/components/Console.tsx` (`eventLines`)
- Test: `frontend/src/lib/simulator/ExecutionEvent.test.ts`, `frontend/src/components/Console.test.tsx`

**Interfaces:**
- Consumes: the wire events and commands from Tasks 1 and 2.
- Produces:
  - Event types: `{ type: "ProgramHalted" }`, `{ type: "InputRequested"; device: number }`, `{ type: "DeviceWrite"; device: number; byte: number }`.
  - `step(count?: number): Promise<ExecutionEvent[]>`, which sends `step` when count is undefined and `step <count>` otherwise.
  - `input(text: string): Promise<ExecutionEvent[]>`, which sends `input <text>`, or `input` for an empty line.
  - Both on the transport interface, `WebTransport` and `Simulator`.
  - `export function deviceText(byte: number): string` in `Console.tsx`: 0x0A and 0x00 become `"\r\n"`, 0x20–0x7E become the character, and anything else becomes `<NN>` (two uppercase hex digits).

- [ ] **Step 1: Write the failing tests**
  - Each of the three raw events normalizes to the types above.
  - `DeviceWrite` with a byte of 256 or -1 throws `TypeError`.
  - `deviceText(0x41) === "A"`, `deviceText(0x0A) === "\r\n"`, `deviceText(0x00) === "\r\n"`, `deviceText(0x07) === "<07>"`.
  - `eventLines` returns no trace line for `DeviceWrite`, because output is written raw (Task 7). It returns one "HALT" success line for `ProgramHalted`, and one warning line naming device F1 for `InputRequested`.

- [ ] **Step 2: Run and check they fail** (`cd frontend && npx vitest run src/lib/simulator/ExecutionEvent.test.ts src/components/Console.test.tsx`).
- [ ] **Step 3: Implement** the types, normalization, transport methods and `deviceText`.
- [ ] **Step 4: Run and check they pass**, then `npm test` in `frontend/`. Expected: all pass.
- [ ] **Step 5: Commit** `[Feat]: Read HALT, input requests and device output in the frontend`

---

### Task 4: Speed model

**Files:**
- Create: `frontend/src/lib/simulator/speed.ts`, `frontend/src/lib/simulator/speed.test.ts`

**Interfaces:**
- Produces:

```ts
export type Speed = number | "max";                    // instructions per second, 1..10000
export const SPEED_PRESETS: readonly Speed[];          // [1, 10, 100, 5000, 10000, "max"]
export const DEFAULT_SPEED: Speed;                     // 100
export const MAX_POSITION: number;                     // 101, the slider's MAX notch
export function speedToPosition(speed: Speed): number; // round(log10(v) / 4 * 100); "max" -> 101
export function positionToSpeed(position: number): Speed;
export function parseSpeed(text: string, previous: Speed): Speed;
export function stepsDue(speed: Speed, elapsedMs: number, carry: number): { count: number; carry: number };
export const MAX_BATCH = 1000;
export const AUTO_PAUSE_AFTER = 1_000_000;
```

- [ ] **Step 1: Write the failing tests** (`speed.test.ts`)
  - `speedToPosition(1) === 0`, `speedToPosition(10000) === 100`, `speedToPosition("max") === 101`.
  - `positionToSpeed(speedToPosition(v))` gives back v for v in `[1, 10, 100, 10000]`.
  - `parseSpeed("max", 100) === "max"`, `parseSpeed("MAX", 1) === "max"`, `parseSpeed("250", 100) === 250`.
  - `parseSpeed("0", 100) === 1`, `parseSpeed("-5", 100) === 1`, `parseSpeed("99999", 100) === 10000`.
  - `parseSpeed("abc", 42) === 42`, `parseSpeed("", 42) === 42`.
  - `stepsDue(100, 16, 0)` gives count 1 and carry ≈ 0.6.
  - `stepsDue(1, 16, 0)` gives count 0 and carry 0.016; after about 63 such frames the count reaches 1.
  - `stepsDue(10000, 1000, 0).count === 1000` (capped at `MAX_BATCH`).
  - `stepsDue("max", 16, 0).count === MAX_BATCH`.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement.** `stepsDue` adds `speed × elapsedMs / 1000` to the carry, takes the whole part capped at `MAX_BATCH`, and keeps the fraction.
- [ ] **Step 4: Run and check they pass.**
- [ ] **Step 5: Commit** `[Feat]: Add the speed model for continuous execution`

---

### Task 5: Speed panel above the registers

**Files:**
- Create: `frontend/src/components/SpeedPanel.tsx`, `frontend/src/components/SpeedPanel.test.tsx`
- Modify: `frontend/src/components/ExecutionView.tsx:17-34,72-73` (new props, with the panel before `RegisterTable`), and `frontend/src/lib/i18n.tsx` (`speed.title`, `speed.presets`, `speed.slider`, `speed.value`, `speed.unit`, `speed.max`, in pt and en)

**Interfaces:**
- Consumes: Task 4's `Speed`, `SPEED_PRESETS`, `speedToPosition`, `positionToSpeed` and `parseSpeed`.
- Produces: `export function SpeedPanel(props: { speed: Speed; onChange: (speed: Speed) => void }): JSX.Element`. `ArchProps` gains `speed: Speed` and `onSpeedChange: (speed: Speed) => void`.

Layout and copy follow the [preview](../specs/2026-12-10-speed-panel-preview.html):
- a header row with the title and the current speed (`100 instr/s`, or `MAX`);
- a six-column grid of preset buttons with `aria-pressed`;
- a row with an `<input type="range" min=0 max=101>` that has an `aria-valuetext`, and a text input with a `/s` suffix.

The text input commits on Enter or blur. Escape restores the previous value.

- [ ] **Step 1: Write the failing tests** (Testing Library with `user-event`)
  - Clicking the "5000" preset calls `onChange(5000)`.
  - With `speed={5000}`, that preset has `aria-pressed="true"` and the others `"false"`.
  - Typing `250` and pressing Enter calls `onChange(250)`.
  - Typing `abc` and pressing Enter calls nothing, and the field shows the old value again.
  - Moving the slider to 101 calls `onChange("max")`.
  - With `speed="max"`, the field shows `MAX`.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement `SpeedPanel` and place it** in the CPU tab above `RegisterTable`. Speed state lives in `EditorPage` (Task 6), so `ExecutionView` only passes it through.
- [ ] **Step 4: Run and check they pass**, then `npm test` and `npm run lint` in `frontend/`.
- [ ] **Step 5: Commit** `[Feat]: Add the speed panel above the registers`

---

### Task 6: Run loop and the Continue/Pause button

**Files:**
- Create: `frontend/src/lib/simulator/runLoop.ts`, `frontend/src/lib/simulator/runLoop.test.ts`
- Modify:
  - `frontend/src/components/TopBar.tsx:13-24` (props and the button);
  - `frontend/src/components/EditorPage.tsx`: the `step`/`reset`/`clearMachine` callbacks (about lines 849–890), the console commands (about 901–930), the palette (about 1210) and the F8 key;
  - `frontend/src/lib/i18n.tsx`: `top.continue`, `top.pause`, `top.continueHint`, `palette.continue`, `term.helpContinue`, `term.paused`, `term.halted`, `term.autoPaused`.
- Test: `runLoop.test.ts`, `frontend/src/components/EditorPage.test.tsx`

**Interfaces:**
- Consumes: `simulator.step(count)` (Task 3) and `stepsDue`, `AUTO_PAUSE_AFTER` (Task 4).
- Produces:

```ts
export type StopReason = "paused" | "halted" | "input" | "error" | "limit";
export function stopReasonOf(events: ExecutionEvent[]): "halted" | "input" | null;
export function createRunLoop(deps: {
  step: (count: number) => Promise<ExecutionEvent[]>;
  speed: () => Speed;                       // read every frame, so a change applies next frame
  apply: (events: ExecutionEvent[]) => void;
  onStop: (reason: StopReason, error?: unknown) => void;
  frame: (callback: (now: number) => void) => number;   // requestAnimationFrame in the app
  cancelFrame: (id: number) => void;
}): { start(): void; pause(): void; readonly running: boolean };
```

  - **TopBar** gains `running: boolean`, `onContinue: () => void` and `onPause: () => void`. The button shows Continuar ▶ or Pausar ❚❚.
  - **Terminal commands:** `continue` and `pause`.

**The loop's rules:**
- One request in flight at a time.
- A generation number increments on every `start` and `pause`. A response from an older generation is dropped.
- Instructions executed in one `start` are counted. Reaching `AUTO_PAUSE_AFTER` stops with `"limit"`.
- `apply` runs for every response of the current generation, including the one in flight when Pause is pressed.

**In EditorPage:**
- While running, Step is disabled.
- Run, Reset and Clear call `pause()` first.
- During a run, `apply` updates registers and memory and follows the execution (`followExecution`), but writes only `DeviceWrite` bytes to the terminal (raw, via `deviceText`).
- `onStop` logs one line: `term.halted`, `term.paused`, `term.autoPaused`, the error as today, or, for `"input"`, nothing (Task 7 takes over).

- [ ] **Step 1: Write the failing tests**
  - `runLoop.test.ts` uses a fake `frame` that you advance by hand, and a fake `step`:
    - it runs until a response contains `ProgramHalted`, then `onStop("halted")`;
    - a `pause()` while a request is pending applies that response, sends no more, and calls `onStop("paused")`;
    - a `start()` after `pause()` drops a late response from the old generation;
    - an endless fake, always returning `count` executed instructions, stops with `"limit"` after `AUTO_PAUSE_AFTER`;
    - a `step` that rejects stops with `"error"`;
    - a speed change between frames changes the next request's count.
  - `EditorPage.test.tsx`, with the mocked simulator the existing tests use: pressing Continuar sends `step` with a count, the button turns into Pausar, a `ProgramHalted` response turns it back, and the terminal shows the halt line and no per-instruction trace.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement** `runLoop.ts` and the wiring above.
- [ ] **Step 4: Run and check they pass**, then `npm test` and `npm run lint`.
- [ ] **Step 5: Commit** `[Feat]: Run the program continuously with Continue and Pause`

---

### Task 7: Terminal input for RD

**Files:**
- Modify: `frontend/src/components/Console.tsx` (props and the Enter handler at about lines 213–228), `frontend/src/components/EditorPage.tsx`, `frontend/src/lib/i18n.tsx` (`term.inputPrompt`, `term.waitingInput`)
- Test: `frontend/src/components/Console.test.tsx`, `frontend/src/components/EditorPage.test.tsx`

**Interfaces:**
- Consumes: `simulator.input(text)` (Task 3), and the `"input"` stop reason (Task 6).
- Produces: `Console` gains `inputPrompt?: string | null` and `onInput?: (line: string) => void`. While `inputPrompt` is set:
  - the prompt reads `F1 › ` in place of `sicxe › `;
  - Enter passes the **raw, untrimmed** buffer, even an empty one, to `onInput`, not to `onCommand`.

**In EditorPage:**
- An `InputRequested` event, from a single Step or from the run loop, sets the waiting state: `inputPrompt` set, and the line `term.waitingInput` logged.
- On `onInput(line)`, it sends `simulator.input(line)` and clears the waiting state. If the stop came from the run loop, it calls `start()` again. If it came from a Step, the user steps on as usual.
- Reset, Run and Clear also clear the waiting state.

- [ ] **Step 1: Write the failing tests**
  - Console: with `inputPrompt="F1"`, typing `  ab ` and pressing Enter calls `onInput("  ab ")` and not `onCommand`; pressing Enter on an empty buffer calls `onInput("")`.
  - EditorPage, with the mocked simulator: a run that returns `InputRequested` shows the F1 prompt; typing `OK` and Enter calls `simulator.input("OK")` and the loop starts again; the final `DeviceWrite` bytes appear in the terminal as `OK`.
- [ ] **Step 2: Run and check they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and check they pass**, then `npm test`, `npm run lint`, and the backend `ctest` once more.
- [ ] **Step 5: Manual check in the app.** Start the backend with `PORT=8081 HOST=127.0.0.1 backend/bin/api.exe` and the frontend with `cd frontend && npx next dev -p 3001` (not `npm run dev`, which regenerates the orval client first), open http://localhost:3001, and stop both servers when done: load the echo program from Task 2 as a project file, press Continue, type `OLA` and Enter. Expected: `OLA` is printed, then the halt line. Repeat at speeds 1, 100 and MAX, and press Pause during an endless loop.
- [ ] **Step 6: Commit** `[Feat]: Read RD input from the terminal`
