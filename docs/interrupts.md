# Interrupts

The simulator follows Beck's interrupt model (*System Software*, section 6.2.1 and Appendix C) without I/O
channels. This page is the whole model on one page; the **Interrupts** project (`interrupts.asm`) runs it.

## Status word (SW)

A 24-bit word. Bit 0 is the most significant bit.

| Bits | Field | Meaning |
|---|---|---|
| 0 | MODE | 0 user, 1 supervisor |
| 1 | IDLE | 1: the CPU executes nothing until an I/O interrupt |
| 2-5 | ID | process id, stored and restored |
| 6-7 | CC | condition code: `<` 00, `=` 01, `>` 10 |
| 8-11 | MASK | one bit per class, I to IV (1 = allowed) |
| 16-23 | ICODE | the cause of the last interrupt |

After a load, reset or clear: SW = `800000` (supervisor, everything masked), timer 0, nothing pending. A program
that never touches SW runs as it always did.

## Classes and work areas

| Class | Cause | Work area | ICODE |
|---|---|---|---|
| I, highest | `SVC n` | `100` | n |
| II | program interrupt (below) | `130` | code |
| III | the interval timer reached 0 | `160` | 0 |
| IV, lowest | a device signalled | `190` | channel 0-F |

```
work area +  0  new SW        +  6  old SW  (ICODE set)
             3  new PC           9  old PC
                                12  old A, X, L, B, S, T (3 bytes each), F (6 bytes)
```

The program fills the new SW and new PC. An interrupt is taken **between instructions**, when the highest-priority
pending class is allowed by MASK: the CPU stores SW, PC and the registers in the area (offsets 6 and up), then
loads SW and PC from offsets 0 and 3. A masked interrupt stays pending until the mask allows it. Several I/O
signals before it is taken coalesce per channel; the lowest channel goes first.

## Instructions

| Instruction | Effect |
|---|---|
| `LPS m` | loads SW, PC, A X L B S T F from the 30 bytes at m. A handler returns with `LPS 106` (class I), `136`, `166`, `196`; a program enables interrupts with it |
| `STI m` | the interval timer counts down from the word at m |
| `STSW m` | stores SW at m |
| `SVC n` | class I interrupt with ICODE n |

`LPS`, `STI`, `STSW`, `RD`, `WD`, `TD` are privileged: in user mode they raise program interrupt 01.

## Program interrupts (class II)

| ICODE | Cause | PC saved |
|---|---|---|
| 00 | illegal opcode, or one the simulator does not implement | the faulty instruction |
| 01 | privileged instruction in user mode | the next instruction |
| 02 | memory address out of range | the next instruction (the instruction itself if the fetch failed) |
| 04 | division by zero | the next instruction |

If class II is masked, the run stops with the error message, as before interrupts existed. Other errors (a device that
is not connected) always stop the run.

## Timer, idle and device signals

- **Timer.** `STI` sets it. It decreases by 1 after every N executed instructions (N is set in the CPU tab, default 1)
  and, at 0, raises class III. It does not run while idle.
- **Idle.** An SW with IDLE = 1 stops execution. Only an I/O interrupt wakes the CPU; if class IV is masked, nothing can,
  and the run stops with a message.
- **Signals.** The terminal command `input <text>` sends a line to the program (device F1) at any time and signals
  channel F. Channel F means "F1 has unread input": it stays pending while bytes are queued, and an `RD` that empties
  the queue clears it, so a line typed while the handler waits in `RD` does not interrupt a second time. (When a program
  waits in an `RD` outside a handler, the "F1 ›" prompt takes a plain line as input.) The terminal command `interrupt 10` signals the channel of
  device 10 (the high hex digit, here 1). Future devices use the same path.

## Seeing it

The CPU tab has an **Interrupts** section: SW decoded, the timer and the pending set. The terminal prints one line per
interrupt, for example `⚡ I/O interrupt (channel F) → 000200`. Step takes an interrupt entry as a step of its own, Step
Back undoes an instruction together with the entry after it, and a breakpoint on a handler's first line stops when the
interrupt is taken.

## The tour

`interrupts.asm` (created on the first visit, as the project **Interrupts**):

1. `LPS` loads SW `80B000`: supervisor, classes I, III and IV allowed.
2. `STI` starts the timer at 300 instructions.
3. `SVC 3` runs the class I handler, which writes `[SVC 3]` with `WD`.
4. The main loop counts laps in `COUNT`.
5. `input OK` in the terminal (while the program runs) signals channel F; the class IV handler reads the line with `RD`
   and writes it back.
6. The timer reaches 0: the class III handler writes `[TIMER]` and stops with `HALT`.

Output for the line `OK`: `[SVC 3]`, `OK`, `[TIMER]`, one per line. Run it at load address 0: the work areas have
fixed addresses.
