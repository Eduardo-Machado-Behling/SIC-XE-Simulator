// Reusable named configs of the tools (key maps, PPU hardware, tile data), kept in this
// browser: per project, or global (shared by every project). Built-ins come from code.

export type PresetScope = "builtin" | "project" | "global";
export type StoredScope = Exclude<PresetScope, "builtin">;
export type Preset<T> = { name: string; data: T; scope: PresetScope };
type Stored<T> = { name: string; data: T };

export class PresetNameTaken extends Error {
    constructor(public readonly presetName: string) {
        super(`A preset named “${presetName}” already exists`);
    }
}

const key = (kind: string, projectId: string, scope: StoredScope) =>
    `sicxe.presets.${kind}.${scope === "global" ? "global" : projectId}`;

function read<T>(kind: string, projectId: string, scope: StoredScope): Stored<T>[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(key(kind, projectId, scope)) ?? "[]");
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((entry): entry is Stored<T> =>
            entry !== null && typeof entry === "object" && typeof entry.name === "string" && "data" in entry);
    } catch {
        return [];
    }
}

function write<T>(kind: string, projectId: string, scope: StoredScope, presets: Stored<T>[]): void {
    try {
        localStorage.setItem(key(kind, projectId, scope), JSON.stringify(presets));
    } catch {
        // Private windows and blocked storage: the presets last until the page closes.
    }
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const byName = <T>(a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** Built-ins first, then this project's, then the global ones, each alphabetical. */
export function listPresets<T>(kind: string, projectId: string, builtins: Preset<T>[]): Preset<T>[] {
    const scoped = (scope: StoredScope) =>
        read<T>(kind, projectId, scope).sort(byName).map((preset): Preset<T> => ({ ...preset, scope }));
    return [...[...builtins].sort(byName), ...scoped("project"), ...scoped("global")];
}

/** Adds a preset; a name already used in that scope (case ignored) throws `PresetNameTaken`. */
export function savePreset<T>(kind: string, projectId: string, name: string, data: T, scope: StoredScope): void {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("A preset needs a name");
    const presets = read<T>(kind, projectId, scope);
    if (presets.some((preset) => sameName(preset.name, trimmed))) throw new PresetNameTaken(trimmed);
    write(kind, projectId, scope, [...presets, { name: trimmed, data }]);
}

/** Replaces the data of the preset with exactly this name, if there is one. */
export function updatePreset<T>(kind: string, projectId: string, name: string, data: T, scope: StoredScope): void {
    write(kind, projectId, scope, read<T>(kind, projectId, scope).map((preset) => preset.name === name ? { name, data } : preset));
}

export function deletePreset(kind: string, projectId: string, name: string, scope: StoredScope): void {
    write(kind, projectId, scope, read(kind, projectId, scope).filter((preset) => preset.name !== name));
}

/** The globe: moves a preset between this project and every project. */
export function setPresetScope(kind: string, projectId: string, name: string, from: StoredScope, to: StoredScope): void {
    if (from === to) return;
    const source = read(kind, projectId, from);
    const moving = source.find((preset) => preset.name === name);
    if (!moving) return;
    const target = read(kind, projectId, to);
    if (target.some((preset) => sameName(preset.name, name))) throw new PresetNameTaken(name);
    write(kind, projectId, to, [...target, moving]);
    write(kind, projectId, from, source.filter((preset) => preset !== moving));
}
