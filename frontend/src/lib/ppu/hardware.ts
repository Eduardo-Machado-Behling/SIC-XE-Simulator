// The picture processor's hardware description: where its regions sit in memory and what the
// 64 master colours are. A hardware preset is one of these (spec: tools design, section 3).

export type PpuHardware = {
    width: number;
    height: number;
    /** Tile map: (width/8) x (height/8) bytes, row-major, each a tile index. */
    tileMap: number;
    /** One byte per tile cell: the low 2 bits pick the background palette. */
    attributes: number;
    /** 64 sprites x {Y, tile, attributes, X}. */
    sprites: number;
    /** 8 palettes x 4 colours, each byte an index into `master`. */
    palettes: number;
    /** 256 tiles x 16 bytes, 2-bit planar. */
    patterns: number;
    /** Bit 0 shows the background, bit 1 the sprites. */
    control: number;
    /** 64 colours as #rrggbb. */
    master: string[];
};

// The commonly published approximation of the NES 2C02's 64 colours (the FCEUX default
// palette). It is hardware data, not any game's art.
const NES_MASTER = [
    "#7c7c7c", "#0000fc", "#0000bc", "#4428bc", "#940084", "#a80020", "#a81000", "#881400",
    "#503000", "#007800", "#006800", "#005800", "#004058", "#000000", "#000000", "#000000",
    "#bcbcbc", "#0078f8", "#0058f8", "#6844fc", "#d800cc", "#e40058", "#f83800", "#e45c10",
    "#ac7c00", "#00b800", "#00a800", "#00a844", "#008888", "#000000", "#000000", "#000000",
    "#f8f8f8", "#3cbcfc", "#6888fc", "#9878f8", "#f878f8", "#f85898", "#f87858", "#fca044",
    "#f8b800", "#b8f818", "#58d854", "#58f898", "#00e8d8", "#787878", "#000000", "#000000",
    "#fcfcfc", "#a4e4fc", "#b8b8f8", "#d8b8f8", "#f8b8f8", "#f8a4c0", "#f0d0b0", "#fce0a8",
    "#f8d878", "#d8f878", "#b8f8b8", "#b8f8d8", "#00fcfc", "#f8d8f8", "#000000", "#000000",
];

/** The built-in "NES" hardware preset. */
export const NES_HARDWARE: PpuHardware = {
    width: 256,
    height: 240,
    tileMap: 0x80000,
    attributes: 0x80400,
    sprites: 0x80800,
    palettes: 0x81000,
    patterns: 0x82000,
    control: 0x83000,
    master: NES_MASTER,
};

/** The memory regions a hardware description uses, as [first, last] byte addresses. */
export function ppuRegions(hw: PpuHardware): [number, number][] {
    const cells = (hw.width >> 3) * (hw.height >> 3);
    return [
        [hw.tileMap, hw.tileMap + cells - 1],
        [hw.attributes, hw.attributes + cells - 1],
        [hw.sprites, hw.sprites + 255],
        [hw.palettes, hw.palettes + 31],
        [hw.patterns, hw.patterns + 4095],
        [hw.control, hw.control],
    ];
}

/** A stored hardware description, or the NES one when it is missing or malformed. */
export function readHardware(value: unknown): PpuHardware {
    if (value === null || typeof value !== "object") return NES_HARDWARE;
    const hw = value as Record<string, unknown>;
    const numbers = ["width", "height", "tileMap", "attributes", "sprites", "palettes", "patterns", "control"] as const;
    const ok = numbers.every((key) => typeof hw[key] === "number" && Number.isInteger(hw[key]) && (hw[key] as number) >= 0)
        && Array.isArray(hw.master) && hw.master.length === 64 && hw.master.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c))
        && (hw.width as number) % 8 === 0 && (hw.height as number) % 8 === 0 && (hw.width as number) > 0 && (hw.height as number) > 0;
    return ok ? (value as PpuHardware) : NES_HARDWARE;
}
