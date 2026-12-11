export const FAULLTY_MAIN = `. FAuLLty, a falling-block game for the SIC/XE console. Our own game: our name, tiles, palette,
. scoring and rules.
.
. How to play: add nothing, the project already has a Controller (device 10), a Clock (device 20,
. 60 Hz) and a PPU. Press Run, open the Screen tab (bottom panel) and click it, then press
. Continue. Press Start (Enter) on the title screen.
.   Left / Right  move (hold to repeat)      A (X)  rotate clockwise
.   Down          soft drop, 1 point a row   B (Z)  rotate counter-clockwise
.   Up            hard drop, 2 points a row  Start (Enter)  start and pause
.
. The program is linked from seven files; main.asm is the ENTRY file, loaded at address 0
. because the interrupt work areas sit at fixed addresses.
FAULTY  ENTRY   0
        EXTDEF  STATE
        EXTREF  IOH,INITGFX,INITSCR
        J       BEGIN
. Work area of the I/O interrupts (class IV): the new SW and the new PC. 80E000 is supervisor mode
. with class IV masked, so the handler is not interrupted by the next signal.
        ORG     0x190
        WORD    0x80E000
        WORD    IOH
        ORG     0x200
BEGIN  +JSUB    INITGFX
       +JSUB    INITSCR
        LPS     ENABLE            ; from here on interrupts are taken
GO      LDA     #0
        STA     STATE
. One frame per Clock signal: sleep (IDLE) until the I/O interrupt wakes the CPU.
LOOP    LPS     WAIT
FRAME   J       LOOP
. LPS blocks: SW, PC, then A X L B S T (3 bytes each) and F (6 bytes).
ENABLE  WORD    0x80F000          ; supervisor, every class allowed
        WORD    GO
        RESB    24
WAIT    WORD    0xC0F000          ; the same, and IDLE
        WORD    FRAME
        RESB    24
STATE   WORD    0
        END     FAULTY
`;
