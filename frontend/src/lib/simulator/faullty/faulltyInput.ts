export const FAULLTY_INPUT = `. Input: the I/O interrupt handler, and the work that turns the button byte into this frame's presses.
.   channel 1  the Controller (device 10): RD takes the byte of buttons held now
.   channel 2  the Clock (device 20): one more frame
. Buttons: A 01, B 02, Select 04, Start 08, Up 10, Down 20, Left 40, Right 80.
INPUT   START   0
        EXTDEF  IOH,INPUTFR,FRAMES,BTNS,PRESS
OLDSW   EQU     0x196             ; the old SW of work area IV; its last byte is ICODE
ICODE   EQU     0x198
FRAMES  WORD    0                 ; frames since the load
BTNS    WORD    0                 ; the buttons held now (the last byte)
PRESS   WORD    0                 ; the buttons pressed this frame, Left and Right with auto-repeat
PREV    WORD    0
CUR     WORD    0
HOLDL   WORD    0
HOLDR   WORD    0
PADDEV  BYTE    X'10'
CLKDEV  BYTE    X'20'
IOH     CLEAR   $A
       +LDCH    OLDSW
        AND     #191              ; 0xBF: wake up for good, whatever the CPU was doing
       +STCH    OLDSW
        CLEAR   $A
       +LDCH    ICODE
        COMP    #2
        JEQ     TICK
        COMP    #1
        JEQ     PAD
        J       BACK
. RD of the Clock gives its ticks since the last RD: more than 1 when the page fell behind, so
. FRAMES follows the time that passed, not the signals that got through.
TICK    CLEAR   $A
        RD      CLKDEV
        ADD     FRAMES
        STA     FRAMES
        J       BACK
PAD     CLEAR   $A
        RD      PADDEV
        STCH    BTNS+2
BACK   +LPS     OLDSW             ; return with every register as it was
. REPEAT B,H: while the button B is held (H counts the frames), it fires on the first frame, again
. 16 frames later, and then every 6 frames.
        MCDEFN
        REPEAT  B,H
        LDA     CUR
        AND     #B
        COMP    #0
        JEQ     OFF.SER
        LDA     H
        ADD     #1
        STA     H
        COMP    #1
        JEQ     FIRE.SER
        COMP    #17
        JEQ     AGAIN.SER
        J       END.SER
AGAIN.SER LDA   #11
        STA     H
FIRE.SER LDA    PRESS
        OR      #B
        STA     PRESS
        J       END.SER
OFF.SER LDA     #0
        STA     H
END.SER
        MCEND
. INPUTFR: PRESS = the buttons that went down since the last frame (and the repeats).
INPUTFR LDA     BTNS
        STA     CUR
        LDA     #255
        SUB     PREV
        AND     CUR
        STA     PRESS
        REPEAT  64,HOLDL
        REPEAT  128,HOLDR
        LDA     CUR
        STA     PREV
        RSUB
        END
`;
