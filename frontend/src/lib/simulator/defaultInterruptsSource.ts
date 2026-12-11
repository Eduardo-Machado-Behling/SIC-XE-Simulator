export const DEFAULT_INTERRUPTS_SOURCE = `. SIC/XE interrupt tour. Read it from top to bottom, then press Run.
.
. This is Beck's interrupt model (System Software, 6.2.1 and Appendix C),
. without I/O channels. Four classes can interrupt the CPU at the
. boundary between two instructions:
.   I   SVC      the program asked for a service (SVC n)
.   II  Program  an instruction failed (illegal, privileged, division
.               by zero, address out of range)
.   III Timer    the interval timer reached 0 (STI sets it)
.   IV  I/O      a device signalled (here: the typed line, device F1,
.               which is channel F)
. Each class has a work area in memory, at 100, 130, 160 and 190. The
. first two words are the NEW status word (SW) and the NEW PC, which
. the program prepares. When an interrupt is taken the CPU stores the
. old SW, the old PC and A, X, L, B, S, T, F in the rest of the work
. area, then loads the new SW and PC. A handler returns with LPS on
. the old-SW block: it loads SW, PC and the registers back.
.
.   work area + 0   new SW        + 6  old SW (ICODE = the cause)
.   work area + 3   new PC        + 9  old PC
.                                 +12  old A, X, L, B, S, T, F
.
. The status word (the CPU tab shows it decoded, under Interrupts):
.   bit 0 MODE (1 = supervisor)   bit 1 IDLE   bits 2-5 ID
.   bits 6-7 CC                   bits 8-11 MASK, one bit per class
.   bits 16-23 ICODE
. 80B000 below is: supervisor, classes I, III and IV allowed, class
. II masked. A new SW of 800000 masks everything while a handler runs.
.
. What this program does, in order:
.   1. LPS loads 80B000: from now on interrupts are taken.
.   2. STI starts the interval timer at 300. It counts instructions
.      (the CPU tab sets how many instructions make one tick).
.   3. SVC 3 calls the class I handler, which writes [SVC 3] with WD.
.   4. The main loop counts in COUNT until something interrupts it.
.   5. Type  input OK  in the terminal while the program runs: the line
.      is sent to device F1 and signals channel F. The class IV
.      handler reads the line with RD and writes it back with WD.
.      (A bare  interrupt F1  signals the channel without a line: the
.      handler's RD then waits, and the F1 prompt takes the line.)
.   6. When the timer reaches 0 the class III handler writes [TIMER]
.      and stops the machine with HALT.
.   7. The project also has a Controller (device 10) and a Clock
.      (device 20) in the right panel. They signal class IV too, so
.      the handler tells the channels apart by ICODE, the low byte of
.      the old SW (at 198): 1 is the Controller (RD takes the byte of
.      buttons held, and the handler writes it as two hex digits),
.      2 is the Clock (the handler counts one more tick in TICKS),
.      anything else is the typed line of device F1.
.
. Expected output after  input OK  is typed during the run:
.   [SVC 3]
.   OK
.   [TIMER]
. COUNT keeps the number of laps of the main loop. Step shows each
. entry as one step: the jump to the handler. Step Back undoes it.
.
. Run this program at load address 0: the work areas are at fixed
. addresses, as they are in Beck's machine.

INTR    START   0

. The main program. It stays below address 100.
BEGIN   LPS     ENABLE  ; 1: enable interrupts
GO      STI     TIME  ; 2: the timer starts
        SVC     3  ; 3: a service call
        LDA     #0
LOOP    ADD     #1  ; 4: count laps
        STA     COUNT
        J       LOOP

. The block LPS loads: SW, PC, then A, X, L, B, S, T (3 bytes each)
. and F (6 bytes).
ENABLE  WORD    0x80B000
        WORD    GO
        RESB    24
TIME    WORD    300
COUNT   WORD    0

. Work area I (SVC): new SW 800000, new PC = SVCH.
        ORG     0x100
        WORD    0x800000
        WORD    SVCH

. Work area III (timer).
        ORG     0x160
        WORD    0x800000
        WORD    TIMH

. Work area IV (I/O).
        ORG     0x190
        WORD    0x800000
        WORD    IOH

        ORG     0x200

. Class I handler. The old SW is at 106, and the service number
. (ICODE) is its low byte. This handler ignores it and writes a fixed
. message, one byte per WD, until the byte 00.
SVCH    LDX     #0
SVCL    CLEAR   $A
        LDCH    SVCMSG,$X
        COMP    #0
        JEQ     SVCEND
        WD      OUTDEV
        TIX     #99
        J       SVCL
SVCEND  LPS     0x106  ; return: SW, PC and registers back

. Class IV handler. RD reads one byte of device F1, which has the
. typed line followed by 00. The handler writes each byte, then a
. new line, and returns.
IOH     CLEAR   $A
        LDCH    0x198  ; ICODE: which channel signalled
        COMP    #1
        JEQ     PADH
        COMP    #2
        JEQ     TICKH
IOF     CLEAR   $A
        RD      INDEV
        COMP    #0
        JEQ     IOEND
        WD      OUTDEV
        J       IOF
IOEND   LDA     #10
        WD      OUTDEV
        LPS     0x196

. Channel 1, the Controller: the buttons held now, as two hex digits.
PADH    CLEAR   $A
        RD      PADDEV
        STCH    BTNS
        SHIFTR  $A,4
        JSUB    HEX
        CLEAR   $A
        LDCH    BTNS
        AND     #15
        JSUB    HEX
        J       IOEND  ; a new line, and back

. Writes the digit 0-15 in A.
HEX     COMP    #10
        JLT     DIGIT
        ADD     #7
DIGIT   ADD     #48
        WD      OUTDEV
        RSUB

. Channel 2, the Clock: one more tick.
TICKH   LDA     TICKS
        ADD     #1
        STA     TICKS
        LPS     0x196

. Class III handler. It writes [TIMER] and stops.
TIMH    LDX     #0
TIML    CLEAR   $A
        LDCH    TIMMSG,$X
        COMP    #0
        JEQ     TIMEND
        WD      OUTDEV
        TIX     #99
        J       TIML
TIMEND  HALT

. Not used here, but this is how a handler for a program interrupt
. looks. Class II has its work area at 130: put 800000 and the
. address of ILLH there, and unmask class II (bit 4000) in the SW
. that LPS loads. For an illegal instruction (ICODE 00) the saved PC
. is the address of the faulty instruction itself, so returning would
. run it again: the handler must end the program instead.
.
. ILLH    HALT

SVCMSG  BYTE    C'[SVC 3]'
        BYTE    X'0A'
        BYTE    0
TIMMSG  BYTE    C'[TIMER]'
        BYTE    X'0A'
        BYTE    0
OUTDEV  BYTE    X'05'
INDEV   BYTE    X'F1'
PADDEV  BYTE    X'10'
BTNS    RESB    1
TICKS   WORD    0

        END     BEGIN
`;
