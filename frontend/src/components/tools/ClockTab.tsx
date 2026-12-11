"use client";

import { useState } from "react";

import { DeviceField } from "@/components/tools/DeviceField";
import { PresetSelect } from "@/components/PresetSelect";
import { useT } from "@/lib/i18n";
import { isHz, readClockConfig, type ClockConfig } from "@/lib/tools/clock";
import { listPresets, type Preset } from "@/lib/tools/presets";
import type { ToolTabProps } from "@/lib/tools/registry";

type ClockPreset = Pick<ClockConfig, "hz" | "enabled">;
const BUILTIN_PRESETS: Preset<ClockPreset>[] = [{ name: "60 Hz", data: { hz: 60, enabled: true }, scope: "builtin" }];

// The Clock: a device number, a frequency, an on switch, and what it has sent so far.
export function ClockTab({ tool, onChange, context }: ToolTabProps) {
    const t = useT();
    const config = readClockConfig(tool.config);
    const [hzText, setHzText] = useState(String(config.hz));
    const hzValid = isHz(Number(hzText)) && hzText.trim() !== "";
    const update = (patch: Partial<ClockConfig> & { presetName?: string | null }) => onChange({ ...tool.config, ...config, ...patch });

    const applied = listPresets("clock", context.projectId, BUILTIN_PRESETS).find((preset) => preset.name === tool.config.presetName);
    const modified = applied !== undefined && (applied.data.hz !== config.hz || applied.data.enabled !== config.enabled);
    const stats = context.clockStats[tool.id] ?? { ticks: 0, hz: 0 };

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs text-zinc-300">
            <div className="flex flex-wrap items-center gap-3">
                <DeviceField tool={tool} context={context} device={config.device} onDevice={(device) => update({ device })} />
                <label className="flex items-center gap-2">
                    {t("clk.hz")}
                    <input
                        type="number"
                        aria-label={t("clk.hz")}
                        min={1}
                        max={1000}
                        step={1}
                        value={hzText}
                        aria-invalid={!hzValid}
                        onChange={(event) => {
                            setHzText(event.target.value);
                            const hz = Number(event.target.value);
                            if (event.target.value.trim() !== "" && isHz(hz)) update({ hz });
                        }}
                        className="w-20 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100"
                    />
                </label>
                <label className="flex items-center gap-2">
                    <input type="checkbox" aria-label={t("clk.enabled")} checked={config.enabled} onChange={(event) => update({ enabled: event.target.checked })} />
                    {t("clk.enabled")}
                </label>
            </div>
            {!hzValid && <p role="alert" className="text-red-300">{t("clk.hzInvalid")}</p>}
            {context.interruptsUnavailable && <p role="status" className="text-amber-300">{t("tools.interruptsUnavailable")}</p>}

            <PresetSelect<ClockPreset>
                kind="clock"
                projectId={context.projectId}
                builtins={BUILTIN_PRESETS}
                value={typeof tool.config.presetName === "string" ? tool.config.presetName : null}
                modified={modified}
                current={{ hz: config.hz, enabled: config.enabled }}
                onApply={(preset) => {
                    setHzText(String(preset.data.hz));
                    update({ hz: preset.data.hz, enabled: preset.data.enabled, presetName: preset.name });
                }}
            />

            <p>{t("clk.ticks", { ticks: stats.ticks })}</p>
            <p>{t("clk.measured", { hz: stats.hz })}</p>
        </div>
    );
}

export default ClockTab;
