# Linker-Relocator Variant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer the assignment's other link variant as an option. Today the linker builds a program relative to 0 with `M +PROG` records and the relocating loader adds the load address ("apenas um ligador"). The new option makes the linker relocate with the load address and leaves an absolute program for an absolute load ("ligador-relocador"), so the video can show and compare both.

**Architecture:** `link()` takes `LinkOptions { bool relocate; std::size_t loadAddress; }`. With `relocate`, pass 1 starts CSADDR at the load address instead of 0, so the ESTAB, the text and every resolved field are already absolute; pass 2 emits no `M` records; the linked section's `start` is the load address. The existing loader then sees an absolute program (`start != 0`) and loads it unchanged with load address 0: it is the absolute loader, and its relocation trace is empty. The choice travels as a `relocate` token in the `load` command, is stored in the browser's link settings, and is shown in the Linker tab.

**Tech Stack:** C++20 (SIC/XE DLL: `linker.cpp`, `loader.cpp`, `LinkReportJson.cpp`, `SICXE.cpp`; host: `Simulator`, `Server`, `IArchictecture.hpp`), CTest (`test_linker.cpp`), the Node API tests, Next.js / React 19 / TypeScript, Vitest.

**Spec:** [2026-12-10-final-video-features.md](../specs/2026-12-10-final-video-features.md), item T6. Background: [docs/linker/10-the-lecture.md](../../linker/10-the-lecture.md), "The task statement: two variants".

## Global Constraints

- Default stays **"apenas um ligador"** (today's behavior, byte for byte). The option is per project, stored with the other link settings in `localStorage` (`sicxe.link.<projectId>`); stored settings without the field read as off.
- With `relocate` and load address **0**, the result is identical to link-only (same object text, same memory, same trace).
- With `relocate` and a nonzero load address:
  - ESTAB addresses, `PROG.out`'s `H` start address, text addresses and the transfer address are absolute (load address + offset).
  - `PROG.out` has **no `M` records**.
  - The loader's relocation trace is empty, because the absolute loader moves nothing.
  - Memory, registers, the source map (highlighted lines) and the symbol table are identical to link-only at the same load address.
- A section with a nonzero `START` (an absolute program) under `relocate` with a nonzero load address is the error `an absolute program cannot be relocated; set the load address to 0` (the same message the loader uses today), on that section's START line.
- A fixed field (SIC format, format-3 direct address) behaves as today: an error when it would need relocation.
- Command syntax: `load [@<hex>] [relocate ]%<path> [%<path> ...]`. Example: `load @1000 relocate %main.asm %lib.asm`.
- `ProgramLinked` details gain `"mode": "linker" | "linker-relocator"`. The frontend treats a missing `mode` as `"linker"`.
- UI: a `<select>` beside the load-address field in the top bar, `aria-label` pt "Variante de ligação" / en "Link variant", options pt "Apenas ligador" / en "Linker only" (value `linker`) and pt "Ligador-relocador" / en "Linker-relocator" (value `linker-relocator`). The Linker tab states the variant of the last link under the load-address line: pt "Variante: apenas um ligador (o carregador reloca)" / "Variante: ligador-relocador (o ligador reloca; carregador absoluto)", en "Variant: linker only (the loader relocates)" / "Variant: linker-relocator (the linker relocates; absolute loader)".
- Every new UI string in both languages in `frontend/src/lib/i18n.tsx`. No new dependencies. Commit messages `[Feat]: …`, `[Test]: …`, `[Docs]: …`, **no Co-Authored-By or any Claude attribution line**.
- Work only in `C:\Dev\SIC-XE-wt-toolchain`. Ports: backend 8082, frontend 3002, `API_TEST_PORTS=18450-18459`.

## Baseline

After T7: CTest 139/139, API tests 148/148, frontend 276/276. Lint already fails with 1 error (`EditorPage.tsx:252`) and 2 warnings; add none. `EditorPage.linker.test.tsx`'s rename test is flaky under load: re-run that file alone before treating it as a failure.

## Review Focus

1. **Equivalence:** for Beck's Fig. 3.8 (`fig38()`), linker-relocator at 0x4000 produces the same memory image, entry point and source map as link-only at 0x4000. Test in Task 1. This is the property that makes the comparison in the video honest.
2. **Load address 0 with the option on:** identical to link-only, including the `M` records (nothing to relocate, but the program is still relative to 0). Test in Task 1.
3. **A single absolute program** (`START 1000`) with the option on: load address 0 works, a nonzero one gets the error. Test in Task 1.
4. **Old stored link settings** (no `relocate` field) still load, with the option off. Test in Task 2.
5. **Changing the option between runs:** the next Run uses the new value; the Linker tab shows the variant of the last link, not of the current select. Test in Task 2.

---

### Task 1: `LinkOptions`, the `relocate` command token and the report field (backend)

**Files:**
- Modify: `backend/lib/sic-xe/include/assembler/linker.hpp` (`LinkOptions`, `link` signature, header comment), `backend/lib/sic-xe/src/Assembler/linker.cpp`
- Modify: `backend/lib/sic-xe/include/LinkReportJson.hpp`, `backend/lib/sic-xe/src/LinkReportJson.cpp` (`mode`)
- Modify: `backend/include/architecture/IArchictecture.hpp` (`load_files`), `backend/lib/sic-xe/include/SICXE.hpp`, `backend/lib/sic-xe/src/SICXE.cpp:184-270`
- Modify: `backend/include/Simulator.hpp`, `backend/src/Simulator.cpp` (`load_files`), `backend/src/Server.cpp` (LOAD_FILE regex and handler)
- Modify: `api_spec/openapi.yaml` only if it documents the `load` command text or the `ProgramLinked` details (check with `grep -n "ProgramLinked\|load @" api_spec/openapi.yaml`); the API suite validates responses against it.
- Test: `backend/lib/sic-xe/test/test_linker.cpp` (registered with `add_sicxe_linker_test`), `backend/tests/api/test/suites/default-sources.js` (next to "the linker tour links at 1000 …")

**Interfaces:**
- Produces:
  - `struct LinkOptions { bool relocate = false; std::size_t loadAddress = 0; };`
  - `LinkResult link(std::vector<LinkInput> inputs, const LinkOptions& options = {});` (existing callers keep compiling).
  - `virtual std::vector<ExecutionEvent> IArchitecture::load_files(const std::vector<SourceFile>& files, std::uint32_t loadAddress, bool relocateInLinker) = 0;`
  - `EventBatch Simulator::load_files(const std::vector<std::string>& filepaths, std::uint64_t loadAddress, bool relocateInLinker = false);`
  - `json linkReportJson(const LinkResult&, const LoadResult&, const std::vector<std::pair<std::string, std::string>>& objects, std::size_t loadAddress, bool relocateInLinker);` adding `{"mode", relocateInLinker ? "linker-relocator" : "linker"}`.

- [ ] **Step 1: Write the failing tests** in `test_linker.cpp`. Use the existing helpers (`fig38()`, `load(file, source)`, `hasDiag`, `relocateAndLoad`), and memory size `1 << 20`.
  - `relocator_matches_relocating_loader`: `a = link(fig38())`, `b = link(fig38(), {true, 0x4000})`. Both ok. `b.linked.sections[0].mods` is empty; `b.linked.sections[0].start == 0x4000`; `b.linked.sections[0].length == a.linked.sections[0].length`; every ESTAB row of `b` has `address == ` the matching row of `a` + 0x4000 (absolute symbols excepted: compare only control-section rows and symbols that are relative in `a`, or simply check the section rows). Then `la = relocateAndLoad(a, 0x4000, mem)`, `lb = relocateAndLoad(b, 0, mem)`: both ok, `lb.trace.empty()`, `la.entryPoint == lb.entryPoint`, same `memory.byteCount()`, every byte equal (`memory.read(addr)` over `[0x4000, 0x4000 + length)`), and equal source maps (address, file, line per element).
  - `relocator_at_zero_is_link_only`: `link(fig38(), {true, 0})` equals `link(fig38())` in rendered object text (`renderObjectText(r.linked, r.origins).text`) and in `mods.size()`.
  - `relocator_rejects_absolute_program`: one input `PROG START 1000 / LDA #1 / END PROG` (via `load`). `link(in, {true, 0})` is ok; `link(in, {true, 0x2000})` has the error `an absolute program cannot be relocated; set the load address to 0` on line 1.
  - `relocator_object_text_has_no_m_records`: rendered text of `link(fig38(), {true, 0x4000})` has no line starting with `M`, and its `H` line contains `004000` (use `linesOf` / `hasLineStartingWith`).

Register them (`add_sicxe_linker_test(<case> "relocator.<kebab-name>")`).

- [ ] **Step 2: Build and confirm they fail** (`LinkOptions` does not exist):

Run: `cmake --build backend/build --target sicxe_linker_tests`
Expected: compile error naming `LinkOptions`.

- [ ] **Step 3: Implement `link` with options** in `linker.cpp`:
  - One flag drives everything: `const bool absolute = options.relocate && options.loadAddress != 0;` (with load address 0 the option changes nothing, per Global Constraints).
  - `const std::size_t origin = absolute ? options.loadAddress : 0; std::size_t base = origin;`
  - If `absolute`, report the absolute-program error for every section with `start != 0`.
  - The linked section: `start = absolute ? origin : entry.start`, `length = base - origin`, and `transfer = origin + *entry.transfer` when the entry section has one. (The comment `// the entry section sits at 0` becomes "at the load address with relocate, else at 0".)
  - Pass 2: when `net == 1`, push the `M` record only when `!absolute`.
  - Everything else (ESTAB, trace, symbols, origins, notes, the fixed-field check on `p.base != 0`) already follows `base`.
  - Update the header comment of `linker.hpp` to describe both variants in two lines.

- [ ] **Step 4: Run the linker tests and all of CTest**

Run: `cmake --build backend/build --target sicxe_linker_tests && ctest --test-dir backend/build -R "sicxe\.linker\." --output-on-failure && ctest --test-dir backend/build --output-on-failure`
Expected: all PASS, 143/143.

- [ ] **Step 5: Thread the option through the DLL, the host and the protocol**
  - `SICXE::load_files(files, loadAddress, relocateInLinker)`: `link(std::move(inputs), {relocateInLinker, loadAddress})`, then `relocateAndLoad(linked, relocateInLinker ? 0 : loadAddress, …)`, and pass `relocateInLinker` to `linkReportJson`. The symbol-table shift a few lines below already uses `start != 0`, so it needs no change; confirm the Assembler tab values are not shifted twice.
  - `load_file` (single path) keeps calling with `false`. Update every other `IArchitecture` implementation or mock the compiler finds.
  - `Simulator::load_files(paths, loadAddress, relocateInLinker)` passes it on.
  - Server: the LOAD_FILE regex becomes `R"(^load (?:@([0-9a-fA-F]+) )?(?:(relocate) )?%(.+)$)"`; the path list moves to `match[3]`; `relocateInLinker = match[2].matched`. Update the comment above it.

- [ ] **Step 6: API test.** In `default-sources.js`, add a test next to "the linker tour links at 1000 and runs to HALT …" that sends the same load command with `relocate` inserted after the address (build it the same way the existing test does, or adjust its helper with an optional flag) and checks:
  - `ProgramLinked.details.mode === "linker-relocator"`, and the existing linker-tour test's report has `mode === "linker"`;
  - `details.out.text` has no line starting with `M`, and its `H` line contains `001000`;
  - no trace entry has `pass === "load"`;
  - stepping to HALT gives the same executed list and the same final values as the existing test (reuse its assertions through a shared helper rather than copying them).

Run: `cmake --build backend/build && cd backend/tests/api && API_TEST_PORTS=18450-18459 npm test`
Expected: 149/149 PASS.

- [ ] **Step 7: Commit**

```bash
git add backend api_spec
git commit -m "[Feat]: Add the linker-relocator variant behind a load option"
```

---

### Task 2: The variant select and the Linker tab line (frontend), and the docs

**Files:**
- Modify: `frontend/src/lib/simulator/linkSettings.ts` (`relocateInLinker: boolean`, default `false`, validation), `frontend/src/lib/simulator/linkSettings.test.ts`
- Modify: `frontend/src/lib/transport/loadCommand.ts` (third parameter), its callers (`SimulatorTransport.tsx` interface, `WebTransport.tsx`, `Simulator.ts`), and add `frontend/src/lib/transport/loadCommand.test.ts` if none exists
- Modify: `frontend/src/lib/simulator/ExecutionEvent.ts` (`mode` on the link report, default `"linker"`), `frontend/src/components/LinkerView.tsx`, `frontend/src/components/TopBar.tsx`, `frontend/src/components/EditorPage.tsx`, `frontend/src/lib/i18n.tsx`
- Test: `LinkerView.test.tsx`, `ExecutionEvent.test.ts`, `EditorPage.linker.test.tsx`
- Docs: `docs/linker/10-the-lecture.md` ("The task statement: two variants")

**Interfaces:**
- Consumes: Task 1's command token and `mode` field.
- Produces: `loadCommand(files: string[], loadAddress: number, relocateInLinker = false): string`; `LinkSettings.relocateInLinker: boolean`; `LinkReport.mode: "linker" | "linker-relocator"`.

- [ ] **Step 1: Write the failing tests**
  - `loadCommand`: `(["a.asm","b.asm"], 0x1000, true)` → `"load @1000 relocate %a.asm %b.asm"`; `(["a.asm"], 0, true)` → `"load relocate %a.asm"`; `(["a.asm"], 0x1000)` → `"load @1000 %a.asm"` (unchanged).
  - `linkSettings`: a stored `{linkSet: [], loadAddress: 0}` (no field) reads as `relocateInLinker: false`; a stored `true` round-trips; a stored non-boolean reads as `false` without dropping `linkSet`/`loadAddress`.
  - `ExecutionEvent`: a `ProgramLinked` without `mode` normalizes to `mode: "linker"`; with `"linker-relocator"` keeps it.
  - `LinkerView`: shows the pt/en variant sentence for each mode.
  - `EditorPage.linker`: choosing "Ligador-relocador" in the select and pressing Run calls the transport with `relocateInLinker` true (assert the way the file already asserts the load address); the choice survives a remount (stored); the Linker tab shows the variant from the report, so after switching the select without running it still shows the old one.

Run: `cd frontend && npx vitest run src/lib/transport/loadCommand.test.ts src/lib/simulator/linkSettings.test.ts src/lib/simulator/ExecutionEvent.test.ts src/components/LinkerView.test.tsx src/components/EditorPage.linker.test.tsx`
Expected: FAIL.

- [ ] **Step 2: Implement** the Interfaces and the UI from Global Constraints. The select sits right after the load-address input in `TopBar`, styled like that input (`bg-zinc-800`, `border-zinc-700`, text-xs), with `title` explaining the two variants in one sentence each. `EditorPage` keeps it in the same state object it saves with `writeLinkSettings`.

- [ ] **Step 3: Run the tests, the whole suite and lint**

Run: the vitest command from Step 1, then `npm test`, then `npm run lint`.
Expected: all PASS; lint shows only the baseline error and warnings.

- [ ] **Step 4: Docs.** In `docs/linker/10-the-lecture.md`, rewrite the two paragraphs after the variants table: the project offers both; "apenas um ligador" is the default; the select in the top bar switches to "ligador-relocador", which starts CSADDR at the load address, drops the `M` records and loads with the absolute loader. Keep the reason the default was chosen (`PROG.out` stays valid for any load address).

- [ ] **Step 5: Manual check.** Backend `PORT=8082 HOST=127.0.0.1 backend/bin/api.exe`, frontend `cd frontend && npx next dev -p 3002`, open http://localhost:3002. Linker tour, load address 1000: Run with each variant; compare `PROG.out` (M records vs none, H start 000000 vs 001000) and the Linker tab trace (load steps vs none); both run to HALT with the same values. Stop both servers.

- [ ] **Step 6: Commit**

```bash
git add frontend docs/linker/10-the-lecture.md
git commit -m "[Feat]: Choose the link variant in the top bar and show it in the Linker tab"
```

---

## Report back (fixed format)

1. Tasks done, with commit hashes.
2. Test results vs baseline: CTest, API tests, frontend tests, lint.
3. Deviations from the plan, each with the reason.
4. Open problems or doubts (anything in the Review Focus you could not verify).
5. `git diff --stat <commit before Task 1>..HEAD`.
