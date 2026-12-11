"use client";

import { Globe, Trash2 } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { useT } from "@/lib/i18n";
import {
    deletePreset, listPresets, PresetNameTaken, savePreset, setPresetScope, updatePreset,
    type Preset, type StoredScope,
} from "@/lib/tools/presets";

export type PresetSelectProps<T> = {
    /** The preset family: `controller`, `ppu-hardware`, `ppu-data`. */
    kind: string;
    projectId: string;
    builtins: Preset<T>[];
    /** Name of the preset the config came from, if any. */
    value: string | null;
    /** The config was edited after the preset was applied. */
    modified: boolean;
    /** The config as it is now: what "Save as" stores. */
    current: T;
    onApply: (preset: Preset<T>) => void;
    /** The accessible name when a page holds several selectors; defaults to "Preset". */
    label?: string;
};

type Option<T> =
    | { id: string; type: "preset"; preset: Preset<T> }
    | { id: string; type: "update"; name: string; scope: StoredScope }
    | { id: string; type: "create"; name: string };

// A dropdown of presets with the globe (project / every project) and delete controls of the
// spec; typing a new name offers to save the current config under it.
export function PresetSelect<T>({ kind, projectId, builtins, value, modified, current, onApply, label: customLabel }: PresetSelectProps<T>) {
    const t = useT();
    const baseId = useId();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [, setVersion] = useState(0);
    const refresh = () => setVersion((version) => version + 1);

    const presets = listPresets(kind, projectId, builtins);
    const text = query.trim().toLowerCase();
    const options: Option<T>[] = presets
        .filter((preset) => preset.name.toLowerCase().includes(text))
        .map((preset) => ({ id: `${baseId}-${preset.scope}-${preset.name}`, type: "preset", preset }));
    const current_ = presets.find((preset) => preset.name === value && preset.scope !== "builtin");
    if (modified && current_ && text === "") options.push({ id: `${baseId}-update`, type: "update", name: current_.name, scope: current_.scope as StoredScope });
    const typed = query.trim();
    if (typed && !presets.some((preset) => preset.scope !== "global" && preset.name === typed)) {
        options.push({ id: `${baseId}-create`, type: "create", name: typed });
    }

    const close = () => { setOpen(false); setQuery(""); };
    const guard = (action: () => void) => {
        try {
            action();
            setError(null);
            refresh();
        } catch (failure) {
            setError(failure instanceof PresetNameTaken ? t("preset.taken", { name: failure.presetName }) : t("preset.failed"));
        }
    };
    const choose = (option: Option<T>) => {
        if (option.type === "preset") {
            onApply(option.preset);
            setError(null);
            close();
        } else if (option.type === "update") {
            guard(() => updatePreset(kind, projectId, option.name, current, option.scope));
            close();
        } else {
            try {
                savePreset(kind, projectId, option.name, current, "project");
                setError(null);
                close();
            } catch (failure) {
                setError(failure instanceof PresetNameTaken ? t("preset.taken", { name: failure.presetName }) : t("preset.failed"));
            }
        }
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) { setOpen(true); setActive(0); return; }
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((index) => (index + step + options.length) % Math.max(options.length, 1));
        } else if (event.key === "Enter" && open && options[active]) {
            event.preventDefault();
            choose(options[active]);
        } else if (event.key === "Escape" && open) {
            // Esc closes the list only; it must not also leave full screen.
            event.preventDefault();
            event.stopPropagation();
            close();
        }
    };

    const name = customLabel ?? t("preset.label");
    const display = value ? (modified ? `${value} *` : value) : "";
    const label = (option: Option<T>) =>
        option.type === "preset" ? option.preset.name
            : option.type === "update" ? t("preset.saveChanges", { name: option.name })
                : t("preset.saveAs", { name: option.name });

    return (
        <div className="relative text-xs">
            <input
                type="text"
                role="combobox"
                aria-label={name}
                aria-expanded={open}
                aria-controls={`${baseId}-list`}
                aria-autocomplete="list"
                aria-activedescendant={open && options[active] ? options[active].id : undefined}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("preset.placeholder")}
                value={open ? query : display}
                onChange={(event) => { setOpen(true); setQuery(event.target.value); setActive(0); setError(null); }}
                onFocus={() => { setOpen(true); setActive(0); }}
                onClick={() => { if (!open) { setOpen(true); setActive(0); } }}
                onBlur={close}
                onKeyDown={onKeyDown}
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100 focus-visible:outline-2 focus-visible:outline-blue-400"
            />
            {error && <p role="alert" className="pt-1 text-red-300">{error}</p>}
            {open && (
                <ul
                    id={`${baseId}-list`}
                    role="listbox"
                    aria-label={name}
                    className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-zinc-700 bg-zinc-900 py-1 shadow-xl"
                >
                    {options.map((option, index) => (
                        <li
                            key={option.id}
                            id={option.id}
                            role="option"
                            aria-selected={index === active}
                            // Keep focus in the input: a blur would close the list before the click lands.
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => choose(option)}
                            className={`flex cursor-pointer items-center gap-2 px-2 py-1 text-zinc-100 ${index === active ? "bg-zinc-800" : "hover:bg-zinc-800"}`}
                        >
                            <span className={`min-w-0 flex-1 truncate ${option.type === "preset" ? "" : "text-blue-300"}`}>{label(option)}</span>
                            {option.type === "preset" && option.preset.scope !== "builtin" && (
                                <>
                                    <button
                                        type="button"
                                        aria-label={t(option.preset.scope === "global" ? "preset.projectOnly" : "preset.shareGlobal")}
                                        title={t(option.preset.scope === "global" ? "preset.projectOnly" : "preset.shareGlobal")}
                                        aria-pressed={option.preset.scope === "global"}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            const { name, scope } = option.preset;
                                            guard(() => setPresetScope(kind, projectId, name, scope as StoredScope, scope === "global" ? "project" : "global"));
                                        }}
                                        className={`rounded p-0.5 hover:bg-zinc-700 ${option.preset.scope === "global" ? "text-blue-300" : "text-zinc-500"}`}
                                    >
                                        <Globe size={13} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={t("preset.delete", { name: option.preset.name })}
                                        title={t("preset.delete", { name: option.preset.name })}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            const { name, scope } = option.preset;
                                            if (!window.confirm(t("preset.deleteConfirm", { name }))) return;
                                            guard(() => deletePreset(kind, projectId, name, scope as StoredScope));
                                        }}
                                        className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-red-300"
                                    >
                                        <Trash2 size={13} aria-hidden="true" />
                                    </button>
                                </>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

export default PresetSelect;
