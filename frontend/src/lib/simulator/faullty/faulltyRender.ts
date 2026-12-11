export const FAULLTY_RENDER = `. Everything that touches the picture: the tile map is 32 x 30 tiles at 80000, one byte a tile.
. The board sits in tile columns 11-20 and rows 5-24, inside a frame.
RENDER  START   0
        EXTDEF  INITSCR,PUTTEXT
TILEMAP EQU     0x80000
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
. Draws the frame and the title screen.
INITSCR STL     SAVEL
        LINE    4*32+10,12,1,2    ; top
        LINE    25*32+10,12,1,2   ; bottom
        LINE    5*32+10,20,32,2   ; left
        LINE    5*32+21,20,32,2   ; right
        PRINT   1,12,TITLE
        PRINT   27,10,PRESS
        LDL     SAVEL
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
SAVEL   WORD    0
TXTP    WORD    0
DSTX    WORD    0
TITLE   BYTE    C'FAuLLty'
        BYTE    0
PRESS   BYTE    C'PRESS START'
        BYTE    0
        END
`;
