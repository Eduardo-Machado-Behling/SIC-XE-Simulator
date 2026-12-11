"use client";

import { useRef, useState } from "react";

import { useT } from "@/lib/i18n";
import {
    MAX_POSITION,
    SPEED_PRESETS,
    parseSpeed,
    positionToSpeed,
    speedToPosition,
    type Speed,
} from "@/lib/simulator/speed";

export type SpeedPanelProps = {
    speed: Speed;
    onChange: (speed: Speed) => void;
};

// The speed of a continuous run: preset buttons, a logarithmic slider and an editable number.
export function SpeedPanel({ speed, onChange }: SpeedPanelProps) {
    const t = useT();
    // What the user is typing; null while the field shows the current speed.
    const [draft, setDraft] = useState<string | null>(null);
    // Enter and Escape blur the field: that blur must not commit a second time.
    const skipBlur = useRef(false);

    const label = (value: Speed) => (value === "max" ? t("speed.max") : String(value));
    const readout = speed === "max" ? t("speed.readoutMax") : t("speed.readout", { speed });

    const commit = () => {
        if (draft === null) return;
        const next = parseSpeed(draft, speed);
        setDraft(null);
        if (next !== speed) onChange(next);
    };

    return (
        <section aria-labelledby="speed-title" className="w-full shrink-0 border-b border-zinc-800 bg-zinc-900">
            <div className="flex h-10 shrink-0 items-center justify-between px-3 text-xs">
                <h2 id="speed-title" className="font-semibold uppercase tracking-wide text-zinc-400">
                    {t("speed.title")}
                </h2>
                <span className="font-mono font-medium text-zinc-300">{readout}</span>
            </div>

            <div className="flex flex-col gap-2.5 px-3 pb-3">
                <div role="group" aria-label={t("speed.presets")} className="grid grid-cols-6 gap-1">
                    {SPEED_PRESETS.map((preset) => (
                        <button
                            key={preset}
                            type="button"
                            aria-pressed={preset === speed}
                            onClick={() => onChange(preset)}
                            className="rounded border border-zinc-700 bg-zinc-800 py-1 font-mono text-xs text-zinc-300 hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 aria-pressed:border-blue-600 aria-pressed:bg-blue-600 aria-pressed:text-white"
                        >
                            {label(preset)}
                        </button>
                    ))}
                </div>

                <div className="flex items-center gap-2.5">
                    <input
                        type="range"
                        min={0}
                        max={MAX_POSITION}
                        step={1}
                        value={speedToPosition(speed)}
                        aria-label={t("speed.slider")}
                        aria-valuetext={readout}
                        onChange={(event) => onChange(positionToSpeed(Number(event.target.value)))}
                        className="h-1 min-w-0 flex-1 accent-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
                    />
                    <label className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5">
                        <input
                            type="text"
                            inputMode="numeric"
                            aria-label={t("speed.value")}
                            value={draft ?? label(speed)}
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
                            className="w-14 bg-transparent text-right font-mono text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
                        />
                        <span className="text-[11px] text-zinc-500">{t("speed.unit")}</span>
                    </label>
                </div>

                <div aria-hidden="true" className="-mt-1.5 flex justify-between pr-24 font-mono text-[10px] text-zinc-500">
                    <span>1</span>
                    <span>10</span>
                    <span>100</span>
                    <span>1k</span>
                    <span>10k</span>
                    <span>MAX</span>
                </div>
            </div>
        </section>
    );
}

export default SpeedPanel;
