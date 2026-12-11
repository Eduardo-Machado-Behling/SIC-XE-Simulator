export const FAULLTY_PIECES = `. The pieces: seven pieces, four rotations each, as cell offsets in a 4 x 4 box (x, y per cell).
. Rotation is a turn of the box, so I and O keep their own boxes. A piece is its number 1-7:
. I, O, T, S, Z, J, L. FAMILY gives the palette of each piece (two pieces share a palette).
PIECES  START   0
        EXTDEF  PX,PY,ROT,PID,NEXTP,CX,CY,CR,CP,CIDX,CELLS,SPAWN,FAMILY,TRYMOVE,MDX,MDY,MDR
        EXTREF  COLLIDE,RANDPIECE
PX      WORD    0                 ; the box's column and row on the board, and the rotation
PY      WORD    0
ROT     WORD    0
PID     WORD    0                 ; the falling piece
NEXTP   WORD    0                 ; the one after it
CX      WORD    0                 ; the position to look at (CELLS, COLLIDE, LOCKP)
CY      WORD    0
CR      WORD    0
CP      WORD    0
CIDX    RESW    4                 ; CELLS: the board index of each cell of that piece
MDX     WORD    0                 ; TRYMOVE: how far to move, and how much to turn
MDY     WORD    0
MDR     WORD    0
CBASE   WORD    0
SAVEL   WORD    0
SAVEM   WORD    0
. A board index is row * 32 + column + 4: the board has a margin of walls (see board.asm), so a cell
. beyond an edge reads a wall and no bounds test is needed.
. CELL K: the index of the cell K of the piece, into CIDX.
        MCDEFN
        CELL    K
        CLEAR   $A
        LDCH    PTAB+2*K,$X
        ADD     CBASE
        STA     CIDX+3*K
        CLEAR   $A
        LDCH    PTAB+2*K+1,$X
        SHIFTL  $A,5
        ADD     CIDX+3*K
        STA     CIDX+3*K
        MCEND
CELLS   LDA     CP
        SUB     #1
        SHIFTL  $A,2
        ADD     CR
        SHIFTL  $A,3
        RMO     $A,$X             ; X = where this piece and rotation start in PTAB
        LDA     CY
        SHIFTL  $A,5
        ADD     CX
        ADD     #4
        STA     CBASE
        CELL    0
        CELL    1
        CELL    2
        CELL    3
        RSUB
. TRYMOVE: moves the falling piece by (MDX, MDY) and turns it by MDR if nothing is in the way.
. Answers A = 0 when it moved, 1 when it did not.
TRYMOVE STL     SAVEM
        LDA     PX
        ADD     MDX
        STA     CX
        LDA     PY
        ADD     MDY
        STA     CY
        LDA     ROT
        ADD     MDR
        AND     #3
        STA     CR
        LDA     PID
        STA     CP
       +JSUB    COLLIDE
        COMP    #0
        JGT     BLOCKED
        LDA     CX
        STA     PX
        LDA     CY
        STA     PY
        LDA     CR
        STA     ROT
        LDA     #0
BLOCKED LDL     SAVEM
        RSUB
. SPAWN: the next piece becomes the falling one, at the top; a new next piece is chosen.
. Answers A = 1 when the new piece lands on blocks (the game is over).
SPAWN   STL     SAVEL
        LDA     NEXTP
        STA     PID
        LDA     #0
        STA     ROT
        STA     PY
        LDA     #3
        STA     PX
        LDA     PID
       +JSUB    RANDPIECE
        STA     NEXTP
        LDA     PX
        STA     CX
        LDA     PY
        STA     CY
        LDA     ROT
        STA     CR
        LDA     PID
        STA     CP
       +JSUB    COLLIDE
        LDL     SAVEL
        RSUB
FAMILY  BYTE    X'0003030101020200'
PTAB    EQU     *
        BYTE    X'0000010002000300'            ; I, rotation 0
        BYTE    X'0300030103020303'            ; I, rotation 1
        BYTE    X'0303020301030003'            ; I, rotation 2
        BYTE    X'0003000200010000'            ; I, rotation 3
        BYTE    X'0100020001010201'            ; O, rotation 0
        BYTE    X'0100020001010201'            ; O, rotation 1
        BYTE    X'0100020001010201'            ; O, rotation 2
        BYTE    X'0100020001010201'            ; O, rotation 3
        BYTE    X'0000010002000101'            ; T, rotation 0
        BYTE    X'0200020102020101'            ; T, rotation 1
        BYTE    X'0202010200020101'            ; T, rotation 2
        BYTE    X'0002000100000101'            ; T, rotation 3
        BYTE    X'0100020000010101'            ; S, rotation 0
        BYTE    X'0201020201000101'            ; S, rotation 1
        BYTE    X'0102000202010101'            ; S, rotation 2
        BYTE    X'0001000001020101'            ; S, rotation 3
        BYTE    X'0000010001010201'            ; Z, rotation 0
        BYTE    X'0200020101010102'            ; Z, rotation 1
        BYTE    X'0202010201010001'            ; Z, rotation 2
        BYTE    X'0002000101010100'            ; Z, rotation 3
        BYTE    X'0000000101010201'            ; J, rotation 0
        BYTE    X'0200010001010102'            ; J, rotation 1
        BYTE    X'0202020101010001'            ; J, rotation 2
        BYTE    X'0002010201010100'            ; J, rotation 3
        BYTE    X'0200000101010201'            ; L, rotation 0
        BYTE    X'0202010001010102'            ; L, rotation 1
        BYTE    X'0002020101010001'            ; L, rotation 2
        BYTE    X'0000010201010100'            ; L, rotation 3
        END
`;
