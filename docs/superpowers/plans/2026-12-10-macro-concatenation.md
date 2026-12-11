# Macro Parameter Concatenation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline (no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish parameter concatenation in the macro processor. Text *before* a parameter already works (`X.ID`), so pin it with tests. Add Beck's `->` operator for text *after* a parameter (`ID->A`). Then teach it in the macro tour.

**Architecture:** One change in `toPieces` (`backend/lib/sic-xe/src/Assembler/macro_text.cpp`): right after a parameter is matched, a `->` that immediately follows it is consumed and produces no text, so the next piece joins the parameter. Body lines are stored as pieces (`Text`, `Param`, `Serial`) and travel through nested expansions as pieces (`macro_processor.cpp:318` reuses `line.pieces`), so nested definitions need no extra work. The display form writes the `->` back, so the Macros tab stays unambiguous (`#1->1` is not `#11`).

**Tech Stack:** C++20, the dependency-free `TEST`/`CHECK` runner in `backend/lib/sic-xe/test/test_macro_processor.cpp` (one CTest per case), the Node API tests in `backend/tests/api`, TypeScript for the tour text.

**Spec:** [2026-12-10-final-video-features.md](../specs/2026-12-10-final-video-features.md), item T7.

## Global Constraints

- Prefix form (already works, do not change it): `.NAME` of a formal is the parameter, so `X.ID` with `ID = K` gives `XK`, by the same rule as `FIM.SER`.
- Suffix form (new): `->` **immediately** after a parameter (no space), in either form (`ID->A` or `.ID->A`), joins the parameter to the text that follows. `ID->A` with `ID = K` gives `KA`. The text after `->` is scanned as usual, so a formal there is substituted too: `P->Q` with `P = A`, `Q = B` gives `AB`.
- A `->` that does not immediately follow a parameter is plain text and is copied unchanged (`X->Y` where X is not a formal; `ID ->A` with a space; anything inside quotes or in a comment).
- `->` at the end of the code part (`STA ID->`) just disappears: `STA K`.
- Display form (`displayBody`, the trace, the Macros tab): a `Param` piece followed directly by another `Param`, or by a `Text` piece whose first character is a word character (letter, digit or `_`), is written with `->` between them. That pair can only come from `->`, because a matched word always ends at a non-word character.
- Do not change `backend/lib/sic-xe/test/data/macro_demo.asm` (its object code is pinned by `demo.expands-and-assembles` and the CLI smoke test).
- Commit messages: `[Feat]: …`, `[Test]: …`, `[Docs]: …`. **No Co-Authored-By or any Claude attribution line.**
- Work only in `C:\Dev\SIC-XE-wt-toolchain`; API tests with `API_TEST_PORTS=18450-18459`.

## Baseline (pre-flight, 2026-12-10)

- CTest: 135/135 pass. API tests: 148/148 pass (`API_TEST_PORTS=18450-18459`). Frontend: 276/276.
- `EditorPage.linker.test.tsx` (rename test, line 255) is flaky under load: if only it fails, re-run that file alone before treating it as a failure.
- `npm run lint` already fails with 1 error (`EditorPage.tsx:252`) and 2 warnings; this plan touches no lint-relevant code, so lint is not part of it.

## Review Focus

1. **Literal prefixes after `->`:** `ID->C'X'` must not turn into a character literal by accident; `C` after `->` is scanned as a word. The existing `literalPrefix` check only fires for `C'`/`X'` right after the `C`, so `->C` followed by `'` would read as a literal. Accept this; do not add a test or special case (YAGNI), but do not break existing `C'…'` handling (covered by `expansion.quotes-comments-registers-untouched`).
2. **`->` after a register-name word** (`$A->B`): the `$` rule already stops `A` from being a parameter, so `->` stays text. Covered by Task 1's "elsewhere" test.
3. **Nested definitions:** an outer formal joined in an inner body (`P->X`) is resolved when the outer macro is called; an inner formal joined (`Q->1`) is resolved when the inner macro is called. Task 1 test.
4. **The display form** must round-trip readable markers: `STA #1->1`, never `STA #11`. Task 1 test.
5. **The tour still runs to HALT** with the old values plus the new ones, and the language server still reports no diagnostics for it. Task 2 (the existing API suite `default-sources.js`).

---

### Task 1: The `->` operator and concatenation tests (backend)

**Files:**
- Modify: `backend/lib/sic-xe/src/Assembler/macro_text.cpp` (`toPieces`, `displayForm`, `outputText`)
- Modify: `backend/lib/sic-xe/src/Assembler/macro_text.hpp` (only the comment above `toPieces`, to mention `->`)
- Test: `backend/lib/sic-xe/test/test_macro_processor.cpp` (new cases after `literal_immediate_survives_expansion`), registered in `backend/lib/sic-xe/CMakeLists.txt` next to the other `add_sicxe_macro_test(... "expansion.…")` lines

**Interfaces:**
- Consumes: `toPieces(std::string_view line, const FormalLookup& lookup) -> PieceLine`, `displayForm(const PieceLine&, bool nested)`, `outputText(const PieceLine&, int serial)`, test helpers `outputLines(r, LineKind::Expanded)`, `display(def)`, `activeDefinition(r, name)`.
- Produces: no new functions. Behavior only.

- [ ] **Step 1: Write the failing tests** in `test_macro_processor.cpp`. Body lines are indented so the first word is the operation. Use the default `MacroProcessor()`.

```cpp
TEST(concatenation_prefix) {   // T7: text before a parameter, X.ID
  auto r = MacroProcessor().process(
      "        MCDEFN\n        CAT ID\n        LDA X.ID\n        STA TAB.ID\n        MCEND\n        CAT K\n");
  CHECK(r.ok());
  CHECK((outputLines(r, LineKind::Expanded) == std::vector<std::string>{"LDA XK", "STA TABK"}));
}

TEST(concatenation_suffix) {   // T7: Beck's -> after a parameter
  auto r = MacroProcessor().process(
      "        MCDEFN\n        CAT ID,P,Q\n        LDA ID->A\n        STA .ID->1\n        ADD P->Q\n"
      "        SUB ID->\n        MCEND\n        CAT K,A,B\n");
  CHECK(r.ok());
  CHECK((outputLines(r, LineKind::Expanded) == std::vector<std::string>{"LDA KA", "STA K1", "ADD AB", "SUB K"}));
  CHECK((display(r.definitions[0]) == std::vector<std::string>{"CAT ID,P,Q", "LDA #1->A", "STA #1->1",
        "ADD #2->#3", "SUB #1", "MCEND"}));
}

TEST(concatenation_arrow_elsewhere_is_text) {   // T7: -> not right after a parameter
  auto r = MacroProcessor().process(
      "        MCDEFN\n        CAT ID\n        LDA X->Y\n        LDA ID ->A\n        BYTE C'ID->A'\n"
      "        CLEAR $A->B\n        LDA ID ; ID->A\n        MCEND\n        CAT K\n");
  CHECK(r.ok());
  CHECK((outputLines(r, LineKind::Expanded) == std::vector<std::string>{
        "LDA X->Y", "LDA K ->A", "BYTE C'ID->A'", "CLEAR $A->B", "LDA K ; ID->A"}));
}

TEST(concatenation_in_nested_definition) {   // T7: outer and inner formals joined inside a nested body
  auto r = MacroProcessor().process(
      "        MCDEFN\n        OUTER P\n        MCDEFN\n        INNER Q\n        LDA P->X\n        STA Q->1\n"
      "        MCEND\n        MCEND\n        OUTER K\n        INNER Z\n");
  CHECK(r.ok());
  CHECK((outputLines(r, LineKind::Expanded) == std::vector<std::string>{"LDA KX", "STA Z1"}));
  const MacroDefinition* inner = activeDefinition(r, "INNER");
  CHECK(inner != nullptr);
  if (!inner) return;
  CHECK((display(*inner) == std::vector<std::string>{"INNER Q", "LDA KX", "STA #1->1", "MCEND"}));
}
```

`activeDefinition` is declared further down the file (before `exercise2_nested_definition_keywords`); place `concatenation_in_nested_definition` after that declaration, or move the helper up. Note the `CLEAR $A->B` line: `A` is not a formal of `CAT` here, so it would stay text anyway; it pins that `->` after a non-parameter word is copied.

Register them in `CMakeLists.txt`:

```cmake
add_sicxe_macro_test(concatenation_prefix "expansion.concatenation-prefix")
add_sicxe_macro_test(concatenation_suffix "expansion.concatenation-suffix")
add_sicxe_macro_test(concatenation_arrow_elsewhere_is_text "expansion.concatenation-arrow-elsewhere")
add_sicxe_macro_test(concatenation_in_nested_definition "nested.concatenation")
```

- [ ] **Step 2: Build and run them; confirm the right ones fail**

Run: `cmake --build backend/build --target sicxe_macro_tests && ctest --test-dir backend/build -R "concatenation" --output-on-failure`
Expected: `expansion.concatenation-prefix` and `expansion.concatenation-arrow-elsewhere` PASS already (current behavior). `expansion.concatenation-suffix` and `nested.concatenation` FAIL (output `K->A` / `K->X`). If the prefix test fails, stop and report: the spec says it already works.

- [ ] **Step 3: Implement `->` in `toPieces`**

In both places where a parameter piece is pushed (the `.NAME` branch, `out.push_back(*param)` after `lookup(word, i + 1)`, and the bare-word branch, `out.push_back(*param)` after `lookup(word, i)`), after setting `i = end`: if `i + 1 < codeEnd` and `line[i] == '-'` and `line[i + 1] == '>'`, advance `i` by 2. Keep the bounds on `codeEnd` (the comment part is never scanned). Restructure the two branches as needed so `i = end` is set before the check; behavior for every other input must stay identical.

- [ ] **Step 4: Write `->` back in the display form**

In `displayForm` and `outputText`, after writing a `Param` piece, write `->` when the next piece in the line is a `Param`, or a `Text` whose first character satisfies `isWordChar`. Share this as one helper in the anonymous namespace, e.g. `bool joinsNext(const PieceLine& line, std::size_t i)`. Update the comment above `toPieces` in `macro_text.hpp` with one line on `->`.

- [ ] **Step 5: Run the new tests, then the whole macro suite and the load tests**

Run: `cmake --build backend/build && ctest --test-dir backend/build -R "sicxe\.(macro|load)\." --output-on-failure`
Expected: all PASS, including `sicxe.macro.cli-smoke` and `sicxe.macro.demo.expands-and-assembles`.

- [ ] **Step 6: Run the full CTest suite**

Run: `ctest --test-dir backend/build --output-on-failure`
Expected: 139/139 (135 + 4).

- [ ] **Step 7: Commit**

```bash
git add backend/lib/sic-xe/src/Assembler/macro_text.cpp backend/lib/sic-xe/src/Assembler/macro_text.hpp backend/lib/sic-xe/test/test_macro_processor.cpp backend/lib/sic-xe/CMakeLists.txt
git commit -m "[Feat]: Join text after a macro parameter with the -> operator"
```

---

### Task 2: Teach concatenation in the macro tour

**Files:**
- Modify: `frontend/src/lib/simulator/defaultMacroSource.ts`
- Modify: `backend/tests/api/test/suites/default-sources.js:58-100` (the `macro.asm … runs to HALT` test)

**Interfaces:**
- Consumes: Task 1's behavior.
- Produces: the tour's new macro `COPIA` and symbols `NC`, `VALN`.

- [ ] **Step 1: Update the API test first** (it runs the tour through the real backend):
  - Test title: `'macro.asm expands, assembles and runs to HALT with N = 10, MAIOR = 10, TRIPLO = 30, NC = 10, VALN = 10'`.
  - Expansions: append `[6, 'COPIA', null]`.
  - Executed list: `['LDA', 'ADD', 'STA', 'LDA', 'COMP', 'JGT', 'STA', 'LDA', 'MUL', 'STA', 'LDA', 'STA', 'STA', 'HALT']`, `steps` 14, and the comment above it: `// DOBRA 3, MAXIMO 4 (JGT skips LDA M), MULTK 3, COPIA 3, then HALT: 14 steps.`
  - Add `assert.deepEqual(word('NC'), [0x00, 0x00, 0x0a], 'NC = 0x00000A');` and the same for `VALN`.

- [ ] **Step 2: Run it and confirm it fails**

Run (Git Bash): `cd backend/tests/api && API_TEST_PORTS=18450-18459 npm test`
Expected: the macro.asm test FAILS (5 expansions, 11 steps); everything else as in the pre-flight baseline. (The suite spawns the built `api.exe`; rebuild first if Task 1 changed it: `cmake --build backend/build`.)

- [ ] **Step 3: Edit the tour** in `defaultMacroSource.ts`:
  - Intro line 3-5: the list becomes "…unique labels with .SER, parameter concatenation, and a macro whose call defines another macro." Rewrap to the file's ~68-column width.
  - Insert step 9 after step 8 (before ". The program."), then the definition, written in the same style as the other steps:

```
. 9. Concatenation joins a parameter to the text around it. Text
.    before a parameter: write a dot before the formal, VAL.V, the
.    same rule as FIM.SER; with V = N it gives VALN. Text after a
.    parameter: write -> right after the formal, V->C; with V = N it
.    gives NC. A -> anywhere else is plain text.
        MCDEFN
        COPIA V              ; V->C = V and VAL.V = V
        LDA V
        STA V->C
        STA VAL.V
        MCEND
```

  - Program: add `        COPIA N              ; NC = VALN = N = 10` after the `MULTK N,TRIPLO` line, and add `NC      RESW 1` and `VALN    RESW 1` after `TRIPLO  RESW 1`.
  - The header line of the program: "After a run to HALT: N = 10 (0x00000A), MAIOR = 10 (0x00000A), TRIPLO = 30 (0x00001E), NC = VALN = 10." (rewrap).
  - "Not supported": delete the line `. - parameter concatenation;`.

  Check: the comment on the `COPIA` prototype line is after `;`, so its `V->C` and `VAL.V` are not substituted (comments are copied as written).

- [ ] **Step 4: Run the API tests, then the frontend tests**

Run: `cd backend/tests/api && API_TEST_PORTS=18450-18459 npm test`
Expected: 148/148 PASS, including `macro.asm gets no diagnostics from the language server`.
Run: `cd frontend && npm test`
Expected: 276/276 (the frontend tests compare against `DEFAULT_MACRO_SOURCE` itself, so they follow the edit).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/simulator/defaultMacroSource.ts backend/tests/api/test/suites/default-sources.js
git commit -m "[Docs]: Teach parameter concatenation in the macro tour"
```

---

## Report back (fixed format)

1. Tasks done (1, 2), with commit hashes.
2. Test results: CTest pass/fail counts, API tests, frontend tests, each compared with the pre-flight baseline.
3. Deviations from this plan, each with the reason.
4. Open problems or doubts.
5. `git diff --stat final-video...HEAD`.
