"use client";

import { useEffect, useState } from "react";

import { PresetSelect } from "@/components/PresetSelect";
import { useT, type MessageKey } from "@/lib/i18n";
import {
    BUTTONS, DEFAULT_KEYS, deviceError, readControllerConfig, setKey, type Button, type KeyMap, type Trigger,
} from "@/lib/tools/controller";
import { listPresets, type Preset } from "@/lib/tools/presets";
import type { ToolTabProps } from "@/lib/tools/registry";

const BUILTIN_PRESETS: Preset<KeyMap>[] = [{ name: "Default keys", data: { ...DEFAULT_KEYS }, scope: "builtin" }];
const TRIGGERS: Trigger[] = ["press", "release", "change"];
const LABEL: Record<Button, MessageKey> = {
    a: "ctl.button.a", b: "ctl.button.b", select: "ctl.button.select", start: "ctl.button.start",
    up: "ctl.button.up", down: "ctl.button.down", left: "ctl.button.left", right: "ctl.button.right",
};

const hex2 = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");

// The Controller: a device number, a trigger, a key for each of the 8 buttons, and the live byte.
export function ControllerTab({ tool, onChange, context }: ToolTabProps) {
    const t = useT();
    const config = readControllerConfig(tool.config);
    const [deviceText, setDeviceText] = useState(hex2(config.device));
    const [capturing, setCapturing] = useState<Button | null>(null);

    const update = (patch: Partial<typeof config> & { presetName?: string | null }) => onChange({ ...tool.config, ...config, ...patch });

    // While a button waits for its key, the next key press is the answer; Esc cancels.
    useEffect(() => {
        if (!capturing) return;
        const onKey = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.code === "Escape") {
                setCapturing(null);
                return;
            }
            const result = setKey(config.keys, capturing, event.code);
            if ("keys" in result) update({ keys: result.keys });
            setCapturing(null);
        };
        window.addEventListener("keydown", onKey, { capture: true });
        return () => window.removeEventListener("keydown", onKey, { capture: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [capturing, tool.config]);

    const typedValid = /^[0-9a-f]{1,2}$/i.test(deviceText);
    const problem = !typedValid ? "invalid" : deviceError(tool, context.tools);
    const problemText = problem === "invalid" ? t("ctl.deviceInvalid")
        : problem === "reserved" ? t("ctl.deviceReserved")
            : problem === "duplicate" ? t("ctl.deviceDuplicate", { device: hex2(config.device) }) : null;

    const applied = listPresets("controller", context.projectId, BUILTIN_PRESETS).find((preset) => preset.name === tool.config.presetName);
    const modified = applied !== undefined && JSON.stringify(applied.data) !== JSON.stringify(config.keys);
    const byte = context.controllerBytes[tool.id] ?? 0;

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs text-zinc-300">
            <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2">
                    {t("ctl.device")}
                    <input
                        type="text"
                        aria-label={t("ctl.device")}
                        value={deviceText}
                        maxLength={2}
                        spellCheck={false}
                        aria-invalid={problem !== null}
                        onChange={(event) => {
                            setDeviceText(event.target.value);
                            if (/^[0-9a-f]{1,2}$/i.test(event.target.value)) update({ device: parseInt(event.target.value, 16) });
                        }}
                        className="w-12 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100"
                    />
                </label>
                <span className="text-zinc-500">{t("ctl.channel", { channel: config.device >> 4 })}</span>
                <label className="flex items-center gap-2">
                    {t("ctl.trigger")}
                    <select
                        aria-label={t("ctl.trigger")}
                        value={config.trigger}
                        onChange={(event) => update({ trigger: event.target.value as Trigger })}
                        className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-1 text-zinc-100"
                    >
                        {TRIGGERS.map((trigger) => <option key={trigger} value={trigger}>{t(`ctl.trigger.${trigger}`)}</option>)}
                    </select>
                </label>
            </div>
            {problemText && <p role="alert" className="text-red-300">{problemText}</p>}
            {context.interruptsUnavailable && <p role="status" className="text-amber-300">{t("tools.interruptsUnavailable")}</p>}

            <PresetSelect<KeyMap>
                kind="controller"
                projectId={context.projectId}
                builtins={BUILTIN_PRESETS}
                value={typeof tool.config.presetName === "string" ? tool.config.presetName : null}
                modified={modified}
                current={config.keys}
                onApply={(preset) => update({ keys: { ...DEFAULT_KEYS, ...preset.data }, presetName: preset.name })}
            />

            <ul className="flex flex-col gap-1">
                {BUTTONS.map((button) => (
                    <li key={button} className="flex items-center gap-2">
                        <span className="w-14 text-zinc-400">{t(LABEL[button])}</span>
                        <code className="min-w-0 flex-1 truncate rounded bg-zinc-950 px-1.5 py-1 text-zinc-100">{config.keys[button] ?? "—"}</code>
                        <button
                            type="button"
                            aria-label={t("ctl.changeKey", { button: t(LABEL[button]) })}
                            onClick={() => setCapturing(button)}
                            className="rounded px-2 py-1 text-zinc-200 hover:bg-zinc-800"
                        >
                            {t("ctl.change")}
                        </button>
                    </li>
                ))}
            </ul>
            {capturing && <p role="status" className="text-blue-300">{t("ctl.pressKey", { reserved: t("ctl.escReserved") })}</p>}

            <div aria-label={t("ctl.byte")} className="flex items-center gap-1">
                {BUTTONS.map((button, bit) => (
                    <span
                        key={button}
                        data-testid="button-bit"
                        data-button={button}
                        data-lit={((byte >> bit) & 1) === 1}
                        title={t(LABEL[button])}
                        className={`h-5 w-5 rounded border border-zinc-700 ${((byte >> bit) & 1) === 1 ? "bg-blue-500" : "bg-zinc-900"}`}
                    />
                ))}
                <span className="ml-2 font-mono text-zinc-400">{hex2(byte)}</span>
            </div>
        </div>
    );
}

export default ControllerTab;
