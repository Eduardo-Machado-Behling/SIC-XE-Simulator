# Breakpoints Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Click the editor's glyph margin to toggle a breakpoint on a source line; Continue (the T1 run loop) stops before the instruction of that line runs.

**Architecture:**
- **Breakpoints are kept by file and editor line** (per project, in `localStorage`), so they survive relocation, a new load address and a different link set.
- **The backend resolves them** after every load, because only the DLL knows which address each line became (`SICXE::m_instructionSourceLines`: address → {file, line of the file's assembly text, i.e. MASMAPRG.ASM when it has macros}). The frontend sends one spec per breakpoint: `{file, lines}`. `lines` is the editor line itself, or for a file with macros all MASMAPRG.ASM lines that came from it (a call line maps to its whole expansion). The backend takes the **lowest instruction address** among those lines, so a breakpoint on a macro call stops once, at the first expanded instruction.
- **The stop rule lives in `SICXE::step(count)`:** after an instruction completes, if the program is not halted and not waiting for input and the new PC is a breakpoint address, emit `BreakpointHit` and end the batch. Because the check is *after* an instruction, Continue from a breakpoint always runs that instruction first, and a batch boundary can never skip one.

**Tech Stack:** C++20 (host + SIC/XE DLL), CTest (`test_load.cpp` `Machine`), the Node API tests, Next.js / React 19 / TypeScript, Monaco (`@monaco-editor/react`, already used by `CodeEditor.tsx`), Vitest + Testing Library.

**Spec:** [2026-12-10-final-video-features.md](../specs/2026-12-10-final-video-features.md), item T4. Builds on T1+T2 (`step(count)`, the run loop, `stopReasonOf`) and T8 (step back), both already on this branch.

## Global Constraints

- Toggle: left click in the glyph margin of an editable `sicxe` source file. Not in generated read-only files (MASMAPRG.ASM, PROG.out) and not in other languages. A breakpoint shows as a red dot (`sicxe-breakpoint-glyph`, a 10px `#ef4444` circle centred in the glyph margin, defined next to `sicxe-executing-glyph` in the global CSS); the executing-line glyph still shows on top of it.
- Storage: `localStorage` key `sicxe.breakpoints.<projectId>`, value `[{ "file": string, "line": number }]`; unreadable or malformed data reads as no breakpoints. Breakpoints are not renamed with their file and not moved when lines are inserted above them (shortcut: documented in a code comment).
- WebSocket command: `breakpoints <json>`, where `<json>` is an array of `{"file": string, "lines": [positive integers]}` (an empty array clears all). Result: `{"addresses": [numbers, ascending, unique]}`, the resolved addresses. A malformed payload fails with `breakpoints must be a JSON array of {file, lines}` and changes nothing.
- The backend keeps the last specs and re-resolves them after every `load_file`/`load_files`; `clear` resolves to no addresses (specs kept). A spec whose lines have no instruction resolves to nothing (silently).
- Event: `{"type":"BreakpointHit","address":<number>}`, non-mutating. It can also appear after a single Step that lands on a breakpoint; a single Step never refuses to run.
- Run loop (T1): `BreakpointHit` is a stop reason. The terminal prints pt `Parou no breakpoint em 0x<6 hex> (<file>:<line>)` / en `Stopped at breakpoint at 0x<6 hex> (<file>:<line>)`, with file and line from the batch's last `InstructionFetched` (preview) event, mapped to the source line the same way the editor highlight is.
- The frontend sends the specs (a) after every successful Run, once the macro reports of that run are known, and (b) after every toggle while a program is loaded. Nothing is sent when no program is loaded.
- Palette entry: pt "Remover todos os breakpoints" / en "Remove all breakpoints". No new keyboard shortcut.
- Every new UI string in both languages in `frontend/src/lib/i18n.tsx`. No new dependencies. Commit messages `[Feat]: …`, `[Test]: …`, **no Co-Authored-By or any Claude attribution line**.
- Work only in `C:\Dev\SIC-XE-wt-exec`. Ports: backend 8081, frontend 3001, `API_TEST_PORTS=18440-18449`.
- If, after the mid-way merge, `load_files` has a third `bool` parameter (the linker-relocator option from the other branch), pass `false` in your tests.

## Baseline

Take the counts from the end of T8 (CTest, API tests, frontend tests). Lint: the pre-existing 1 error (`EditorPage.tsx:252`) and 2 warnings; add none. `EditorPage.linker.test.tsx`'s rename test is flaky under load.

## Review Focus

1. **A breakpoint exactly at a batch boundary** (the batch of n ends right before the breakpoint's instruction): the next batch must not run it. The after-instruction check stops the first batch. Test in Task 1 (`step(n)` where n lands just before).
2. **Continue from a breakpoint:** it runs that instruction and goes on, instead of stopping again at once. Test in Task 1.
3. **A breakpoint on a macro call line:** it stops once, at the first expanded instruction, not on every instruction of the expansion. Test in Task 1 (multi-line spec) and Task 2 (`outputLinesForSource`).
4. **Breakpoint inside a loop at MAX speed:** it stops on every iteration (each Continue runs one iteration). Covered by Task 1's continue test plus the run loop's stop reason (Task 2).
5. **Load address changes between runs:** the same breakpoint resolves to the new address. Test in Task 1.

---

### Task 1: Resolve and stop at breakpoints (backend)

**Files:**
- Create: `backend/include/architecture/events/BreakpointHit.hpp`, `backend/src/architecture/events/BreakpointHit.cpp` (shape of `ProgramHalted`; register the `.cpp` in the host's and the DLL's source lists)
- Modify: `backend/include/architecture/IArchictecture.hpp` (`BreakpointSpec`, `set_breakpoints`), `backend/lib/sic-xe/include/SICXE.hpp`, `backend/lib/sic-xe/src/SICXE.cpp` (`step(count)`, the load paths, `clear`)
- Modify: `backend/include/Simulator.hpp` (replace the commented `add_breakpoint`/`remove_breakpoint` TODO), `backend/src/Simulator.cpp`, `backend/src/Server.cpp` (command `breakpoints`)
- Test: `backend/lib/sic-xe/test/test_load.cpp` (registered with `add_sicxe_load_test`), a new API suite `backend/tests/api/test/suites/ws-breakpoints.js` required from `api.test.js`

**Interfaces:**
- Produces:
  - `struct BreakpointSpec { std::string file; std::vector<std::size_t> lines; };` in `IArchictecture.hpp`.
  - `virtual std::vector<std::uint32_t> IArchitecture::set_breakpoints(const std::vector<BreakpointSpec>& specs) = 0;` — stores the specs, resolves them, returns the addresses ascending.
  - `nlohmann::json Simulator::set_breakpoints(const std::vector<BreakpointSpec>& specs);` → `{"addresses": […]}`.
  - Event `BreakpointHit` (`address`).

- [ ] **Step 1: Write the failing tests** in `test_load.cpp` with the `Machine` harness. Read the file name the harness's load call records in `m_instructionSourceLines` (an empty string for `load_file`, the path for `load_files`) and use it as `BreakpointSpec::file`. Program for the first three (line numbers are 1-based lines of the source string):

```
PROG START 0     ; line 1
 LDA #1          ; line 2, address 0
 ADD #2          ; line 3, address 3
 ADD #3          ; line 4, address 6
 HALT            ; line 5, address 9
 END PROG        ; line 6
```

  - `breakpoint_stops_before_its_line`: `set_breakpoints({{file, {4}}})` returns `{6}`. `step(10) == 2`; the batch's events end with `BreakpointHit` (address 6); PC is 6; A is 3.
  - `breakpoint_continue_runs_it_first`: after the stop above, `step(10) == 2` (ADD #3, HALT), A is 6, and no `BreakpointHit` in that batch.
  - `breakpoint_at_batch_boundary`: breakpoint on line 4; `step(2) == 2` stops with a `BreakpointHit` (the check after the 2nd instruction); then `step(1) == 1` runs ADD #3 (no new hit).
  - `breakpoint_multi_line_spec_takes_lowest_address`: spec `{file, {3, 4, 5}}` resolves to `{3}` only.
  - `breakpoint_line_without_instruction`: spec `{file, {1, 6}}` resolves to `{}`; `step(10) == 4`.
  - `breakpoint_follows_load_address`: load the same text with `load_files` at 0x1000 (file `"p.asm"`), spec `{"p.asm", {4}}` → `{0x1006}`; then reload at 0 → the stored spec now resolves to `{6}` (call a getter or `set_breakpoints` with the same specs, whichever you expose; the requirement is that a reload re-resolves without the frontend resending).

  Register each (`add_sicxe_load_test(<case> "breakpoints.<kebab-name>")`).

- [ ] **Step 2: Build; confirm they fail to compile.**

Run: `cmake --build backend/build --target sicxe_load_tests`
Expected: errors naming `set_breakpoints` / `BreakpointSpec`.

- [ ] **Step 3: Implement.**
  - `SICXE`: members `std::vector<BreakpointSpec> m_breakpointSpecs;` and `std::unordered_set<std::uint32_t> m_breakpoints;`; a private `resolve_breakpoints()` that, for each spec, takes the minimum address in `m_instructionSourceLines` whose `{file, line}` matches (file compared exactly, line ∈ spec.lines); call it at the end of every load path and from `set_breakpoints`; `clear` empties `m_breakpoints` only.
  - `SICXE::step(count)`: inside the loop, after an instruction completed (same place T8 counts completed instructions), if not halted, not waiting for input, and `m_breakpoints` contains the new PC: execute `BreakpointHit{pc}` and break out of the loop. The return value still counts the instructions executed.
  - `Simulator::set_breakpoints`: requires an architecture (same error as `step`), forwards, wraps the addresses.
  - Server: `{std::regex{R"(^breakpoints (.*)$)"}, Command::BREAKPOINTS}`; parse with `nlohmann::json::parse(match[1], nullptr, false)`; validate (array; each element an object with a string `file` and an array `lines` of integers ≥ 1); on any failure throw `std::runtime_error("breakpoints must be a JSON array of {file, lines}")`; respond `{"id", id}, {"result", <the json>}`.

- [ ] **Step 4: Run the tests and all of CTest.**

Run: `cmake --build backend/build && ctest --test-dir backend/build -R "breakpoints" --output-on-failure && ctest --test-dir backend/build --output-on-failure`
Expected: all PASS.

- [ ] **Step 5: API suite** `ws-breakpoints.js` (helpers as in the other ws suites): load the program above as a project file; `breakpoints [{"file":"<its path>","lines":[4]}]` → `{addresses:[6]}`; `step 100` → result contains `BreakpointHit` with address 6 and exactly 2 `InstructionExecuted`; `step 100` again → HALT reached, no `BreakpointHit`; `breakpoints nope` and `breakpoints [{"file":1}]` → error `breakpoints must be a JSON array of {file, lines}`; `breakpoints []` → `{addresses:[]}`.

Run: `cmake --build backend/build && cd backend/tests/api && API_TEST_PORTS=18440-18449 npm test`
Expected: all PASS (baseline + the new tests).

- [ ] **Step 6: Commit**

```bash
git add backend
git commit -m "[Feat]: Resolve breakpoints by source line and stop batches at them"
```

---

### Task 2: Breakpoints in the editor and the run loop (frontend)

**Files:**
- Create: `frontend/src/lib/simulator/breakpoints.ts`, `frontend/src/lib/simulator/breakpoints.test.ts`
- Modify: `frontend/src/lib/simulator/macroBands.ts` (`outputLinesForSource`) and its test `macroBands.test.ts`
- Modify: `frontend/src/lib/simulator/ExecutionEvent.ts` (`BreakpointHit`), `frontend/src/lib/simulator/Simulator.ts` + the transport interface + `WebTransport.tsx` (`setBreakpoints`), T1's `runLoop.ts` (`stopReasonOf` → `"breakpoint"`), `frontend/src/components/CodeEditor.tsx`, `frontend/src/components/EditorPage.tsx`, `frontend/src/components/Console.tsx` (event line, if T1 prints stop reasons there), the global CSS file that defines `sicxe-executing-glyph`, `frontend/src/lib/i18n.tsx`
- Test: `breakpoints.test.ts`, `macroBands.test.ts`, `ExecutionEvent.test.ts`, T1's run loop test, and the EditorPage test file that captures editor props (`editorProps(...)` in `EditorPage.macros.test.tsx` shows the pattern). Every fake simulator/transport in existing tests that TypeScript flags gets a `setBreakpoints` member.

**Interfaces:**
- Consumes: Task 1's command and event; T1's run loop and `stopReasonOf`.
- Produces:
  - `type Breakpoint = { file: string; line: number }`, `type BreakpointSpec = { file: string; lines: number[] }`.
  - `toggleBreakpoint(list: Breakpoint[], bp: Breakpoint): Breakpoint[]` (adds or removes; keeps the list sorted by file then line).
  - `readBreakpoints(projectId: string): Breakpoint[]`, `writeBreakpoints(projectId: string, list: Breakpoint[]): void` (pattern of `linkSettings.ts`, including the try/catch).
  - `breakpointSpecs(list: Breakpoint[], reports: Record<string, MacroReport>): BreakpointSpec[]` — for a file whose report has macros, `lines = outputLinesForSource(report, line)` (empty → the spec is dropped); otherwise `lines = [line]`.
  - `outputLinesForSource(report: MacroReport, sourceLine: number): number[]` — every 1-based output line whose `lineMap` entry has `source === sourceLine`, ascending.
  - `Simulator.setBreakpoints(specs: BreakpointSpec[]): Promise<number[]>`.
  - `CodeEditor` props: `breakpointLines?: number[]`, `onToggleBreakpoint?: (line: number) => void`.

- [ ] **Step 1: Write the failing tests**
  - `breakpoints.test.ts`: toggle adds then removes; sorting; read of malformed storage → `[]`; `breakpointSpecs` with no report → `[{file, lines:[line]}]`; with a macro report where lines 7–9 come from source line 4 → `[{file, lines:[7,8,9]}]`; a source line with no output → dropped.
  - `macroBands.test.ts`: `outputLinesForSource` on a small report (use an existing fixture such as `macros-demo.json` and assert against its `lineMap`).
  - `ExecutionEvent.test.ts`: `BreakpointHit` normalizes with its address.
  - Run loop test: a batch ending in `BreakpointHit` stops the loop with reason `"breakpoint"`.
  - EditorPage: `editorProps("main.asm").onToggleBreakpoint(5)` → the next render passes `breakpointLines: [5]`; storage now holds it; after a Run, `setBreakpoints` was called with `[{file:"main.asm", lines:[5]}]`; toggling again while loaded calls it with `[]`; a generated file's editor gets no `onToggleBreakpoint`; the palette entry clears all; when the run loop stops with `BreakpointHit`, the terminal shows the localized stop line with `0x000006` and `main.asm:<line>`.

Run: `cd frontend && npx vitest run src/lib/simulator/breakpoints.test.ts src/lib/simulator/macroBands.test.ts src/lib/simulator/ExecutionEvent.test.ts <run loop test> <EditorPage test file>`
Expected: FAIL.

- [ ] **Step 2: Implement.**
  - `CodeEditor`: a decorations effect for `breakpointLines` (like the executing-line effect: `createDecorationsCollection`, `glyphMarginClassName: "sicxe-breakpoint-glyph"`, `glyphMarginHoverMessage` "Breakpoint"); an `onMouseDown` listener that, when `onToggleBreakpoint` is set, calls it for a left click whose `event.target.type === monacoInstance.editor.MouseTargetType.GUTTER_GLYPH_MARGIN`. Keep the existing band-click listener working (a glyph-margin click must not also select a band).
  - `EditorPage`: `breakpoints` state initialised with `readBreakpoints(projectId)`, persisted with `writeBreakpoints` on change; pass `breakpointLines` (the active file's lines) and `onToggleBreakpoint` only for editable `sicxe` files; after a successful Run and after each toggle while loaded, `simulator.setBreakpoints(breakpointSpecs(breakpoints, macroReports))` (errors go to `reportCommandError`); palette entry; the stop message.

- [ ] **Step 3: Run the tests, the whole suite and lint.**

Run: the vitest command above, then `npm test`, then `npm run lint`.
Expected: all PASS; lint only the baseline.

- [ ] **Step 4: Manual check.** Backend `PORT=8081 HOST=127.0.0.1 backend/bin/api.exe`, frontend `cd frontend && npx next dev -p 3001`. Macro tour: Run, click the margin on the `MULTK N,TRIPLO` call line, Continue at speed 10: it stops with MULTK's first instruction highlighted; Continue again runs to HALT. Linker tour at load address 1000: a breakpoint in a second file stops there. Reload the page: the dots are still there. Stop both servers.

- [ ] **Step 5: Commit**

```bash
git add frontend
git commit -m "[Feat]: Toggle breakpoints in the editor margin and stop the run loop at them"
```

---

## Report back (fixed format)

1. Tasks done, with commit hashes.
2. Test results vs baseline: CTest, API tests, frontend tests, lint.
3. Deviations from the plan, each with the reason.
4. Open problems or doubts (anything in the Review Focus you could not verify).
5. `git diff --stat <commit before Task 1>..HEAD`.
