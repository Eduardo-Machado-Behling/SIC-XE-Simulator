export const FAULLTY_RENDER = `. Everything that touches the picture. The PPU's tile map is 32 x 30 tiles at 80000, one byte a
. tile, and the attribute map (the palette of each tile) is at 80400. The board sits in tile columns
. 11-20 and rows 5-24, inside a frame; the panel on the right shows the next piece and the numbers.
. A board index is row * 32 + column + 4 (see board.asm), so one index serves the board and the
. map: the constants below are the map addresses minus 4.
RENDER  START   0
        EXTDEF  INITSCR,PUTTEXT,SCRTITLE,SCRPLAY,SCRPAUSE,SCRRESUME,SCROVER
        EXTDEF  DRAWPIECE,DRAWBOARD,DRAWSTATS,DRAWNEXT,FLASHROWS,FMODE
        EXTREF  BOARD,CELLS,CIDX,CX,CY,CR,CP,PX,PY,ROT,PID,NEXTP,FAMILY,ROWFULL,SCORE,LINES,LEVEL
TILEMAP EQU     0x80000
BTILE   EQU     0x80000+5*32+11-4
BATTR   EQU     0x80400+5*32+11-4
NTILE   EQU     0x80000+7*32+23-4
NATTR   EQU     0x80400+7*32+23-4
. LINE OFF,N,STEP,TILE draws N copies of TILE from tile cell OFF, STEP cells apart.
        MCDEFN
        LINE    OFF,N,STEP,TILE
        LDA     #TILE
        LDX     #OFF
        LDS     #N
L.SER  +STCH    TILEMAP,$X
        LDT     #STEP
        ADDR    $T,$X
        LDT     #1
        SUBR    $T,$S
        CLEAR   $T
        COMPR   $S,$T
        JGT     L.SER
        MCEND
. PRINT ROW,COL,TEXT draws the zero-terminated text TEXT at a tile cell.
        MCDEFN
        PRINT   ROW,COL,TEXT
       +LDA     #TEXT
        STA     TXTP
        LDA     #ROW*32+COL
        STA     DSTX
        JSUB    PUTTEXT
        MCEND
. NUM VAL,ROW,COL,N draws the word VAL (a variable of another file) as N digits.
        MCDEFN
        NUM     VAL,ROW,COL,N
       +LDA     VAL
        STA     NUMV
        LDA     #ROW*32+COL
        STA     NUMD
        LDA     #N
        STA     NUMN
        JSUB    DRAWNUM
        MCEND
. The frame, the labels of the panel and the title screen, drawn once at the start.
INITSCR STL     SAVE1
        LINE    4*32+10,12,1,2    ; top
        LINE    25*32+10,12,1,2   ; bottom
        LINE    5*32+10,20,32,2   ; left
        LINE    5*32+21,20,32,2   ; right
        PRINT   1,12,TITLE
        PRINT   5,23,LNEXT
        PRINT   12,23,LSCORE
        PRINT   15,23,LLINES
        PRINT   18,23,LLEVEL
        JSUB    SCRTITLE
        LDL     SAVE1
        RSUB
. The title screen: PRESS START under the frame, nothing in the panel's message lines.
SCRTITLE STL    SAVE2
        PRINT   27,10,STARTTX
        PRINT   21,23,BLANK9
        LDL     SAVE2
        RSUB
. A game starts: the prompt goes away.
SCRPLAY STL     SAVE2
        PRINT   27,10,BLANK11
        PRINT   21,23,BLANK9
        LDL     SAVE2
        RSUB
SCRPAUSE STL    SAVE2
        PRINT   21,23,PAUSED
        LDL     SAVE2
        RSUB
SCRRESUME STL   SAVE2
        PRINT   21,23,BLANK9
        LDL     SAVE2
        RSUB
SCROVER STL     SAVE2
        PRINT   21,23,OVER
        PRINT   27,10,STARTTX
        LDL     SAVE2
        RSUB
. PUTTEXT draws the text at TXTP from the tile cell DSTX; a character is its own tile index.
PUTTEXT LDX     DSTX
PT      CLEAR   $A
        LDCH    @TXTP
        COMP    #0
        JEQ     PTEND
       +STCH    TILEMAP,$X
        TIX     #0
        LDA     TXTP
        ADD     #1
        STA     TXTP
        J       PT
PTEND   RSUB
. DRAWNUM draws NUMV as NUMN digits ending at the tile cell NUMD + NUMN - 1.
DRAWNUM LDA     NUMD
        ADD     NUMN
        SUB     #1
        RMO     $A,$X
DN      LDA     NUMV
        RMO     $A,$S
        DIV     #10
        STA     NUMV
        MUL     #10
        SUBR    $A,$S             ; S = the last digit
        RMO     $S,$A
        ADD     #48
       +STCH    TILEMAP,$X
        LDA     NUMN
        SUB     #1
        STA     NUMN
        COMP    #0
        JEQ     DNEND
        LDT     #1
        SUBR    $T,$X
        J       DN
DNEND   RSUB
DRAWSTATS STL   SAVE3
        NUM     SCORE,13,23,6
        NUM     LINES,16,23,3
        NUM     LEVEL,19,23,2
        LDL     SAVE3
        RSUB
. PUTCELL: A = the code of a board cell (0 empty, 1-4 a block), X = its board index; draws it.
PUTCELL COMP    #0
        JEQ     PCEMPTY
        SUB     #1
       +STCH    BATTR,$X
        LDA     #1
       +STCH    BTILE,$X
        RSUB
PCEMPTY CLEAR   $A
       +STCH    BATTR,$X
       +STCH    BTILE,$X
        RSUB
. DRAWBOARD: every cell of the board.
DRAWBOARD STL   SAVE4
        LDS     #0                ; S = the row
DBROW   RMO     $S,$A
        SHIFTL  $A,5
        ADD     #4
        RMO     $A,$X
        ADD     #10
        STA     ROWEND
DBCELL  CLEAR   $A
       +LDCH    BOARD,$X
        JSUB    PUTCELL
        TIX     ROWEND
        JLT     DBCELL
        LDT     #1
        ADDR    $T,$S
        LDT     #20
        COMPR   $S,$T
        JLT     DBROW
        LDL     SAVE4
        RSUB
. FLASHROWS: draws the full rows (ROWFULL) as flash tiles when FMODE is 1, as they are otherwise.
FLASHROWS STL   SAVE4
        LDS     #0
FRROW   RMO     $S,$X
        CLEAR   $A
       +LDCH    ROWFULL,$X
        COMP    #0
        JEQ     FRNEXT
        RMO     $S,$A
        SHIFTL  $A,5
        ADD     #4
        RMO     $A,$X
        ADD     #10
        STA     ROWEND
FRCELL  LDA     FMODE
        COMP    #1
        JEQ     FRFLASH
        CLEAR   $A
       +LDCH    BOARD,$X
        JSUB    PUTCELL
        J       FRMORE
FRFLASH CLEAR   $A
       +STCH    BATTR,$X
        LDA     #3
       +STCH    BTILE,$X
FRMORE  TIX     ROWEND
        JLT     FRCELL
FRNEXT  LDT     #1
        ADDR    $T,$S
        LDT     #20
        COMPR   $S,$T
        JLT     FRROW
        LDL     SAVE4
        RSUB
. PAINT K: draws cell K of the piece (CIDX) as a block with the palette in CODE.
        MCDEFN
        PAINT   K,AM,TM
       +LDX     CIDX+3*K
        LDA     CODE
        SUB     #1
       +STCH    AM,$X
        LDA     #1
       +STCH    TM,$X
        MCEND
. UNPAINT K: draws cell K of the piece as the board has it.
        MCDEFN
        UNPAINT K
       +LDX     CIDX+3*K
        CLEAR   $A
       +LDCH    BOARD,$X
        JSUB    PUTCELL
        MCEND
. DRAWPIECE: the falling piece is erased where it was drawn last and drawn where it is now.
DRAWPIECE STL   SAVE5
        LDA     SEEN
        COMP    #0
        JEQ     DPNEW
        LDA     OLDX
       +STA     CX
        LDA     OLDY
       +STA     CY
        LDA     OLDR
       +STA     CR
        LDA     OLDP
       +STA     CP
       +JSUB    CELLS
        UNPAINT 0
        UNPAINT 1
        UNPAINT 2
        UNPAINT 3
DPNEW  +LDA     PX
        STA     OLDX
       +STA     CX
       +LDA     PY
        STA     OLDY
       +STA     CY
       +LDA     ROT
        STA     OLDR
       +STA     CR
       +LDA     PID
        STA     OLDP
       +STA     CP
        LDA     #1
        STA     SEEN
       +JSUB    CELLS
       +LDX     CP
        CLEAR   $A
       +LDCH    FAMILY,$X
        ADD     #1
        STA     CODE
        PAINT   0,BATTR,BTILE
        PAINT   1,BATTR,BTILE
        PAINT   2,BATTR,BTILE
        PAINT   3,BATTR,BTILE
        LDL     SAVE5
        RSUB
. DRAWNEXT: the preview of the next piece, in its first rotation, in the box at rows 7-10.
DRAWNEXT STL    SAVE5
        LINE    7*32+23,4,1,0
        LINE    8*32+23,4,1,0
        LINE    9*32+23,4,1,0
        LINE    10*32+23,4,1,0
        LDA     #0
       +STA     CX
       +STA     CY
       +STA     CR
       +LDA     NEXTP
       +STA     CP
       +JSUB    CELLS
       +LDX     CP
        CLEAR   $A
       +LDCH    FAMILY,$X
        ADD     #1
        STA     CODE
        PAINT   0,NATTR,NTILE
        PAINT   1,NATTR,NTILE
        PAINT   2,NATTR,NTILE
        PAINT   3,NATTR,NTILE
        LDL     SAVE5
        RSUB
SAVE1   WORD    0
SAVE2   WORD    0
SAVE3   WORD    0
SAVE4   WORD    0
SAVE5   WORD    0
TXTP    WORD    0
DSTX    WORD    0
NUMV    WORD    0
NUMD    WORD    0
NUMN    WORD    0
ROWEND  WORD    0
FMODE   WORD    0
CODE    WORD    0
SEEN    WORD    0                 ; 1 once a piece has been drawn (OLDX.. say where)
OLDX    WORD    0
OLDY    WORD    0
OLDR    WORD    0
OLDP    WORD    0
TITLE   BYTE    C'FAuLLty'
        BYTE    0
STARTTX BYTE    C'PRESS START'
        BYTE    0
BLANK11 BYTE    C'           '
        BYTE    0
BLANK9  BYTE    C'         '
        BYTE    0
LNEXT   BYTE    C'NEXT'
        BYTE    0
LSCORE  BYTE    C'SCORE'
        BYTE    0
LLINES  BYTE    C'LINES'
        BYTE    0
LLEVEL  BYTE    C'LEVEL'
        BYTE    0
PAUSED  BYTE    C'PAUSED'
        BYTE    0
OVER    BYTE    C'GAME OVER'
        BYTE    0
        END
`;
