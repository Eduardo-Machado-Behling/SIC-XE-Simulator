"use client";

import { useRef, useState } from "react";

import type { RegisterState } from "@/components/RegisterTable";
import { useT } from "@/lib/i18n";
import { MAX_TIMER_BASE } from "@/lib/simulator/timerSettings";

export type InterruptsPanelProps = {
    /** Every register of the machine: this panel reads SW, TIMER and PEND. */
    registers: RegisterState[];
    /** Instructions per timer millisecond. */
    timerBase: number;
    onTimerBaseChange: (instructions: number) => void;
};

const CLASSES = ["I", "II", "III", "IV"] as const;
const CC_SYMBOLS = ["<", "=", ">", "?"] as const;

const hex = (value: number, width: number) => value.toString(16).toUpperCase().padStart(width, "0");

// Reads what the user typed in the time base field: a whole number, clamped to 1..1,000,000; anything
// else gives back `previous`.
function parseTimerBase(text: string, previous: number): number {
    const raw = text.trim();
    if (!/^[+-]?\d+$/.test(raw)) return previous;
    return Math.max(1, Math.min(MAX_TIMER_BASE, Number.parseInt(raw, 10)));
}

const CHIP = "inline-flex min-w-6 items-center justify-center rounded border px-1 py-0.5 font-mono text-[11px]";
const ON = `${CHIP} border-blue-600 bg-blue-600/30 text-blue-100`;
const OFF = `${CHIP} border-zinc-700 bg-zinc-800 text-zinc-500`;

// The interrupt machinery of the CPU (Beck, 6.2.1): the status word decoded, the interval timer, the
// pending interrupts, and the timer's time base.
export function InterruptsPanel({ registers, timerBase, onTimerBaseChange }: InterruptsPanelProps) {
    const t = useT();
    const value = (name: string) => registers.find((register) => register.name === name)?.value ?? 0;
    const sw = value("SW");
    const timer = value("TIMER");
    const pending = value("PEND");

    // Beck's bit 0 is the most significant bit of the 24-bit word.
    const supervisor = (sw & 0x800000) !== 0;
    const idle = (sw & 0x400000) !== 0;
    const id = (sw >> 18) & 0xf;
    const cc = CC_SYMBOLS[(sw >> 16) & 3];
    const icode = sw & 0xff;

    // What the user is typing; null while the field shows the current setting.
    const [draft, setDraft] = useState<string | null>(null);
    // Enter and Escape blur the field: that blur must not commit a second time.
    const skipBlur = useRef(false);
    const commit = () => {
        if (draft === null) return;
        const next = parseTimerBase(draft, timerBase);
        setDraft(null);
        if (next !== timerBase) onTimerBaseChange(next);
    };

    return (
        <section aria-labelledby="interrupts-title" className="w-full shrink-0 border-b border-zinc-800 bg-zinc-900">
            <div className="flex h-10 shrink-0 items-center px-3 text-xs">
                <h2 id="interrupts-title" className="font-semibold uppercase tracking-wide text-zinc-400">
                    {t("int.title")}
                </h2>
            </div>

            <div className="flex flex-col gap-3 px-3 pb-3 text-xs text-zinc-300">
                <div role="group" aria-label={t("int.sw")} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">MODE</span>
                        <span className="font-mono text-zinc-100">{supervisor ? t("int.supervisor") : t("int.user")}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">IDLE</span>
                        <span aria-label={t("int.idleState", { state: idle ? t("int.yes") : t("int.no") })} className="font-mono text-zinc-100">
                            {idle ? t("int.yes") : t("int.no")}
                        </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">ID</span>
                        <span aria-label={t("int.id", { value: hex(id, 1) })} className="font-mono text-zinc-100">{hex(id, 1)}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">CC</span>
                        <span aria-label={t("int.cc", { value: cc })} className="font-mono text-zinc-100">{cc}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">MASK</span>
                        {CLASSES.map((name, index) => {
                            const allowed = (sw & (0x8000 >> index)) !== 0;
                            return (
                                <span
                                    key={name}
                                    aria-label={t(allowed ? "int.classAllowed" : "int.classMasked", { name })}
                                    className={allowed ? ON : OFF}
                                >
                                    {name}
                                </span>
                            );
                        })}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="text-zinc-500">ICODE</span>
                        <span aria-label={t("int.icode", { value: hex(icode, 2) })} className="font-mono text-zinc-100">{hex(icode, 2)}</span>
                    </span>
                </div>

                <div role="group" aria-label={t("int.timer")} className="flex items-center gap-2">
                    <span className="text-zinc-500">TIMER</span>
                    <span className="font-mono text-zinc-100">{timer}</span>
                    <span className="font-mono text-zinc-500">0x{hex(timer, 6)}</span>
                </div>

                <div role="group" aria-label={t("int.pending")} className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="w-12 text-zinc-500">PEND</span>
                        {CLASSES.slice(0, 3).map((name, index) => {
                            const lit = (pending & (1 << index)) !== 0;
                            return (
                                <span
                                    key={name}
                                    aria-label={t(lit ? "int.classPending" : "int.classNotPending", { name })}
                                    className={lit ? ON : OFF}
                                >
                                    {name}
                                </span>
                            );
                        })}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                        <span className="w-12 text-zinc-500">I/O</span>
                        {Array.from({ length: 16 }, (_, channel) => {
                            const lit = (pending & (0x100 << channel)) !== 0;
                            const name = hex(channel, 1);
                            return (
                                <span
                                    key={channel}
                                    aria-label={t(lit ? "int.channelPending" : "int.channelNotPending", { name })}
                                    className={lit ? ON : OFF}
                                >
                                    {name}
                                </span>
                            );
                        })}
                    </div>
                </div>

                <label className="flex items-center gap-2">
                    <span className="text-zinc-500">{t("int.timeBase")}</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        aria-label={t("int.timeBase")}
                        value={draft ?? String(timerBase)}
                        onChange={(event) => setDraft(event.target.value)}
                        onFocus={(event) => event.target.select()}
                        onBlur={() => {
                            if (skipBlur.current) {
                                skipBlur.current = false;
                                return;
                            }
                            commit();
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                commit();
                                skipBlur.current = true;
                                event.currentTarget.blur();
                            } else if (event.key === "Escape") {
                                setDraft(null);
                                skipBlur.current = true;
                                event.currentTarget.blur();
                            }
                        }}
                        className="ml-auto w-20 rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-right font-mono text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
                    />
                </label>
            </div>
        </section>
    );
}

export default InterruptsPanel;
