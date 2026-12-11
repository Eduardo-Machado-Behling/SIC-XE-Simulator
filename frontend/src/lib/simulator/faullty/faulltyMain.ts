export const FAULLTY_MAIN = `. FAuLLty, a falling-block game for the SIC/XE console. Our own game: our name, tiles, palette,
. scoring and rules.
.
. How to play: the project already has a Controller (device 10), a Clock (device 20, 60 Hz) and
. a PPU. Press Run, open the Screen tab (bottom panel) and click it, then press Continue. Press
. Start (Enter) on the title screen.
.   Left / Right  move (hold to repeat)      A (X)  rotate clockwise
.   Down          soft drop, 1 point a row   B (Z)  rotate counter-clockwise
.   Up            hard drop, 2 points a row  Start (Enter)  start and pause
.
. The program is linked from seven files; main.asm is the ENTRY file, loaded at address 0
. because the interrupt work areas sit at fixed addresses.
.   main    the frame loop and the game's states      pieces  the pieces and their moves
.   input   interrupt handler, presses, auto-repeat   board   cells, collisions, full rows
.   render  everything drawn into the PPU             rng     the random pieces
.   gfx     tiles and palettes
. The states: 0 title, 1 playing, 2 paused, 3 clearing rows, 4 game over, 5 redraw, 6 next piece.
FAULTY  ENTRY   0
        EXTDEF  STATE,SCORE,LINES,LEVEL,GLIM,GRAVC,CLEARC
        EXTREF  IOH,INITGFX,INITSCR,INPUTFR,FRAMES,PRESS,BTNS
        EXTREF  RNGSTEP,RNGSEED,RANDPIECE,CLEARBOARD,SPAWN,NEXTP,TRYMOVE,MDX,MDY,MDR
        EXTREF  PX,PY,ROT,PID,CX,CY,CR,CP,LOCKP,FULLROWS,REMOVEFULL,NFULL
        EXTREF  SCRTITLE,SCRPLAY,SCRPAUSE,SCRRESUME,SCROVER
        EXTREF  DRAWPIECE,DRAWBOARD,DRAWSTATS,DRAWNEXT,FLASHROWS,FMODE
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
FRAME  +LDA     FRAMES            ; a Controller signal wakes the CPU too, but only the Clock makes a frame
        COMP    LASTF
        JEQ     LOOP
        SUB     LASTF
        STA     ELAPSED           ; frames since the last one run: gravity keeps time when frames are lost
       +LDA     FRAMES
        STA     LASTF
       +JSUB    RNGSTEP
       +JSUB    INPUTFR
        LDA     STATE
        COMP    #0
        JEQ     STITLE
        COMP    #1
        JEQ     SPLAY
        COMP    #2
        JEQ     SPAUSE
        COMP    #3
        JEQ     SCLEAR
        COMP    #4
        JEQ     SOVER
        COMP    #5
        JEQ     SREDRAW
        J       SSPAWN
. 0 title: Start begins a game, seeded by the frame counter.
STITLE +LDA     PRESS
        AND     #8
        COMP    #0
        JEQ     LOOP
       +LDA     FRAMES
       +JSUB    RNGSEED
       +JSUB    CLEARBOARD
        LDA     #0
        STA     SCORE
        STA     LINES
        STA     LEVEL
        STA     GRAVC
        LDA     #48
        STA     GLIM
        LDA     #0
       +JSUB    RANDPIECE
       +STA     NEXTP
       +JSUB    SCRPLAY
        LDA     #6                ; after the redraw: the first piece
        STA     AFTER
        LDA     #5
        STA     STATE
        J       LOOP
. 1 playing
SPLAY  +LDA     PRESS
        AND     #8
        COMP    #0
        JEQ     NOPAUSE
        LDA     #2
        STA     STATE
       +JSUB    SCRPAUSE
        J       LOOP
NOPAUSE +LDA    PRESS
        AND     #1
        COMP    #0
        JEQ     NOA
        LDA     #1
        STA     MROT
        JSUB    ROTATE
NOA    +LDA     PRESS
        AND     #2
        COMP    #0
        JEQ     NOB
        LDA     #3
        STA     MROT
        JSUB    ROTATE
NOB    +LDA     PRESS
        AND     #64
        COMP    #0
        JEQ     NOL
        LDA     MINUS1
       +STA     MDX
        LDA     #0
       +STA     MDY
       +STA     MDR
       +JSUB    TRYMOVE
NOL    +LDA     PRESS
        AND     #128
        COMP    #0
        JEQ     NOR
        LDA     #1
       +STA     MDX
        LDA     #0
       +STA     MDY
       +STA     MDR
       +JSUB    TRYMOVE
NOR    +LDA     PRESS
        AND     #16
        COMP    #0
        JEQ     NOHARD
        JSUB    HARD
        J       SPLAYEND
NOHARD +LDA     BTNS
        AND     #32
        COMP    #0
        JEQ     GRAVITY
. soft drop: one row a frame, a point a row
        JSUB    STEPDOWN
        COMP    #0
        JGT     SPLAYEND
        LDA     SCORE
        ADD     #1
        STA     SCORE
       +JSUB    DRAWSTATS
        J       SPLAYEND
GRAVITY LDA     GRAVC
        ADD     ELAPSED
        STA     GRAVC
        COMP    GLIM
        JLT     SPLAYEND
        SUB     GLIM              ; keep the rest: a late frame still counts its time
        STA     GRAVC
        JSUB    STEPDOWN
SPLAYEND +JSUB  DRAWPIECE
        J       LOOP
. STEPDOWN: the piece falls one row, or locks when it cannot; answers A = 1 when it locked.
STEPDOWN STL    SAVE1
        LDA     #0
       +STA     MDX
       +STA     MDR
        LDA     #1
       +STA     MDY
       +JSUB    TRYMOVE
        COMP    #0
        JEQ     SDOUT
        JSUB    LOCKIT
        LDA     #1
SDOUT   LDL     SAVE1
        RSUB
. ROTATE: turns the piece by MROT quarter turns; if that does not fit, one column left, then one right.
ROTATE  STL     SAVE2
        LDA     MROT
       +STA     MDR
        LDA     #0
       +STA     MDX
       +STA     MDY
       +JSUB    TRYMOVE
        COMP    #0
        JEQ     ROTOK
        LDA     MINUS1
       +STA     MDX
       +JSUB    TRYMOVE
        COMP    #0
        JEQ     ROTOK
        LDA     #1
       +STA     MDX
       +JSUB    TRYMOVE
ROTOK   LDL     SAVE2
        RSUB
. HARD: the piece falls as far as it can (2 points a row) and locks.
HARD    STL     SAVE3
        LDA     #0
       +STA     MDX
       +STA     MDR
        STA     ROWS
        LDA     #1
       +STA     MDY
HLOOP  +JSUB    TRYMOVE
        COMP    #0
        JGT     HDONE
        LDA     ROWS
        ADD     #1
        STA     ROWS
        J       HLOOP
HDONE   LDA     ROWS
        MUL     #2
        ADD     SCORE
        STA     SCORE
       +JSUB    DRAWSTATS
        JSUB    LOCKIT
        LDL     SAVE3
        RSUB
. LOCKIT: the piece becomes part of the board; full rows start the clearing, else the next piece.
LOCKIT  STL     SAVE4
       +LDA     PX
       +STA     CX
       +LDA     PY
       +STA     CY
       +LDA     ROT
       +STA     CR
       +LDA     PID
       +STA     CP
       +JSUB    LOCKP
       +JSUB    DRAWPIECE
       +JSUB    FULLROWS
       +LDA     NFULL
        COMP    #0
        JEQ     NOCLEAR
        LDA     #0
        STA     CLEARC
        LDA     #3
        STA     STATE
        J       LKOUT
NOCLEAR LDA     #6
        STA     STATE
LKOUT   LDL     SAVE4
        RSUB
. 2 paused: Start goes on.
SPAUSE +LDA     PRESS
        AND     #8
        COMP    #0
        JEQ     LOOP
        LDA     #1
        STA     STATE
       +JSUB    SCRRESUME
        J       LOOP
. 3 clearing: the full rows blink for 12 frames, then go.
SCLEAR  LDA     CLEARC
        ADD     #1
        STA     CLEARC
        COMP    #1
        JEQ     FON
        COMP    #4
        JEQ     FOFF
        COMP    #7
        JEQ     FON
        COMP    #10
        JEQ     FOFF
        COMP    #12
        JEQ     FREMOVE
        J       LOOP
FON     LDA     #1
       +STA     FMODE
       +JSUB    FLASHROWS
        J       LOOP
FOFF    LDA     #0
       +STA     FMODE
       +JSUB    FLASHROWS
        J       LOOP
FREMOVE JSUB    SCOREUP
       +JSUB    REMOVEFULL
        LDA     #6
        STA     AFTER
        LDA     #5
        STA     STATE
        J       LOOP
. SCOREUP: lines squared * 50 * (level + 1) points, then the lines and the level.
SCOREUP +LDA    NFULL
       +MUL     NFULL
        MUL     #50
        STA     TMP
        LDA     LEVEL
        ADD     #1
        MUL     TMP
        ADD     SCORE
        STA     SCORE
       +LDA     NFULL
        ADD     LINES
        STA     LINES
        DIV     #10
        COMP    #15
        JLT     LEVELOK
        LDA     #15
LEVELOK STA     LEVEL
        MUL     #4
        STA     TMP
        LDA     #48
        SUB     TMP
        COMP    #4
        JGT     GLIMOK
        LDA     #4
GLIMOK  STA     GLIM
        RSUB
. 4 game over: Start goes back to the title.
SOVER  +LDA     PRESS
        AND     #8
        COMP    #0
        JEQ     LOOP
       +JSUB    CLEARBOARD
       +JSUB    SCRTITLE
        LDA     #0
        STA     AFTER
        LDA     #5
        STA     STATE
        J       LOOP
. 5 redraw: the whole board and the numbers, then the state in AFTER.
SREDRAW +JSUB   DRAWBOARD
       +JSUB    DRAWSTATS
        LDA     AFTER
        STA     STATE
        J       LOOP
. 6 next piece: it appears at the top; if it lands on blocks the game is over.
SSPAWN +JSUB    SPAWN
        COMP    #0
        JGT     GAMEOVER
        LDA     #1
        STA     STATE
        LDA     #0
        STA     GRAVC
       +JSUB    DRAWNEXT
       +JSUB    DRAWPIECE
        J       LOOP
GAMEOVER LDA    #4
        STA     STATE
       +JSUB    SCROVER
        J       LOOP
. LPS blocks: SW, PC, then A X L B S T (3 bytes each) and F (6 bytes).
ENABLE  WORD    0x80F000          ; supervisor, every class allowed
        WORD    GO
        RESB    24
WAIT    WORD    0xC0F000          ; the same, and IDLE
        WORD    FRAME
        RESB    24
LASTF   WORD    0                 ; the frame counter at the last frame run
ELAPSED WORD    1                 ; frames counted since the frame before
STATE   WORD    0
SCORE   WORD    0
LINES   WORD    0
LEVEL   WORD    0
GRAVC   WORD    0                 ; frames since the piece last fell
GLIM    WORD    48                ; frames a row takes: max(48 - 4 * level, 4)
CLEARC  WORD    0
AFTER   WORD    0
MROT    WORD    0
ROWS    WORD    0
TMP     WORD    0
SAVE1   WORD    0
SAVE2   WORD    0
SAVE3   WORD    0
SAVE4   WORD    0
MINUS1  WORD    -1
        END     FAULTY
`;
