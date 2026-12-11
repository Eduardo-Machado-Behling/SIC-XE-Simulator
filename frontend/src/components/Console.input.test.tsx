import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Console } from "@/components/Console";

// xterm needs a real browser: this fake keeps what is written and lets the test type.
const term = vi.hoisted(() => ({
    written: [] as string[],
    handlers: [] as ((data: string) => void)[],
}));

vi.mock("@xterm/xterm", () => ({
    Terminal: class {
        loadAddon() {}
        open() {}
        write(text: string) { term.written.push(text); }
        clear() {}
        dispose() {}
        onData(callback: (data: string) => void) {
            term.handlers.push(callback);
            return { dispose() {} };
        }
    },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

// The newest terminal is the one the test just rendered.
function send(data: string) {
    term.handlers.at(-1)?.(data);
}

function typeText(text: string) {
    for (const char of text) send(char);
}

describe("Console input for the program", () => {
    beforeEach(() => {
        term.written = [];
        vi.stubGlobal("ResizeObserver", class {
            observe() {}
            unobserve() {}
            disconnect() {}
        });
    });

    it("sends a typed command to onCommand when the program is not waiting", () => {
        const onCommand = vi.fn();
        const onInput = vi.fn();
        render(<Console onCommand={onCommand} onInput={onInput} />);
        typeText("  help ");
        send("\r");
        expect(onCommand).toHaveBeenCalledWith("help", expect.anything());
        expect(onInput).not.toHaveBeenCalled();
    });

    it("sends the raw, untrimmed line to onInput while waiting", () => {
        const onCommand = vi.fn();
        const onInput = vi.fn();
        render(<Console onCommand={onCommand} onInput={onInput} inputPrompt="F1" />);
        typeText("  ab ");
        send("\r");
        expect(onInput).toHaveBeenCalledTimes(1);
        expect(onInput).toHaveBeenCalledWith("  ab ");
        expect(onCommand).not.toHaveBeenCalled();
    });

    it("sends an empty line when Enter is pressed on an empty buffer", () => {
        const onInput = vi.fn();
        render(<Console onCommand={vi.fn()} onInput={onInput} inputPrompt="F1" />);
        send("\r");
        expect(onInput).toHaveBeenCalledWith("");
    });

    it("takes characters beyond ASCII, which the simulator accepts or rejects", () => {
        const onInput = vi.fn();
        render(<Console onCommand={vi.fn()} onInput={onInput} inputPrompt="F1" />);
        typeText("ç€");
        send("\r");
        expect(onInput).toHaveBeenCalledWith("ç€");
    });

    it("writes the F1 prompt when the program starts waiting", () => {
        const { rerender } = render(<Console onCommand={vi.fn()} onInput={vi.fn()} inputPrompt={null} />);
        expect(term.written.join("")).not.toContain("F1");
        rerender(<Console onCommand={vi.fn()} onInput={vi.fn()} inputPrompt="F1" />);
        expect(term.written.join("")).toContain("F1");
    });

    it("starts the next line empty after a line was sent", () => {
        const onInput = vi.fn();
        render(<Console onCommand={vi.fn()} onInput={onInput} inputPrompt="F1" />);
        typeText("ab");
        send("\r");
        typeText("cd");
        send("\r");
        expect(onInput.mock.calls).toEqual([["ab"], ["cd"]]);
    });
});
