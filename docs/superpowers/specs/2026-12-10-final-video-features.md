# Features to build before writing the final script

These are taken from [future-works.md](future-works.md) and ordered by how much each one improves the video. Every one of them fills a gap where all four A+ videos had something we can't show yet ([report.md](report.md), P7). Everything left over stays in future-works.md, as material for the video's "Limitações e trabalhos futuros" section.

The script gets rewritten only after the **Must** items are done and tested.

## Must

### T1 · Run to HALT, with Pause and a speed control (fixes E1)
Today: Run assembles and loads, and execution is one Step at a time. `Simulator::run()` is empty, and the HALT state never leaves the DLL: `SICXE` keeps an `m_halted` flag, but nothing in the host or the frontend reads it.
- [ ] Report HALT to the frontend: a new execution event (or a flag on the step batch) that crosses from the DLL to the host and then to the frontend.
- [ ] Add a frontend loop that sends `step` repeatedly, with a delay set by a speed control. It stops on HALT, on an error, or on Pause, and has a step limit so an endless loop can't hang the page.
- [ ] Add a Continue/Pause button beside Step, with a keyboard shortcut, and the palette and terminal entries. (Decision D1 below.)
- [ ] Tests: the loop stops on HALT, on the step limit, and on Pause; the HALT event is sent exactly once.
- Effort: **small to medium**. Most of it is frontend work; the HALT signal touches the DLL interface.

### T2 · Terminal I/O: RD, WD, TD (fixes E4)
Today all three throw "unimplemented". The xterm terminal is already in the interface.
- [ ] WD: write the rightmost byte of register A to the terminal, as an output event.
- [ ] TD: set the condition code to "ready" (`<`) for the devices we support.
- [ ] RD: if input is waiting, load the next byte into the rightmost byte of A. If not, **pause execution with a "waiting for input" event**. The terminal then takes a line from the user and execution resumes. The run loop from T1 has to respect this pause.
- [ ] Device numbers (decision D2 below).
- [ ] Tests: echo (RD then WD), a WD-only output program, and RD pausing the run with no input.
- Effort: **medium**. RD's pause-and-resume is the hard part.

### T3 · A demo project for the final video
Depends on T2.
- [ ] One program that uses all four components: macros (a nested call, `.SER`, and if it fits, a definition inside a definition), at least 3 files with EXTDEF/EXTREF in both directions, input through RD, and output through WD.
- [ ] Each module visibly does its own part (group 01's pattern), so it's obvious that every file ran.
- [ ] Short inputs that finish in seconds, with a result we can predict and say out loud.
- [ ] Commit it as a default project (like `linker` and the macro tour), so the professor can run it.
- [ ] One API test that runs it to HALT with a fixed input and checks the output.
- Effort: **small**.

## Should

### T4 · Breakpoints (fixes E2)
- [ ] Click in the editor's margin to toggle a breakpoint. The run loop from T1 stops when it reaches one.
- [ ] They're kept by file and line, so they survive the address changes when the program is relocated.
- Effort: **small to medium**. It lets the demo jump straight to the interesting instruction, without stepping to it.

### T8 · Step back (fixes E3)
Most of it already exists in the backend. `EventManager` has `undo()`/`redo()`, every `RegisterWrite`/`MemoryWrite` stores its `old_value` and has `restore()`, and `Simulator.hpp` has a commented-out `Delta unstep()`.
- [ ] `unstep`: undo the events back to the start of the previous instruction, which is the last instruction-fetch boundary.
- [ ] Send the result to the frontend. It currently only applies events forward, so it needs either "reverted" events with the restored values, or a fresh snapshot of registers and memory.
- [ ] State inside the DLL that the event log doesn't cover: the `m_halted` flag (stepping back from HALT must clear it), and, after T2, any input RD consumed (it must go back to the input buffer, or be logged as an event).
- [ ] A Step Back button beside Step, with a shortcut and palette and terminal entries. It's disabled at the start of the program; a Run clears the history, as it does today.
- [ ] Tests: step then step back gives back the same registers and memory; stepping back from HALT; stepping back over RD and WD.
- Effort: **small to medium**, since the undo machinery exists. The work is sending the result to the frontend and handling the DLL's own state.
- In the video it pairs well with T1: run past the interesting instruction, step back, and show the previous values.

### T7 · Parameter concatenation (fixes M2)
Text before a parameter already works (`X.ID` with `K` gives `XK`), but nothing tests or documents it, and the macro tour wrongly lists concatenation as unsupported.
- [ ] Add a test for the prefix case, `X.ID`.
- [ ] Support the suffix case with Beck's `->` operator: `ID->A` with `K` gives `KA`. This goes in `toPieces` ([macro_text.cpp](../../../backend/lib/sic-xe/src/Assembler/macro_text.cpp)), right after a parameter is matched.
- [ ] Tests for the suffix case, `->` after something that isn't a parameter (left unchanged), and the case inside a nested definition.
- [ ] Update the tour ([defaultMacroSource.ts](../../../frontend/src/lib/simulator/defaultMacroSource.ts)): remove concatenation from "Not supported" and add a numbered step showing both cases.
- Effort: **small** (about half a day). In the video it's one line in the macro section.

## Could (only if time is left; each makes a good demo moment)

### T5 · Literals and LTORG (fixes A1)
- [ ] `=C'EOF'`, `=X'05'`, a literal pool at `LTORG` and at END, and a LITTAB shown in the Assembler tab.
- Payoff: together with T2, **Beck's COPY program (Fig. 2.10) runs unchanged**. That's strong correctness evidence: "the book's own program, the book's own object code".
- Effort: **medium**.

### T6 · The ligador-relocador variant as an option (fixes L1)
- [ ] A setting: the linker relocates using the load address, and the loader becomes absolute.
- Payoff: the video can show **both variants from the assignment** and compare them in about 20 seconds. The doc already says it's a small change.
- Effort: **small**.

## Decisions to make before T1 and T2

| # | Decision | Decided |
|---|---|---|
| D1 | What happens when you press Run | **(b)**: Run stays assemble-and-load. A separate Continue/Pause button runs the program. |
| D2 | Device numbers for RD/WD | **(a)**: Beck's convention, F1 is input and 05 is output. |
| D3 | The speed control | **A panel split in two rows.** Top: preset buttons for 1, 10, 100, 5000, 10000 and MAX (instructions per second). Bottom: a slider showing the current speed, with an editable number. Typing moves the slider, sliding updates the number, and a preset updates both. **Waiting on three details:** (1) speeds above about 60/s run in batches through a new backend `step <n>` command, sent once per screen frame; (2) the slider is logarithmic from 1 to 10,000, with MAX as the last notch; (3) **decided: a fixed panel in the CPU tab, above the registers**; preview awaiting approval. |

## Not before the video
Everything else in future-works.md: floating point (E5), system instructions (E6), the remaining macro processor extensions (M1, M3–M8), program blocks (A2), the linker and loader variants (L2–L7), and the platform items (P1–P6). They work better as future work. P1 (a second architecture DLL) in particular fits the architecture section well.
