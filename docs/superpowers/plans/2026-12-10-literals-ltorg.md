# Literals and LTORG Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Assemble Beck's literals (`=C'EOF'`, `=X'05'`) with literal pools at `LTORG`, at the end of each control section, and at `END`, and show the literal table (LITTAB) in the Assembler tab. Proof: Beck's Fig. 2.15, written with its real literals, assembles to exactly the records of Fig. 2.17.

**Architecture:** No new machinery in the passes. The parser turns a literal operand into a **hidden symbol reference** whose name starts with `=` (no identifier can start with `=`, so it cannot collide). A pre-pass in the `Engine`, before pass 1, gives each use the name of the pool it will land in (`=C'EOF'#0`, `=C'EOF'#1`, …) and inserts one synthetic `BYTE` statement per distinct literal at each pool position, labelled with that hidden name. From there pass 1 assigns addresses, pass 2 encodes PC/base-relative or format-4 operands (with `M` records) exactly as for a label, and the listing shows the pool lines. Hidden names are filtered out of every symbol output and reported instead as `literals`.

**Tech Stack:** C++20 (SIC/XE assembler: `parser.hpp/.cpp`, `assembler.hpp/.cpp`, `isa.hpp/.cpp`, `linker.cpp`; `SICXE.cpp` for the event), CTest (`test_assembler.cpp`), the Node API tests, Next.js / React 19 / TypeScript, Vitest.

**Spec:** [2026-12-10-final-video-features.md](../specs/2026-12-10-final-video-features.md), item T5. Beck §2.3.1.

## Global Constraints

- Syntax: `=C'<chars>'` and `=X'<hex digits>'` as the memory operand of an instruction (optionally followed by `,$X`), with the same rules as BYTE's `C'..'`/`X'..'` (`parseLiteral`). Any other kind letter, an empty body or a missing quote is `Malformed literal '<text>'`.
- Errors (exact messages): `#=…` or `@=…` → `A literal cannot be immediate or indirect`. A literal anywhere else (BYTE, WORD, EQU, BASE, RESB, RESW, ORG, START, END operands) → `A literal can only be an instruction operand`.
- The literal's identity is its normalized text: `=`, the kind letter upper-cased, then the quoted body (C body as written, X body upper-cased). `=x'05'` and `=X'05'` are the same literal; `=C'EOF'` and `=X'454F46'` are two.
- Pools: a pool holds every distinct literal used since the previous pool **in the same control section**, in order of first use. Pools are placed (1) right **after** each `LTORG`, (2) right **before** each `CSECT` (the pool of the section being closed), (3) right **before** `END`, and (4) at the end of the file when there is no `END`. A pool with nothing in it adds nothing. The same literal used after a pool was placed goes into the next pool (two copies, as in Beck).
- Pool lines appear in the listing as `*` in the label column and the literal text as the operand (Beck Fig. 2.10), with the line number of the `LTORG`/`CSECT`/`END` that placed them (or of the last line, case 4).
- New directive `LTORG`, no operands. A label on it is defined at the current location, exactly as `BASE` does.
- Hidden names (starting with `=`) never appear in `info.symbols`, `info.symbolDefinitions`, `info.symbolReferences`, the linker's `symbols`, or the editor's SYMTAB.
- `AssemblyInfo.literals`: `struct LiteralRow { std::string text; std::vector<byte_t> bytes; std::int64_t address; int section; int line; }`, one row per pool entry (so a literal placed in two pools has two rows), in address order per section.
- `ProgramAssembled.details` gains `"literals": [{"name": "=C'EOF'", "value": "454F46", "length": 3, "address": <loaded address>, "section": <section name>, "file": <path>}]`, with the address in loaded addresses (shifted exactly like the relative symbols next to it). Missing in old payloads → empty list in the frontend.
- Assembler tab: when the run has literals, a second table titled pt "Tabela de literais (LITTAB)" / en "Literal table (LITTAB)" under SYMTAB, columns pt "Literal / Valor / Tamanho / Endereço" / en "Literal / Value / Length / Address", styled like `SymbolTable.tsx`.
- Every new UI string in both languages in `frontend/src/lib/i18n.tsx`. No new dependencies. Commit messages `[Feat]: …`, `[Test]: …`, **no Co-Authored-By or any Claude attribution line**.
- Work only in `C:\Dev\SIC-XE-wt-toolchain`. Ports: backend 8082, frontend 3002, `API_TEST_PORTS=18450-18459`.

## Baseline

Take the counts from the end of T6 (CTest, API tests, frontend tests). Lint: the pre-existing 1 error (`EditorPage.tsx:252`) and 2 warnings; add none. `EditorPage.linker.test.tsx`'s rename test is flaky under load.

## Review Focus

1. **Beck byte-for-byte:** Fig. 2.15 with real literals gives the Fig. 2.17 records exactly (the existing labelled-BYTE version already does). Test in Task 1.
2. **A literal reused after `LTORG`** lands in a second pool, and each use addresses its own copy. Test in Task 1.
3. **A literal in two control sections** gets one copy per section (pool before `CSECT`), never a cross-section reference. Test in Task 1.
4. **Format 4 with a literal** (`+LDA =X'05'` in a section) gets an `M` record like a label; a format-3 literal out of PC/base range gets the same out-of-range error a label would. Test in Task 1 (the `M` record).
5. **No `END`:** the pool is still placed at the end, after the existing "Missing END directive" warning. Test in Task 1.

---

### Task 1: Literal operands, pools and LITTAB (assembler)

**Files:**
- Modify: `backend/lib/sic-xe/include/assembler/isa.hpp` (`DirectiveKind::Ltorg`), `backend/lib/sic-xe/src/Assembler/isa.cpp` (directive table `{"LTORG", DirectiveKind::Ltorg}`)
- Modify: `backend/lib/sic-xe/include/assembler/parser.hpp` (`Statement` fields), `backend/lib/sic-xe/src/Assembler/parser.cpp` (`parseMemoryOperand`, `parseExprField`, `parseLiteral`, the directive arity switch)
- Modify: `backend/lib/sic-xe/include/assembler/assembler.hpp` (`LiteralRow`, `AssemblyInfo::literals`), `backend/lib/sic-xe/src/Assembler/assembler.cpp` (pre-pass, `pass1Directive`/`pass2Directive` for `Ltorg`, filtering)
- Modify: `backend/lib/sic-xe/src/Assembler/linker.cpp` (skip `=` names when building `out.symbols`)
- Create: `backend/lib/sic-xe/test/data/beck_fig2_15_literals.asm`
- Test: `backend/lib/sic-xe/test/test_assembler.cpp`, registered next to `beck_fig2_17_records` in `backend/lib/sic-xe/CMakeLists.txt` (same helper macro that test uses)

**Interfaces:**
- Produces:
  - `Statement`: `std::string literalText;` (normalized, empty when the operand is not a literal), `std::vector<byte_t> literalBytes;`, `bool literalPool = false;` (true on synthetic pool lines).
  - `std::optional<std::vector<byte_t>> literalBytes(std::string_view text);` in `parser.hpp`: bytes of a normalized literal text like `=C'EOF'`, nullopt if malformed. Used by `SICXE.cpp` for the event's `value`/`length`.
  - `struct LiteralRow` and `AssemblyInfo::literals` as in Global Constraints.

- [ ] **Step 1: Write the failing tests** in `test_assembler.cpp`, using the file's helpers (`Assembler().assembleDetailed`, `hasError`, `errorsOf`, `readData`, `beckRecords`, `renderObjectText`).

```cpp
TEST(literal_pool_at_end) {   // T5
  const auto r = Assembler().assembleDetailed(
      "P START 0\n LDA =C'EOF'\n LDA =X'05'\n LDA =c'EOF'\n END P\n");
  CHECK(r.ok());
  const std::vector<int> want = {0x03, 0x20, 0x06, 0x03, 0x20, 0x06, 0x03, 0x20, 0x00, 0x45, 0x4F, 0x46, 0x05};
  CHECK(r.memory.byteCount() == want.size());
  for (std::size_t a = 0; a < want.size(); ++a) CHECK(r.memory.read(a) == std::optional<byte_t>(want[a]));
  CHECK(r.info.literals.size() == 2);
  CHECK(r.info.literals[0].text == "=C'EOF'" && r.info.literals[0].address == 9);
  CHECK(r.info.literals[1].text == "=X'05'" && r.info.literals[1].address == 12);
  for (const auto& [name, _] : r.info.symbols) CHECK(name.empty() || name[0] != '=');
}
```

  (`=c'EOF'` is the same literal as `=C'EOF'`: the kind letter is upper-cased, so it adds no pool entry.)

  - `ltorg_places_pool_and_reuses_after`: `P START 0 / LDA =X'05' / LTORG / LDA =X'05' / END P` → memory `03 20 00 05 03 20 00 05`, two literal rows `=X'05'` at 3 and 7.
  - `literal_pool_per_control_section`: `A START 0 / LDA =X'01' / B CSECT / LDA =X'01' / END` → `r.object.sections[0]` and `[1]` each have the text `03 20 00 01` at 0 (read through `sections[i].text`), and two literal rows with sections 0 and 1.
  - `format4_literal_gets_m_record`: `A START 0 / +LDA =X'05' / END A` → one `M` record in the rendered object text for address 000001, half-bytes 05 (`beckRecords(renderObjectText(r.object).text)` has a record starting with `M00000105`), and the literal at address 4.
  - `literal_without_end`: `P START 0 / LDA =X'05'` (no END) → warning "Missing END directive" and the literal at address 3.
  - `literal_errors`: `hasError(" LDA #=X'05'\n END\n", "A literal cannot be immediate or indirect")`, the same for `@=X'05'`; `hasError(" WORD =X'05'\n END\n", "A literal can only be an instruction operand")`, the same for `BYTE`, `EQU` (`L EQU =X'05'`) and `BASE`; `hasError(" LDA =Z'01'\n END\n", "Malformed literal")` and `hasError(" LDA =C''\n END\n", "Malformed literal")`.
  - `beck_fig2_15_literals_matches_fig2_17`: like `beck_fig2_17_records`, but reading `beck_fig2_15_literals.asm`. Factor the comparison loop into a helper both tests call.

  Create `test/data/beck_fig2_15_literals.asm` as a copy of `beck_fig2_15.asm` with Beck's literals restored:
  - COPY: `ENDFIL  LDA     =C'EOF'`; replace the line `EOFLIT  BYTE    C'EOF'` with `        LTORG`.
  - WRREC: `WLOOP   TD      =X'05'` and `        WD      =X'05'`; delete the line `WRLIT   BYTE    X'05'` (the pool is placed before `END`, at the same address).
  - RDREC stays as it is (Beck's RDREC uses `INPUT BYTE X'F1'`, not a literal).
  - Update the header comment: only the `$` register prefixes differ from the book now.

Register each test in `CMakeLists.txt` (e.g. `"literals.pool-at-end"`, `"literals.ltorg-reuse"`, `"literals.per-section"`, `"literals.format4-m-record"`, `"literals.without-end"`, `"literals.errors"`, `"literals.beck-fig2-15"`).

- [ ] **Step 2: Build and run; confirm they fail**

Run: `cmake --build backend/build --target sic-xe_tests && ctest --test-dir backend/build -R "literals\." --output-on-failure`
Expected: compile error on `info.literals`, or FAIL on the parse errors. (If `test_assembler.cpp` is not in the `sic-xe_tests` target, use the target that builds it; find it in `CMakeLists.txt`.)

- [ ] **Step 3: Parser.**
  - `parseMemoryOperand`: after removing a `#`/`@` prefix, if the text starts with `=`: with a prefix, fail `A literal cannot be immediate or indirect`; otherwise parse `text.substr(1)` with `parseLiteral` (make `parseLiteral` reject a kind other than C/X with `Malformed literal '…'`), fill `literalText`/`literalBytes`, and set `st.expr` to a `Symbol` `ExprNode` with `name = literalText` and the field's column. The `,$X` handling stays as is.
  - `parseExprField` (used by every directive operand): a field starting with `=` fails `A literal can only be an instruction operand`. The BYTE/WORD item loop goes through it already; check that a `=` item reaches that message and not "Malformed literal".
  - `LTORG`: `arity(c, 0, 0)` with the other no-operand directives.
  - `literalBytes(text)`: strip the `=` and reuse the same decoding as `parseLiteral` (no diagnostics).

- [ ] **Step 4: The pool pre-pass** in `Engine`, called from `run()` before `pass1()`: build a new statement list from `stmts_`.
  - Keep a pending list (distinct `literalText`, first-use order) and a pool counter `k`.
  - For a statement with `literalText`: the hidden name is `literalText + "#" + std::to_string(k)`; replace its `expr` with a `Symbol` node of that name (same column); add `literalText` to pending if new.
  - Before a `CSECT` or `END` statement, and after an `LTORG` statement: if pending is non-empty, emit one synthetic statement per entry and then `++k`, clear pending. At the end of the list, flush the same way if pending is non-empty.
  - A synthetic statement: `directive = DirectiveKind::Byte`, `items = {DataItem{true, bytes, nullptr}}`, `label = hidden name`, `literalPool = true`, `line` = the line of the statement that placed it (the last statement's line in case 4), `source` = `"*       " + literalText` (8-column label field), `labelCol = 1`, `mnemonicCol`/`operandCol` set so the listing columns line up (use 9 like the other statements in the listing, check `appendListing`).
  - `pass1Directive`/`pass2Directive`: `Ltorg` defines nothing and emits nothing (like `NOBASE`).
  - Statements after `END` are ignored by pass 1, so the pool must come before `END` (case 3), as specified.

- [ ] **Step 5: Outputs.**
  - In `run()`: skip names starting with `=` when filling `info.symbols` and `info.symbolDefinitions`, and skip references to them in `collectReferences` (or filter the result).
  - Fill `info.literals` from the synthetic statements after pass 1: `{literalText, bytes, st.address, st.section, st.line}`; `literalText` is the hidden name without its `#k` suffix.
  - Linker: when building `out.symbols`, skip `=` names.

- [ ] **Step 6: Run the literal tests, then all of CTest**

Run: `cmake --build backend/build && ctest --test-dir backend/build -R "literals\." --output-on-failure && ctest --test-dir backend/build --output-on-failure`
Expected: all PASS (baseline + 7), including the existing `beck_fig2_17_records`, the linker tests and the language-server tests.

- [ ] **Step 7: Commit**

```bash
git add backend/lib/sic-xe
git commit -m "[Feat]: Assemble literals with pools at LTORG, CSECT and END"
```

---

### Task 2: LITTAB in the event and the Assembler tab

**Files:**
- Modify: `backend/lib/sic-xe/src/SICXE.cpp` (the `ProgramAssembled` JSON after linking, `:260-270`, and the single-file path if it builds its own), `api_spec/openapi.yaml` if it documents `ProgramAssembled.details`
- Modify: `frontend/src/lib/simulator/ExecutionEvent.ts` (`AssemblyLiteral` type, `literals` normalized with default `[]`, `literalsFromEvents`), `frontend/src/components/SymbolTable.tsx` (or a new `LiteralTable.tsx` beside it, rendered by the same parent), `frontend/src/components/ExecutionView.tsx`, `frontend/src/components/EditorPage.tsx` (state next to `symbols`, set where `setSymbols(symbolsFromEvents(...))` is), `frontend/src/lib/i18n.tsx`
- Test: `backend/tests/api/test/suites/` (a new `ws-literals.js`, required from `api.test.js`), `frontend/src/lib/simulator/ExecutionEvent.test.ts`, the `SymbolTable`/`LiteralTable` test

**Interfaces:**
- Consumes: Task 1's `AssemblyInfo::literals` (through the linker: the linked program's literal rows need section base + load-address shifting; carry them the same way `SymbolRow` is carried: add a `std::vector<LiteralRow>`-like list to `LinkResult` built in pass 1 with `base` added, or compute in `SICXE.cpp` from `origins`; choose the one that mirrors `symbols` and say which in the report).
- Produces: `ProgramAssembled.details.literals` (Global Constraints); `type AssemblyLiteral = { name: string; value: string; length: number; address: number; section: string; file: string }`; `literalsFromEvents(events): AssemblyLiteral[] | null`.

- [ ] **Step 1: Write the failing tests**
  - API (`ws-literals.js`): load a one-file program `P START 0 / LDA =C'EOF' / LTORG / LDA =X'05' / END P` (use the helpers the other ws suites use to put a file in a project and `load %file`) → `ProgramAssembled.details.literals` deep-equals `[{name:"=C'EOF'", value:"454F46", length:3, address:3, section:"P", file:<the path>}, {name:"=X'05'", value:"05", length:1, address:9, section:"P", file:<the path>}]`, and `details.symbols` has no name starting with `=`. Then the same program loaded at `@1000`: addresses `0x1003` and `0x1009`.
  - `ExecutionEvent.test.ts`: a `ProgramAssembled` without `literals` normalizes to `literals: []`; with one keeps it; a malformed entry is dropped (follow how `symbolArray` treats bad rows).
  - Table test: with two literals, the table shows its title and four columns and the rows `=C'EOF' | 454F46 | 3 | 000003`; with none, the table is not rendered.

Run: `cmake --build backend/build && cd backend/tests/api && API_TEST_PORTS=18450-18459 npm test` and `cd frontend && npx vitest run src/lib/simulator/ExecutionEvent.test.ts <the table test>`
Expected: the new tests FAIL.

- [ ] **Step 2: Implement** the event field and the table. Addresses print as six hex digits like the SYMTAB.

- [ ] **Step 3: Run everything**

Run: the API suite, `npm test` and `npm run lint` in `frontend/`, and `ctest --test-dir backend/build --output-on-failure`.
Expected: all PASS; lint only the baseline.

- [ ] **Step 4: Manual check.** Backend `PORT=8082 HOST=127.0.0.1 backend/bin/api.exe`, frontend `cd frontend && npx next dev -p 3002`. Paste `beck_fig2_15_literals.asm`'s COPY section into a project file (one section, `START 0`, with its EXTREFs removed is enough), Run, open the Assembler tab: the LITTAB lists `=C'EOF'` at the LTORG position. Stop both servers.

- [ ] **Step 5: Commit**

```bash
git add backend frontend api_spec
git commit -m "[Feat]: Report the literal table and show it in the Assembler tab"
```

---

## Report back (fixed format)

1. Tasks done, with commit hashes.
2. Test results vs baseline: CTest, API tests, frontend tests, lint.
3. Deviations from the plan, each with the reason.
4. Open problems or doubts (anything in the Review Focus you could not verify).
5. `git diff --stat <commit before Task 1>..HEAD`.
