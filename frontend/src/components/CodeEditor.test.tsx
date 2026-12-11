import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CodeEditor, isMonacoCancellation } from "./CodeEditor";

const editors: Record<string, unknown>[] = [];
vi.mock("@monaco-editor/react", () => ({
    default: (props: Record<string, unknown>) => { editors.push(props); return null; },
}));

describe("CodeEditor theme", () => {
    // Monaco has one theme for the whole page: the last editor to mount sets it for all.
    // A plaintext pane (the .obj, the .out) must not drop the SIC/XE token colours.
    it("gives a plaintext editor the same theme as a SIC/XE one, and defines it", () => {
        render(<CodeEditor path="prog.obj" value="H PROG" language="plaintext" onChange={() => {}} readOnly />);
        const props = editors.at(-1)!;
        expect(props.theme).toBe("sicxe-dark");

        const defineTheme = vi.fn();
        const monaco = {
            editor: { defineTheme },
            // Every language registration is a no-op here; only the theme matters.
            languages: new Proxy({ getLanguages: () => [{ id: "sicxe" }] } as Record<string, unknown>, {
                get: (target, key: string) => target[key] ?? vi.fn(),
            }),
        };
        (props.beforeMount as (m: unknown) => void)(monaco);
        expect(defineTheme).toHaveBeenCalledWith("sicxe-dark", expect.anything());
    });
});

describe("CodeEditor breakpoints", () => {
    // A fake Monaco instance: the decorations it was given and the mouse handlers it was handed.
    function mount(extra: Partial<React.ComponentProps<typeof CodeEditor>>) {
        const decorations: unknown[][] = [];
        const mouseDown: ((event: unknown) => void)[] = [];
        const model = { isDisposed: () => false, getLineCount: () => 10, getLanguageId: () => "sicxe" };
        const editor = {
            getModel: () => model,
            createDecorationsCollection: (items: unknown[] = []) => {
                decorations.push(items);
                return { set: () => {}, clear: () => {} };
            },
            onMouseDown: (handler: (event: unknown) => void) => {
                mouseDown.push(handler);
                return { dispose: () => {} };
            },
            revealLineInCenterIfOutsideViewport: () => {},
        };
        const monaco = {
            Range: class { constructor(public a: number, public b: number, public c: number, public d: number) {} },
            editor: { MouseTargetType: { GUTTER_GLYPH_MARGIN: 2, CONTENT_TEXT: 6 }, OverviewRulerLane: { Left: 1 }, setModelLanguage: () => {} },
        };
        render(<CodeEditor path="main.asm" value="" language="sicxe" onChange={() => {}} {...extra} />);
        act(() => (editors.at(-1)!.onMount as (e: unknown, m: unknown) => void)(editor, monaco));
        const click = (type: number, line = 4) =>
            mouseDown.forEach((handler) => handler({ event: { leftButton: true }, target: { type, position: { lineNumber: line } } }));
        return { decorations, click };
    }

    it("draws a dot in the glyph margin for each breakpoint line, skipping lines past the end", () => {
        const { decorations } = mount({ breakpointLines: [3, 12] });
        const dots = decorations.flat() as { options: { glyphMarginClassName: string } }[];
        expect(dots).toHaveLength(1);
        expect(dots[0].options.glyphMarginClassName).toBe("sicxe-breakpoint-glyph");
    });

    it("toggles the line of a left click in the glyph margin, and only there", () => {
        const onToggleBreakpoint = vi.fn();
        const { click } = mount({ onToggleBreakpoint });
        click(6);
        expect(onToggleBreakpoint).not.toHaveBeenCalled();
        click(2, 4);
        expect(onToggleBreakpoint).toHaveBeenCalledWith(4);
    });

    it("does not pick a macro band when the glyph margin is clicked", () => {
        const onBandClick = vi.fn();
        const { click } = mount({ onBandClick, bands: [{ from: 3, to: 6, colorIndex: 0, label: "x" }] });
        click(2, 4);
        expect(onBandClick).not.toHaveBeenCalled();
        click(6, 4);
        expect(onBandClick).toHaveBeenCalledWith(0);
    });

    it("has no toggle without onToggleBreakpoint", () => {
        const { click } = mount({});
        expect(() => click(2)).not.toThrow();
    });
});

describe("Monaco cancellations", () => {
    it("drops only Monaco's Canceled error before the dev overlay sees it", () => {
        const canceled = Object.assign(new Error("Canceled"), { name: "Canceled" });
        expect(isMonacoCancellation(canceled)).toBe(true);
        expect(isMonacoCancellation(new Error("Canceled"))).toBe(false);
        expect(isMonacoCancellation(Object.assign(new Error("boom"), { name: "Canceled" }))).toBe(false);
        expect(isMonacoCancellation("Canceled")).toBe(false);
        expect(isMonacoCancellation({ name: "Canceled", message: "Canceled" })).toBe(true);   // another realm's error
        expect(isMonacoCancellation(null)).toBe(false);

        const later = vi.fn();
        window.addEventListener("unhandledrejection", later);
        const event = (reason: unknown) => {
            const e = new Event("unhandledrejection", { cancelable: true }) as Event & { reason: unknown };
            e.reason = reason;
            window.dispatchEvent(e);
            return e;
        };
        expect(event(canceled).defaultPrevented).toBe(true);
        expect(later).not.toHaveBeenCalled();
        event(new Error("real"));
        expect(later).toHaveBeenCalledTimes(1);
        window.removeEventListener("unhandledrejection", later);
    });
});
