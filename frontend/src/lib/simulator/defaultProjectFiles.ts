import { FAULLTY_BOARD } from "./faullty/faulltyBoard";
import { FAULLTY_GFX } from "./faullty/faulltyGfx";
import { FAULLTY_INPUT } from "./faullty/faulltyInput";
import { FAULLTY_MAIN } from "./faullty/faulltyMain";
import { FAULLTY_PIECES } from "./faullty/faulltyPieces";
import { FAULLTY_RENDER } from "./faullty/faulltyRender";
import { FAULLTY_RNG } from "./faullty/faulltyRng";
import { DEFAULT_CONTROLLER_SOURCE, DEFAULT_TIMER_SOURCE } from "./defaultDeviceDemos";
import { DEFAULT_INTERRUPTS_SOURCE } from "./defaultInterruptsSource";
import { DEFAULT_MACRO_SOURCE } from "./defaultMacroSource";
import { DEFAULT_MAIN_SOURCE } from "./defaultMainSource";
import { DEFAULT_LINKER_DADOS, DEFAULT_LINKER_MAXIMO, DEFAULT_LINKER_PROG } from "./defaultLinkerSources";

// The files of a new project, of the project made on a first visit, and of a
// stored project that has none: the syntax tour, the macro tour and the linker
// tour (three files, which start switched off for linking). Each call
// returns a new object, so no two projects share one.
export function defaultProjectFiles(): Record<string, string> {
    return {
        "main.asm": DEFAULT_MAIN_SOURCE,
        "macro.asm": DEFAULT_MACRO_SOURCE,
        "linker/prog.asm": DEFAULT_LINKER_PROG,
        "linker/maximo.asm": DEFAULT_LINKER_MAXIMO,
        "linker/dados.asm": DEFAULT_LINKER_DADOS,
    };
}

// The files of the "Interrupts" project, made on a first visit next to the syntax tour: the tour of the
// interrupt model, and two programs that run on their own (the Controller and the interval timer).
// Each call returns a new object.
export function interruptsProjectFiles(): Record<string, string> {
    return {
        "interrupts.asm": DEFAULT_INTERRUPTS_SOURCE,
        "controller.asm": DEFAULT_CONTROLLER_SOURCE,
        "timer.asm": DEFAULT_TIMER_SOURCE,
    };
}

// The files of the "FAuLLty" project, made on a first visit: the showcase game, seven modules
// (main is the ENTRY file). Each call returns a new object.
export function faulltyProjectFiles(): Record<string, string> {
    return {
        "faullty/main.asm": FAULLTY_MAIN,
        "faullty/input.asm": FAULLTY_INPUT,
        "faullty/pieces.asm": FAULLTY_PIECES,
        "faullty/board.asm": FAULLTY_BOARD,
        "faullty/render.asm": FAULLTY_RENDER,
        "faullty/gfx.asm": FAULLTY_GFX,
        "faullty/rng.asm": FAULLTY_RNG,
    };
}
