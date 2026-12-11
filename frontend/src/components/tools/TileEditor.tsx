"use client";

import { useState } from "react";

import { useT } from "@/lib/i18n";
import { getPixel, setPixel } from "@/lib/ppu/data";

// Edits one 8 x 8 tile: pick the tile and a colour (0 to 3), click pixels. The new pattern
// bytes go to `onChange`; nothing here touches memory.
export function TileEditor({ patterns, colours, onChange }: {
    patterns: number[];
    /** CSS colours of the four indices, as the chosen palette shows them. */
    colours: string[];
    onChange: (patterns: number[]) => void;
}) {
    const t = useT();
    const [tile, setTile] = useState(0);
    const [colour, setColour] = useState(1);
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
                <label className="flex items-center gap-2">
                    {t("ppu.tile")}
                    <input
                        type="number"
                        aria-label={t("ppu.tile")}
                        min={0}
                        max={255}
                        value={tile}
                        onChange={(event) => {
                            const next = Number(event.target.value);
                            if (Number.isInteger(next) && next >= 0 && next <= 255) setTile(next);
                        }}
                        className="w-16 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100"
                    />
                </label>
                <div role="radiogroup" aria-label={t("ppu.colour")} className="flex gap-1">
                    {colours.map((css, index) => (
                        <button
                            key={index}
                            type="button"
                            role="radio"
                            aria-checked={colour === index}
                            aria-label={t("ppu.colourN", { n: index })}
                            onClick={() => setColour(index)}
                            style={{ backgroundColor: css }}
                            className={`h-6 w-6 rounded border-2 ${colour === index ? "border-blue-400" : "border-zinc-700"}`}
                        />
                    ))}
                </div>
            </div>
            <div className="grid w-fit grid-cols-8 gap-px bg-zinc-700 p-px">
                {Array.from({ length: 64 }, (_, cell) => {
                    const x = cell % 8;
                    const y = Math.floor(cell / 8);
                    return (
                        <button
                            key={cell}
                            type="button"
                            aria-label={t("ppu.pixel", { x, y })}
                            onClick={() => onChange(setPixel(patterns, tile, x, y, colour))}
                            style={{ backgroundColor: colours[getPixel(patterns, tile, x, y)] }}
                            className="h-6 w-6"
                        />
                    );
                })}
            </div>
        </div>
    );
}

export default TileEditor;
