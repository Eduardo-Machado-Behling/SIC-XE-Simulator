export const FAULLTY_BOARD = `. The board: 10 columns and 20 rows of cells, each 0 (empty) or 1-4 (a block of that palette + 1).
. Rows are 32 bytes apart, like the PPU's tile map, so one index serves both. Around the cells there
. are walls (255): columns 10-31 of every row, four rows under the board, and four bytes in front.
. A piece that leaves the board therefore always reads a wall: collision needs no bounds test.
. A cell (row, column) is at BOARD + row * 32 + column + 4.
BOARDM  START   0
        EXTDEF  BOARD,COLLIDE,LOCKP,FULLROWS,REMOVEFULL,CLEARBOARD,NFULL,ROWFULL
        EXTREF  CELLS,CIDX,CP,FAMILY
NFULL   WORD    0                 ; how many rows FULLROWS found full
SAVEL   WORD    0
SAVEK   WORD    0
CODE    WORD    0
ROWEND  WORD    0
DROPS   WORD    0
ROWFULL RESB    24                ; one flag per row, 1 = full
. CHECK K: a hit when cell K of the piece lies on a block or a wall.
        MCDEFN
        CHECK   K
       +LDX     CIDX+3*K
        CLEAR   $A
        LDCH    BOARD,$X
        COMP    #0
        JGT     HIT
        MCEND
. COLLIDE: the piece CP at (CX, CY) rotated CR; answers A = 1 if it overlaps something, else 0.
COLLIDE STL     SAVEL
       +JSUB    CELLS
        CHECK   0
        CHECK   1
        CHECK   2
        CHECK   3
        LDA     #0
        J       CDONE
HIT     LDA     #1
CDONE   LDL     SAVEL
        RSUB
. PUT K: writes the block code into cell K of the piece.
        MCDEFN
        PUT     K
       +LDX     CIDX+3*K
        LDA     CODE
        STCH    BOARD,$X
        MCEND
. LOCKP: the piece CP at (CX, CY) rotated CR becomes part of the board.
LOCKP   STL     SAVEK
       +JSUB    CELLS
       +LDX     CP
        CLEAR   $A
       +LDCH    FAMILY,$X
        ADD     #1
        STA     CODE
        PUT     0
        PUT     1
        PUT     2
        PUT     3
        LDL     SAVEK
        RSUB
. FULLROWS: sets ROWFULL[row] for the 20 rows, and NFULL to how many are full.
FULLROWS LDA    #0
        STA     NFULL
        LDS     #0                ; S = the row
FR      RMO     $S,$A
        SHIFTL  $A,5
        ADD     #4
        RMO     $A,$X             ; X = the row's first cell
        ADD     #10
        STA     ROWEND
        LDA     #1
        STA     FLAG
FC      CLEAR   $A
        LDCH    BOARD,$X
        COMP    #0
        JGT     FCNEXT
        LDA     #0
        STA     FLAG
        J       FRDONE
FCNEXT  TIX     ROWEND
        JLT     FC
FRDONE  RMO     $S,$X
        LDA     FLAG
        STCH    ROWFULL,$X
        COMP    #0
        JEQ     FRNEXT
        LDA     NFULL
        ADD     #1
        STA     NFULL
FRNEXT  LDT     #1
        ADDR    $T,$S
        LDT     #20
        COMPR   $S,$T
        JLT     FR
        RSUB
FLAG    WORD    0
. MOVEROW D copies the ten cells at X down D rows.
        MCDEFN
        MOVEROW D
        RMO     $X,$A
        ADD     #10
        STA     ROWEND
L.SER   LDCH    BOARD,$X
        STCH    BOARD+32*D,$X
        TIX     ROWEND
        JLT     L.SER
        MCEND
. REMOVEFULL: takes the full rows out; every row above falls by the number of full rows under it.
REMOVEFULL LDA  #0
        STA     DROPS             ; DROPS = the full rows seen so far, from the bottom
        LDS     #19               ; S = the row we look at
RF      RMO     $S,$X
        CLEAR   $A
        LDCH    ROWFULL,$X
        COMP    #0
        JEQ     RFKEEP
        LDA     DROPS
        ADD     #1
        STA     DROPS
        J       RFNEXT
RFKEEP  LDA     DROPS
        COMP    #0
        JEQ     RFNEXT
        RMO     $S,$A
        SHIFTL  $A,5
        ADD     #4
        RMO     $A,$X
        LDA     DROPS
        COMP    #1
        JEQ     MV1
        COMP    #2
        JEQ     MV2
        COMP    #3
        JEQ     MV3
        J       MV4
MV1     MOVEROW 1
        J       RFNEXT
MV2     MOVEROW 2
        J       RFNEXT
MV3     MOVEROW 3
        J       RFNEXT
MV4     MOVEROW 4
RFNEXT  LDT     #1
        SUBR    $T,$S
        CLEAR   $T
        COMPR   $S,$T
        JLT     RFEND             ; S went below 0: every row was looked at
        J       RF
RFEND   LDA     DROPS
        STA     ROWSN
        J       ZEROROWS          ; the rows at the top are empty now; it returns to our caller
. ZEROROWS: empties the cells of rows 0 to ROWSN - 1.
ZEROROWS LDS    #0
        LDA     ROWSN
        COMP    #0
        JEQ     ZRDONE
ZR      RMO     $S,$A
        SHIFTL  $A,5
        ADD     #4
        RMO     $A,$X
        ADD     #10
        STA     ROWEND
        CLEAR   $A
ZC      STCH    BOARD,$X
        TIX     ROWEND
        JLT     ZC
        LDT     #1
        ADDR    $T,$S
        RMO     $S,$A
        COMP    ROWSN
        JLT     ZR
ZRDONE  RSUB
. CLEARBOARD: the board is empty again.
CLEARBOARD STL  SAVEK
        LDA     #20
        STA     ROWSN
        JSUB    ZEROROWS
        LDL     SAVEK
        RSUB
ROWSN   WORD    0
. A row of the board: ten empty cells, then walls. A row of floor: all walls.
        MCDEFN
        PLAYROW
        BYTE    X'00000000000000000000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'
        MCEND
        MCDEFN
        FIVEROWS
        PLAYROW
        PLAYROW
        PLAYROW
        PLAYROW
        PLAYROW
        MCEND
BOARD   BYTE    X'FFFFFFFF'
        FIVEROWS
        FIVEROWS
        FIVEROWS
        FIVEROWS
        BYTE    X'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'
        BYTE    X'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'
        BYTE    X'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'
        BYTE    X'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'
        END
`;
