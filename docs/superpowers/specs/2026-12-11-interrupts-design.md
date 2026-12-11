# SIC/XE interrupts — design

Status: approved by the user on 2026-12-11 (with the builder-check decisions marked "our call").

## Intent and why
The final showcase (T3) is an original falling-block game on a fictional, NES-inspired console whose CPU is SIC/XE. A console game is driven by interrupts: the vertical blank and the controller. Beyond the game, interrupts are the part of Beck's SIC/XE the simulator is missing (future-works E6), and the assignment grades "adequação das definições adotadas": the model must be **Beck's**, not an invention. The user chose option (a): **Beck's full interrupt model, without I/O channels**.

## Goals
1. The status word as Beck defines it, and every rule below working through it.
2. The four interrupt classes, their priorities, work areas, masking, pending interrupts and nesting (Beck §6.2.1, Fig. 6.4–6.6, Appendix C).
3. The system instructions that belong to that model: `LPS`, `STI`, `STSW`, `SVC`, and the privileged-instruction rule.
4. A way for devices to raise I/O interrupts now (before the tools exist): the F1 input device and a WebSocket command. The future tools (controller, frame/PPU) use the same path.
5. Step Back (T8) and breakpoints (T4) keep working across interrupts.
6. The CPU tab shows the decoded SW, the interval timer and the pending interrupts; the terminal trace shows each interrupt taken.
7. An example program and a short doc page, so the professor can see it run (succinct documentation is graded).

## Non-goals
- **I/O channels:** `SIO`, `TIO`, `HIO`, channel programs and commands, channel work areas, block transfer. They stay unimplemented (future work; a "sprite DMA" tool could revive them).
- Memory protection (`SSK`, storage keys, program interrupt 03) and paging/segmentation (codes 10–13).
- Floating point (unchanged, still unimplemented).
- Beck's operating-system layer (WAIT/SIGNAL/REQUEST/RELEASE services, ESBs, dispatcher): SVC codes are passed to the program's own handler; the simulator implements no OS.
- The tools (controller, PPU, …) and their configuration UI: a separate design.

## Anti-goals (a failure even if it works)
- A model that differs from Beck where Beck is explicit (bit positions, addresses, priorities, what LPS restores).
- Breaking existing programs: every program that never touches SW, LPS or the work areas must behave exactly as today (same results, same errors), apart from the visible SW value.

## Constraints
- Executes on a branch that already has T1+T2 (batched `step(count)`, devices F1/05, `ProgramHalted`, `InputRequested`, `DeviceWrite`), T8 (step back, `instruction_undone`) and T4 (breakpoints, after-instruction check). It changes `SICXE::step` heavily, so it comes **after** them.
- Bit numbering is Beck's: bit 0 is the most significant bit of the 24-bit word.
- Commit messages without Co-Authored-By; both languages for every UI string; no new dependencies.

## The model (Beck, with our calls marked)

### Status word (Appendix C)
| Bits | Field | Use |
|---|---|---|
| 0 | MODE | 0 = user, 1 = supervisor |
| 1 | IDLE | 0 = running, 1 = idle |
| 2–5 | ID | process identifier (stored and restored, no other effect) |
| 6–7 | CC | condition code |
| 8–11 | MASK | 1 = class allowed. **Our call:** bit 8 = class I (SVC), 9 = II, 10 = III, 11 = IV (Beck says one bit per class, not which) |
| 12–15 | — | unused |
| 16–23 | ICODE | interruption code |

As 24-bit values: MODE `0x800000`, IDLE `0x400000`, MASK I/II/III/IV `0x008000` / `0x004000` / `0x002000` / `0x001000`, ICODE = low byte.

**Existing bug to fix:** the CPU keeps CC in `SW[0] & 0xC0` (bits 0–1, Beck's MODE and IDLE), with `<` = `0x00`, `=` = `0x40`, `>` = `0x80` (`Instructions.cpp:23-26`). CC moves to bits 6–7 (`SW[0] & 0x03`) with the same encoding shifted down: `<` = 00, `=` = 01, `>` = 10 (our call: Beck does not give the encoding). Only `Instructions.cpp` reads or writes CC today; the frontend shows SW as a raw word and does not decode CC.

**State after load, reset and clear (our call):** SW = `0x800000` (supervisor, not idle, ID 0, CC 0, all classes masked, ICODE 0); interval timer 0; nothing pending. A bare machine with no OS runs in supervisor mode, so today's programs (which use RD/WD/TD, privileged in Beck) keep working, and with every class masked no interrupt can surprise them.

### Classes, causes and work areas (§6.2.1, Appendix C)
| Class | Priority | Cause | Work area | ICODE |
|---|---|---|---|---|
| I SVC | highest | `SVC n` | 100 | n |
| II Program | | an error during an instruction (below) | 130 | condition code |
| III Timer | | the interval timer reached 0 | 160 | 0 |
| IV I/O | lowest | a device signal | 190 | channel number (0–F) |

Work area layout, from its base `w`: `w+0` new SW, `w+3` new PC, `w+6` old SW, `w+9` old PC, `w+12` (`w+0xC`) the register save area A, X, L, B, S, T (3 bytes each) then F (6 bytes): 24 bytes, ending at `w+0x24`.

### Taking an interrupt
Interrupts are recognised **between instructions only**, at a **boundary check** that runs (a) right after every executed instruction, and (b) at the start of every `step(count)` call, for signals that arrived while the machine was paused (our call). At a boundary the CPU looks for the highest-priority pending class whose MASK bit is 1 in the current SW. If one exists:
1. The pending flag for that cause is cleared (for class IV, the flag of the chosen channel).
2. ICODE in the current SW is set to the cause's code.
3. SW → `w+6`, PC → `w+9`, A X L B S T F → `w+0xC…` (memory writes).
4. SW ← (`w`), PC ← (`w+3`) (register writes). Execution continues at the new PC.

One interrupt is taken per boundary; after its handler's first instruction runs, the next boundary may take another (nesting). The interrupt entry is not an instruction (it does not count in `step(count)`). It emits an event (below).

**Batches and single steps (our calls):**
- After an entry at (a), the T4 breakpoint check runs on the handler's first PC, so a breakpoint there stops the batch; then the batch continues as usual.
- An entry at (b) is taken before anything executes. A **single Step** whose call starts with an unmasked pending interrupt takes **only the entry** and stops, so one click shows the jump to the handler. A batch may therefore end with 0 instructions executed and an `InterruptTaken`: T1's run loop must count `InterruptTaken` as progress (its rule "no `InstructionExecuted` and no stop reason means halted" becomes "no `InstructionExecuted`, no `InterruptTaken`, no `CpuIdle` and no stop reason").
- The editor preview after the batch shows the instruction at the PC that will execute next (the handler's first instruction after an entry).

**PC saved (our calls):**
- SVC, and program interrupts found once the instruction is decoded (01 privileged, 04 division by zero, 02 on an operand address): the address of the **next** instruction (its length is known). Returning with `LPS` resumes after the culprit.
- Program interrupts found **while decoding** (00 illegal or unimplemented opcode, 02 when the fetch itself is out of range): the address of the **faulting instruction** (its length is unknown). A handler that simply returns would retry it forever; handlers for code 00 must end the program or move the saved PC themselves, and the tour shows this.
- Checks that can fail (privilege, division by zero) run before the instruction writes anything. A fault raised mid-execution (an out-of-range memory write after JSUB already wrote L) keeps the writes made so far (our call; Beck is silent).

### Pending flags and priority inside class IV
- One pending flag per channel (16) for class IV, one for III, and the synchronous causes of I and II.
- A device raises the flag of its channel = the high hex digit of its device number (devices `20`–`2F` → channel 2, Beck §6.2.3). Several signals before the interrupt is taken coalesce into one.
- Among pending I/O channels, the **lowest channel number wins** (our call; Beck orders classes, not channels).
- Masked interrupts stay pending until the mask allows them; then the highest priority goes first (Beck).

### Program interrupts (class II)
Codes (Appendix C) that we raise:
| ICODE | Cause in our CPU |
|---|---|
| 00 | illegal instruction: an opcode that is not an instruction, or one the simulator does not implement (floating point, SIO/TIO/HIO, SSK) |
| 01 | privileged instruction in user mode: `LPS`, `STI`, `STSW`, `RD`, `WD`, `TD`, `SIO`, `TIO`, `HIO`, `SSK` (the "P" notes of Appendix A) executed with MODE = 0 |
| 02 | address out of range: a memory access outside the address space |
| 04 | arithmetic overflow, **our call:** division by zero (Beck's text names it as a program interrupt; Appendix C has no separate code). Integer addition keeps wrapping as today. |

**Errors outside this table stay hard stops (our call):** "device XX is not connected", an RD with no input on a device other than F1, "Invalid operand type", and any other error the simulator raises today keep stopping the run with the same message, masked or not.

**If class II is masked when a program condition occurs (our call):** the CPU cannot continue that instruction, so the simulator reports the error and stops exactly as it does today (same message), with the SW unchanged. This keeps every existing program and test behaving as before, since programs start with every class masked.

### Instructions
| Instruction | Format, opcode (Appendix A) | Effect |
|---|---|---|
| `LPS m` | 3/4, D0, privileged | SW, PC, A X L B S T F ← the 30 bytes at m (3 + 3 + 6×3 + 6), laid out like a work area's old-SW block (SW, PC, A, X, L, B, S, T, F). This is how a handler returns (`LPS 196`) and how a program enables interrupts (LPS on a block it prepared). |
| `STI m` | 3/4, D4, privileged | interval timer ← (m..m+2) |
| `STSW m` | 3/4, E8, privileged | m..m+2 ← (SW) |
| `SVC n` | 2, B0, r1 = n | raises class I with ICODE = n; taken right after this instruction if class I is unmasked, else stays pending |

The assembler must accept `SVC n` (format 2, `n` 0–15 in r1) if it does not already; `LPS`, `STI`, `STSW` must assemble as format 3/4 memory instructions.

### Interval timer (class III)
`STI` sets it. It is part of the CPU (Beck: "an interval timer within the CPU"), not a tool; wall-clock clocks such as the console's vertical blank are external Clock tools raising class IV (tools design).

**Time base, configurable in the CPU tab (decided with the user):** Beck decrements it once per millisecond of CPU time used. We define the millisecond in instructions: the timer decreases by 1 after every **N** executed instructions (not while idle), where N is the CPU tab's setting pt "Instruções por milissegundo do temporizador" / en "Instructions per timer millisecond", a whole number from 1 to 1,000,000, default **1**. Counting instructions keeps runs deterministic and testable. When the timer reaches 0, class III becomes pending; it stays at 0 until the next `STI`.
- The setting is per project, stored in the browser next to the link settings, and sent to the backend with a new WebSocket command `timerbase <n>` after every load and whenever it changes (errors: "timerbase takes a whole number from 1 to 1000000"). The DLL keeps an instruction counter toward the next tick; it is reset by load, reset, clear and `STI`, and journaled with the timer (Step Back restores it).
- The CPU tab's "Interrupts" section shows `TIMER` (decimal and hex) and this setting as an editable field, styled like the speed panel's number field.

### IDLE
Loading an SW with IDLE = 1 (through LPS or an interrupt's new SW) stops instruction execution until an interrupt is taken (which loads the handler's SW). While idle:
- `step(count)` executes nothing, returns 0 and, the first time, emits `CpuIdle`.
- The run loop (T1) keeps polling at frame rate instead of stopping, so `input`/`interrupt` commands can wake the CPU. (This changes T1's rule "a response with no InstructionExecuted and no stop reason means halted": `CpuIdle` is a separate state.)
- Only class IV can wake an idle CPU (the timer does not run while idle, and SVC and program interrupts need an instruction). If class IV is masked while idle, nothing can ever wake it: the run stops with pt "CPU ociosa com as interrupções de E/S mascaradas" / en "CPU idle with I/O interrupts masked".

### Device signals now
- **`input <text>` (T2)** also raises the pending flag of channel F (device F1).
- **New WebSocket command `interrupt <hex device>`** (1–2 hex digits) raises the flag of that device's channel; the result is the current pending set. Error for anything else: "interrupt takes a device number from 00 to FF". The terminal gets a matching `interrupt <device>` command (useful in the video to show an interrupt by hand).
- The future tools call the same host function.

### Events
- `{"type":"InterruptTaken","class":1-4,"icode":n,"from":<old PC>,"to":<new PC>}` (non-mutating; the state changes are the usual RegisterWrite/MemoryWrite events, so the existing frontend applies them).
- `{"type":"CpuIdle"}`.
- The CPU tab: the SW row decoded (MODE, IDLE, ID, CC, MASK as four letters or ticks, ICODE), the interval timer, and the pending set (classes, and I/O channels). The terminal trace prints one line per `InterruptTaken`, e.g. pt "⚡ interrupção de E/S (canal F) → 000400" / en "⚡ I/O interrupt (channel F) → 000400".

### Step Back and breakpoints
- An interrupt entry is part of the instruction boundary it happened at. Step Back undoes the instruction **and** an interrupt entry that followed it, restoring registers and memory through the usual events.
- **The interval timer and the pending set are machine-state pseudo-registers (our call):** `TIMER` (24 bits) and `PEND` (bit per class I–III and per I/O channel 0–F), declared in the architecture's register list with an `internal` flag. Every change goes through `RegisterWrite`, so the frontend receives them like any register and Step Back restores them through the event log with no extra journal; `IDLE` lives in SW already. The CPU tab shows internal registers in their own "Interrupts" section (decoded), not in the register grid. The `interrupt <device>` result reads `PEND`.
- **External signals survive Step Back (our call):** a flag raised by `input` or `interrupt` while paused is written as its own `RegisterWrite` on `PEND` outside any instruction; undoing the previous instruction restores `PEND` to its value before that instruction and then ORs back the external raises recorded since, so typed input never loses its interrupt.
- The breakpoint check (T4, after an instruction) runs after any interrupt entry, on the PC that will execute next (so a breakpoint on a handler's first line stops when the interrupt is taken).

### Example program and doc
- A **second default project named "Interrupts"**, created on the first visit next to today's default project (`frontend/src/app/page.tsx` creates the first one from `defaultProjectFiles()`; add a sibling `interruptsProjectFiles()`). Its main file is `interrupts.asm`, a tour like the macro tour. When the tools exist, this project also gets a saved tool setup (a Clock tool and a Controller) and its tour is extended; that belongs to the tools design.
- `interrupts.asm`: it prestores the I/O and SVC work areas, enables interrupts with `LPS`, echoes typed input through an I/O-interrupt handler (channel F) while the main loop counts, issues an `SVC 3` whose handler prints a message with `WD`, and uses `STI` for a timer interrupt that ends the program. It states its expected output.
- `docs/interrupts.md`: the model in one page (tables above, the work-area picture, LPS, the example's walk-through).
- Tests run the example to HALT through the API with fixed input and check its output.

## Approaches
1. **Beck's model in the DLL, journaled state (chosen).** Everything lives in the SIC/XE DLL next to the CPU; the host only gains the device-signal entry point and the commands. Faithful, keeps the plug-in architecture (another architecture DLL would define its own interrupts).
2. Interrupts in the host (generic for every architecture): rejected; the classes, work areas and SW layout are SIC/XE-specific, and the host would need SIC/XE knowledge.
3. A simplified console-only model (I/O + MASK + LPS): rejected by the user (option b).

## Left to the builder
- Data structures for the pending set and the per-instruction journal.
- How `SVC` and the privileged check plug into the existing instruction classes.
- The exact look of the decoded SW and the pending/timer rows (follow `RegisterTable`).
- The wording of the doc page and the example's comments (both languages are only required for UI strings).
