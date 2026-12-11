export const FAULLTY_INPUT = `. The I/O interrupt handler: dispatch by ICODE (the channel of the device that signalled).
.   channel 1  the Controller (device 10): RD the button byte
.   channel 2  the Clock (device 20): one more frame
INPUT   START   0
        EXTDEF  IOH,FRAMES,BTNS
OLDSW   EQU     0x196             ; the old SW of work area IV; its last byte is ICODE
ICODE   EQU     0x198
IOH     CLEAR   $A
       +LDCH    OLDSW
        AND     #191              ; 0xBF: wake up for good, whatever the CPU was doing
       +STCH    OLDSW
        CLEAR   $A
       +LDCH    ICODE
        COMP     #2
        JEQ     TICK
        COMP     #1
        JEQ     PAD
        J       BACK
TICK    LDA     FRAMES
        ADD     #1
        STA     FRAMES
        J       BACK
PAD     CLEAR   $A
        RD      PADDEV
        STCH    BTNS
BACK   +LPS     OLDSW             ; return with every register as it was
FRAMES  WORD    0
BTNS    BYTE    0
PADDEV  BYTE    X'10'
        END
`;
