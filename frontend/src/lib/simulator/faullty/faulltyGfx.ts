export const FAULLTY_GFX = `. The picture data and the routine that puts it into the PPU.
.   tile list   one record per tile: its index, then its 16 pattern bytes (2 bits a pixel, two planes)
.   palettes    four background palettes of four colours; each byte is a colour of the PPU's 64
. A tile's index is the ASCII code of its character, so text is drawn by copying its bytes.
. Tile 0 is empty, 1 a block (its palette decides the colour), 2 the frame, 3 the line-clear flash.
GFX     START   0
        EXTDEF  INITGFX
PATTERN EQU     0x82000
PALETTE EQU     0x81000
CONTROL EQU     0x83000
. COPYB S,D,N copies N bytes from S to the PPU address D.
        MCDEFN
        COPYB   S,D,N
       +LDA     #S
        STA     SRCP
        LDX     #0
L.SER   LDCH    @SRCP
       +STCH    D,$X
        LDA     SRCP
        ADD     #1
        STA     SRCP
        TIX     #N
        JLT     L.SER
        MCEND
. Copies the tile list, then the palettes, and turns the background on.
INITGFX +LDA    #TILES
        STA     SRCP
NEXTT   CLEAR   $A
        LDCH    @SRCP
        COMP    =X'0000FF'        ; the end of the list
        JEQ     TILEEND
        SHIFTL  $A,4
        RMO     $A,$X             ; X = where this tile starts in the pattern table
        LDA     SRCP
        ADD     #1
        STA     SRCP
        RMO     $X,$A
        ADD     #16
        STA     DEND
CP      LDCH    @SRCP
       +STCH    PATTERN,$X
        LDA     SRCP
        ADD     #1
        STA     SRCP
        TIX     DEND
        JLT     CP
        J       NEXTT
TILEEND COPYB   PALS,PALETTE,16
        LDA     #1
       +STCH    CONTROL
        RSUB
SRCP    WORD    0
DEND    WORD    0
. Palette 0: text, frame and the pale piece. 1: amber. 2: teal. 3: coral.
PALS    BYTE    X'0F301000'
        BYTE    X'0F382717'
        BYTE    X'0F2C1C0C'
        BYTE    X'0F352515'
TILES   EQU     *
        BYTE    X'01FF818181818181FF017F7F7F7F7F7FFF'
        BYTE    X'02FFFFFFFFFFFFFFFF007E7E7E7E7E7E00'
        BYTE    X'03FFFFFFFFFFFFFFFF0000000000000000'
        BYTE    X'3038444C54644438000000000000000000'
        BYTE    X'3110301010101038000000000000000000'
        BYTE    X'323844040810207C000000000000000000'
        BYTE    X'3378040438040478000000000000000000'
        BYTE    X'34081828487C0808000000000000000000'
        BYTE    X'357C407804044438000000000000000000'
        BYTE    X'3618204078444438000000000000000000'
        BYTE    X'377C040810202020000000000000000000'
        BYTE    X'3838444438444438000000000000000000'
        BYTE    X'393844443C040830000000000000000000'
        BYTE    X'413844447C444444000000000000000000'
        BYTE    X'4338444040404438000000000000000000'
        BYTE    X'4478444444444478000000000000000000'
        BYTE    X'457C40407840407C000000000000000000'
        BYTE    X'467C404078404040000000000000000000'
        BYTE    X'473844405C44443C000000000000000000'
        BYTE    X'4938101010101038000000000000000000'
        BYTE    X'4C4040404040407C000000000000000000'
        BYTE    X'4D446C5454444444000000000000000000'
        BYTE    X'4E446464544C4C44000000000000000000'
        BYTE    X'4F38444444444438000000000000000000'
        BYTE    X'5078444478404040000000000000000000'
        BYTE    X'5278444478504844000000000000000000'
        BYTE    X'533C404038040478000000000000000000'
        BYTE    X'547C101010101010000000000000000000'
        BYTE    X'5544444444444438000000000000000000'
        BYTE    X'5644444444442810000000000000000000'
        BYTE    X'5844442810284444000000000000000000'
        BYTE    X'7420207020202418000000000000000000'
        BYTE    X'7500004444444C34000000000000000000'
        BYTE    X'7900004444443C04380000000000000000'
        BYTE    X'FF'                ; end of the tile list
        END
`;
