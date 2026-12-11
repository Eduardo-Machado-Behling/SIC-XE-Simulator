"use client";

import { useEffect, useRef, useState } from "react";

import { PresetSelect } from "@/components/PresetSelect";
import { useT, type MessageKey } from "@/lib/i18n";
import { TileEditor } from "@/components/tools/TileEditor";
import { captureData, readPpuData, type PpuData } from "@/lib/ppu/data";
import { NES_HARDWARE, readHardware, validateHardware, type PpuHardware } from "@/lib/ppu/hardware";
import { renderTileSheet } from "@/lib/ppu/render";
import { listPresets, type Preset } from "@/lib/tools/presets";
import type { ToolTabProps } from "@/lib/tools/registry";

const BUILTIN_PRESETS: Preset<PpuHardware>[] = [{ name: "NES", data: NES_HARDWARE, scope: "builtin" }];

type AddressKey = "tileMap" | "attributes" | "sprites" | "palettes" | "patterns" | "control";
const ADDRESSES: { key: AddressKey; label: MessageKey }[] = [
    { key: "tileMap", label: "ppu.addr.tileMap" },
    { key: "attributes", label: "ppu.addr.attributes" },
    { key: "sprites", label: "ppu.addr.sprites" },
    { key: "palettes", label: "ppu.addr.palettes" },
    { key: "patterns", label: "ppu.addr.patterns" },
    { key: "control", label: "ppu.addr.control" },
];

const hex = (value: number, width = 2) => value.toString(16).toUpperCase().padStart(width, "0");

// The PPU: its hardware preset and addresses, the 8 palettes, and the tile sheet.
export function PpuTab({ tool, onChange, context }: ToolTabProps) {
    const t = useT();
    const hardware = readHardware(tool.config.hardware);
    const [palette, setPalette] = useState(0);
    const [drafts, setDrafts] = useState<Partial<Record<AddressKey, string>>>({});
    const [problem, setProblem] = useState<"outside" | "overlap" | null>(null);
    const sheetRef = useRef<HTMLCanvasElement>(null);
    const memoryRef = useRef(context.memory);

    useEffect(() => { memoryRef.current = context.memory; });

    // The sheet follows the PPU memory, and the chosen palette.
    useEffect(() => {
        const canvas = sheetRef.current?.getContext("2d");
        if (!canvas) return;
        const image = canvas.createImageData(128, 128);
        renderTileSheet(memoryRef.current, hardware, palette, image.data);
        canvas.putImageData(image, 0, 0);
    }, [context.ppuRevision, hardware, palette]);

    const data = readPpuData(tool.config.data);
    const update = (patch: { hardware?: PpuHardware; presetName?: string | null; data?: PpuData; dataPresetName?: string | null }) =>
        onChange({ ...tool.config, hardware, data, ...patch });
    const appliedData = listPresets<PpuData>("ppu-data", context.projectId, []).find((preset) => preset.name === tool.config.dataPresetName);
    const dataModified = appliedData !== undefined && JSON.stringify(readPpuData(appliedData.data)) !== JSON.stringify(data);
    // The editor shows tile pixels with the chosen palette's colours, from the working data.
    const swatch = (index: number) => hardware.master[data.palettes[palette * 4 + index] & 0x3f];

    const applied = listPresets("ppu-hardware", context.projectId, BUILTIN_PRESETS).find((preset) => preset.name === tool.config.presetName);
    const modified = applied !== undefined && JSON.stringify(applied.data) !== JSON.stringify(hardware);

    const setAddress = (key: AddressKey, text: string) => {
        setDrafts((current) => ({ ...current, [key]: text }));
        if (!/^[0-9a-f]{1,6}$/i.test(text)) return setProblem("outside");
        const candidate = { ...hardware, [key]: parseInt(text, 16) };
        const error = validateHardware(candidate, context.memorySize);
        setProblem(error);
        if (!error) update({ hardware: candidate });
    };

    const read = (address: number) => context.memory.get(address) ?? 0;
    const colours = [0, 1, 2, 3].map(swatch);

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs text-zinc-300">
            <PresetSelect<PpuHardware>
                kind="ppu-hardware"
                label={t("ppu.hardwarePreset")}
                projectId={context.projectId}
                builtins={BUILTIN_PRESETS}
                value={typeof tool.config.presetName === "string" ? tool.config.presetName : null}
                modified={modified}
                current={hardware}
                onApply={(preset) => {
                    setDrafts({});
                    setProblem(null);
                    update({ hardware: readHardware(preset.data), presetName: preset.name });
                }}
            />

            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                {ADDRESSES.map(({ key, label }) => (
                    <label key={key} className="flex items-center justify-between gap-2">
                        {t(label)}
                        <input
                            type="text"
                            aria-label={t(label)}
                            value={drafts[key] ?? hex(hardware[key], 5)}
                            spellCheck={false}
                            onChange={(event) => setAddress(key, event.target.value)}
                            className="w-20 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100"
                        />
                    </label>
                ))}
            </div>
            {problem && <p role="alert" className="text-red-300">{t(problem === "overlap" ? "ppu.error.overlap" : "ppu.error.outside")}</p>}

            <div role="group" aria-label={t("ppu.palettes")} className="flex flex-col gap-1">
                <h3 className="font-semibold uppercase tracking-wide text-zinc-400">{t("ppu.palettes")}</h3>
                {Array.from({ length: 8 }, (_, index) => (
                    <div key={index} className="flex items-center gap-1">
                        <span className="w-4 text-zinc-500">{index}</span>
                        {Array.from({ length: 4 }, (_, colour) => {
                            const master = read(hardware.palettes + index * 4 + colour) & 0x3f;
                            return (
                                <span
                                    key={colour}
                                    data-testid="swatch"
                                    title={`${master.toString(16).toUpperCase().padStart(2, "0")} ${hardware.master[master]}`}
                                    style={{ backgroundColor: hardware.master[master] }}
                                    className="flex h-6 w-9 items-center justify-center rounded border border-zinc-700 font-mono text-[10px] text-white mix-blend-difference"
                                >
                                    {hex(master)}
                                </span>
                            );
                        })}
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                    <h3 className="font-semibold uppercase tracking-wide text-zinc-400">{t("ppu.tiles")}</h3>
                    <select
                        aria-label={t("ppu.palette")}
                        value={palette}
                        onChange={(event) => setPalette(Number(event.target.value))}
                        className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-1 text-zinc-100"
                    >
                        {Array.from({ length: 8 }, (_, index) => <option key={index} value={index}>{index}</option>)}
                    </select>
                </div>
                <canvas
                    ref={sheetRef}
                    aria-label={t("ppu.tileSheet")}
                    width={128}
                    height={128}
                    style={{ width: 256, height: 256, imageRendering: "pixelated" }}
                    className="border border-zinc-700 bg-black"
                />
            </div>

            <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
                <h3 className="font-semibold uppercase tracking-wide text-zinc-400">{t("ppu.data")}</h3>
                <PresetSelect<PpuData>
                    kind="ppu-data"
                    label={t("ppu.dataPreset")}
                    projectId={context.projectId}
                    builtins={[]}
                    value={typeof tool.config.dataPresetName === "string" ? tool.config.dataPresetName : null}
                    modified={dataModified}
                    current={data}
                    onApply={(preset) => update({ data: readPpuData(preset.data), dataPresetName: preset.name })}
                />
                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        onClick={() => update({ data: { ...captureData(context.memory, hardware), loadAtRun: data.loadAtRun } })}
                        className="rounded border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800"
                    >
                        {t("ppu.capture")}
                    </button>
                    <label className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            aria-label={t("ppu.loadAtRun")}
                            checked={data.loadAtRun}
                            onChange={(event) => update({ data: { ...data, loadAtRun: event.target.checked } })}
                        />
                        {t("ppu.loadAtRun")}
                    </label>
                </div>
                <TileEditor patterns={data.patterns} colours={colours} onChange={(patterns) => update({ data: { ...data, patterns } })} />
            </div>
        </div>
    );
}

export default PpuTab;
