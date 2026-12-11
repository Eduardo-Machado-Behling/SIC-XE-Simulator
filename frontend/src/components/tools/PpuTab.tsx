"use client";

import { useEffect, useRef, useState } from "react";

import { PresetSelect } from "@/components/PresetSelect";
import { useT, type MessageKey } from "@/lib/i18n";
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

    const update = (patch: { hardware?: PpuHardware; presetName?: string | null }) => onChange({ ...tool.config, hardware, ...patch });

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

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs text-zinc-300">
            <PresetSelect<PpuHardware>
                kind="ppu-hardware"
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
        </div>
    );
}

export default PpuTab;
