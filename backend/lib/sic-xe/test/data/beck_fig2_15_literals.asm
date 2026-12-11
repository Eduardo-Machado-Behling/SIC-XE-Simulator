. Beck, System Software, Fig. 2.15: control sections and program linking, in this
. assembler's syntax, with Beck's real literals (=C'EOF', =X'05', LTORG). The only
. difference from the book is that register operands carry the $ prefix
. (CLEAR $X, COMPR $A,$S, BUFFER,$X); the bytes are the ones of Fig. 2.17.
COPY    START   0
        EXTDEF  BUFFER,BUFEND,LENGTH
        EXTREF  RDREC,WRREC
FIRST   STL     RETADR
CLOOP  +JSUB    RDREC
        LDA     LENGTH
        COMP    #0
        JEQ     ENDFIL
       +JSUB    WRREC
        J       CLOOP
ENDFIL  LDA     =C'EOF'
        STA     BUFFER
        LDA     #3
        STA     LENGTH
       +JSUB    WRREC
        J       @RETADR
RETADR  RESW    1
LENGTH  RESW    1
        LTORG
BUFFER  RESB    4096
BUFEND  EQU     *
MAXLEN  EQU     BUFEND-BUFFER

RDREC   CSECT
        EXTREF  BUFFER,LENGTH,BUFEND
        CLEAR   $X
        CLEAR   $A
        CLEAR   $S
        LDT     MAXLEN
RLOOP   TD      INPUT
        JEQ     RLOOP
        RD      INPUT
        COMPR   $A,$S
        JEQ     EXIT
       +STCH    BUFFER,$X
        TIXR    $T
        JLT     RLOOP
EXIT   +STX     LENGTH
        RSUB
INPUT   BYTE    X'F1'
MAXLEN  WORD    BUFEND-BUFFER

WRREC   CSECT
        EXTREF  LENGTH,BUFFER
        CLEAR   $X
       +LDT     LENGTH
WLOOP   TD      =X'05'
        JEQ     WLOOP
       +LDCH    BUFFER,$X
        WD      =X'05'
        TIXR    $T
        JLT     WLOOP
        RSUB
        END     FIRST
