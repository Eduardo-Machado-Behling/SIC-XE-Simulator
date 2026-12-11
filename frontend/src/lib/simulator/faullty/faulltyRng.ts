export const FAULLTY_RNG = `. The random numbers: a 16-bit Galois LFSR (taps 0xB400), advanced once a frame, and the piece
. chooser: LFSR mod 7, rerolled once when it repeats the previous piece.
RNG     START   0
        EXTDEF  RNGSEED,RNGSTEP,RANDPIECE
LFSR    WORD    0xACE1
. RNGSEED: A = the seed (the frame counter when Start is pressed). The LFSR must never be 0.
RNGSEED AND     =X'00FFFF'
        COMP    #0
        JGT     SEEDED
        LDA     =X'00ACE1'
SEEDED  STA     LFSR
        RSUB
. RNGSTEP: LFSR = LFSR >> 1, then XOR 0xB400 when the bit shifted out was 1. SIC/XE has no XOR:
. a XOR m = (a OR m) - (a AND m).
RNGSTEP LDA     LFSR
        RMO     $A,$S
        AND     #1
        RMO     $A,$T             ; T = the bit shifted out
        RMO     $S,$A
        SHIFTR  $A,1
        STA     LFSR
        RMO     $T,$A
        COMP    #0
        JEQ     STEPEND
        LDA     LFSR
        OR      =X'00B400'
        STA     TMP
        LDA     LFSR
        AND     =X'00B400'
        STA     TMP2
        LDA     TMP
        SUB     TMP2
        STA     LFSR
STEPEND RSUB
. RANDPIECE: A = the previous piece (0 for none); answers a piece 1-7 in A.
RANDPIECE STL   SAVEL
        STA     PREV
        JSUB    PICK
        COMP    PREV
        JGT     RPOUT
        JLT     RPOUT
        JSUB    RNGSTEP           ; the same piece again: one reroll
        JSUB    PICK
RPOUT   LDL     SAVEL
        RSUB
PICK    LDA     LFSR
        RMO     $A,$S
        DIV     #7
        MUL     #7
        SUBR    $A,$S             ; S = LFSR mod 7
        RMO     $S,$A
        ADD     #1
        RSUB
SAVEL   WORD    0
PREV    WORD    0
TMP     WORD    0
TMP2    WORD    0
        END
`;
