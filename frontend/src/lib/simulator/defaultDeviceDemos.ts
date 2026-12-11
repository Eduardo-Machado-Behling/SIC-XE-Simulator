// Two small programs of the "Interrupts" project, each runnable on its own (open it and press Run):
// one prints every key press of the Controller, the other prints every interval-timer interrupt.

export const DEFAULT_CONTROLLER_SOURCE = `. Controller demo: prints every key press of the Controller.
.
. Press Run, then send keys to the Controller: click the Screen tab
. (or press Ctrl+Shift+K) and press X, Z, Shift, Enter or the arrows.
. Each press prints KEY and the controller byte in hex, one bit per
. button (the Controller tab in the right panel shows the same byte):
.   bit 0 A (X)       bit 1 B (Z)      bit 2 Select (Shift)
.   bit 3 Start (Enter)  bit 4 Up  bit 5 Down  bit 6 Left  bit 7 Right
. So X prints KEY 01, Enter prints KEY 08, Up and Right together
. print KEY 90. Letting go of every key reads 00, which is not printed.
.
. The Controller is device 10 and signals I/O channel 1 (class IV).
. The CPU waits in the IDLE state, so it runs no instructions until a
. device signals; the handler returns to waiting with LPS.

PAD     START   0
BEGIN   LPS     WAITSW  ; wait, with class IV allowed

. The block LPS loads: SW, PC, then A, X, L, B, S, T and F.
. C01000 is supervisor, IDLE, and class IV unmasked.
WAITSW  WORD    0xC01000
        WORD    BEGIN
        RESB    24

. Work area IV (I/O): new SW 800000 (everything masked), new PC = IOH.
        ORG     0x190
        WORD    0x800000
        WORD    IOH

        ORG     0x200

. The ICODE (low byte of the old SW, at 198) is the channel. The Clock
. of this project signals channel 2: ignore it and keep waiting.
IOH     CLEAR   $A
        LDCH    0x198
        COMP    #1
        JEQ     PADH
        LPS     0x196

PADH    CLEAR   $A
        RD      PADDEV  ; the buttons held now
        COMP    #0
        JEQ     DONE
        STCH    BTNS
        LDX     #0
MSGL    CLEAR   $A
        LDCH    KEYMSG,$X
        COMP    #0
        JEQ     DIGITS
        WD      OUTDEV
        TIX     #99
        J       MSGL
DIGITS  CLEAR   $A
        LDCH    BTNS
        SHIFTR  $A,4
        JSUB    HEX
        CLEAR   $A
        LDCH    BTNS
        AND     #15
        JSUB    HEX
        LDA     #10
        WD      OUTDEV
DONE    LPS     0x196  ; back to waiting

. Writes the digit 0-15 in A.
HEX     COMP    #10
        JLT     DIGIT
        ADD     #7
DIGIT   ADD     #48
        WD      OUTDEV
        RSUB

KEYMSG  BYTE    C'KEY '
        BYTE    0
OUTDEV  BYTE    X'05'
PADDEV  BYTE    X'10'
BTNS    RESB    1

        END     BEGIN
`;

export const DEFAULT_TIMER_SOURCE = `. Timer demo: prints every interrupt of the interval timer.
.
. Press Run: the program prints TIMER 1, TIMER 2, ... until you stop
. it. STI starts the timer at TIME; it counts down by 1 every N
. instructions (N is set in the CPU tab, under Interrupts), and at 0
. the class III interrupt is taken. The handler prints the count and
. starts the timer again with STI. The handler's own instructions
. count too, so with N = 1 it fires about every 170 instructions:
. at 100 instructions a second, a line every 2 seconds or so.

TICK    START   0
BEGIN   LPS     ENABLE  ; class III allowed from now on
GO      STI     TIME
LOOP    J       LOOP

. The block LPS loads: SW, PC, then A, X, L, B, S, T and F.
. 802000 is supervisor and class III unmasked.
ENABLE  WORD    0x802000
        WORD    GO
        RESB    24
TIME    WORD    100
COUNT   WORD    0

. Work area III (timer): new SW 800000, new PC = TIMH.
        ORG     0x160
        WORD    0x800000
        WORD    TIMH

        ORG     0x200

TIMH    LDA     COUNT
        ADD     #1
        STA     COUNT
        LDX     #0
MSGL    CLEAR   $A
        LDCH    TIMMSG,$X
        COMP    #0
        JEQ     NUMBER
        WD      OUTDEV
        TIX     #99
        J       MSGL
NUMBER  LDA     COUNT
        JSUB    PRDEC
        LDA     #10
        WD      OUTDEV
        STI     TIME  ; the next interval
        LPS     0x166  ; back to the loop

. Writes A in decimal. The digits come out last first, so they are
. kept in DIGS and written back to front.
PRDEC   STA     NUM
        LDX     #0
PDIV    LDA     NUM
        DIV     #10
        STA     QUOT
        MUL     #10
        STA     TENS
        LDA     NUM
        SUB     TENS
        ADD     #48
        STCH    DIGS,$X
        TIX     #0  ; X + 1
        LDA     QUOT
        STA     NUM
        COMP    #0
        JGT     PDIV
        LDS     #1
PPUT    SUBR    $S,$X
        LDCH    DIGS,$X
        WD      OUTDEV
        CLEAR   $A
        COMPR   $X,$A
        JGT     PPUT
        RSUB

TIMMSG  BYTE    C'TIMER '
        BYTE    0
OUTDEV  BYTE    X'05'
NUM     WORD    0
QUOT    WORD    0
TENS    WORD    0
DIGS    RESB    8

        END     BEGIN
`;
