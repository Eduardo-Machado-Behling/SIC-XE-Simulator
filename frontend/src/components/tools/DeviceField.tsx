"use client";

import { useState } from "react";

import { useT } from "@/lib/i18n";
import { deviceError } from "@/lib/tools/controller";
import type { ToolContext, ToolInstance } from "@/lib/tools/registry";

const hex2 = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");

// The device number of a tool: two hex digits, unique across the project's tools, never F1 or 05.
// Shows the channel (`dd >> 4`) and says why a number cannot be used.
export function DeviceField({ tool, context, device, onDevice }: {
    tool: ToolInstance;
    context: ToolContext;
    device: number;
    onDevice: (device: number) => void;
}) {
    const t = useT();
    const [text, setText] = useState(hex2(device));
    const typedValid = /^[0-9a-f]{1,2}$/i.test(text);
    const problem = !typedValid ? "invalid" : deviceError(tool, context.tools);
    const message = problem === "invalid" ? t("ctl.deviceInvalid")
        : problem === "reserved" ? t("ctl.deviceReserved")
            : problem === "duplicate" ? t("ctl.deviceDuplicate", { device: hex2(device) }) : null;
    return (
        <>
            <label className="flex items-center gap-2">
                {t("ctl.device")}
                <input
                    type="text"
                    aria-label={t("ctl.device")}
                    value={text}
                    maxLength={2}
                    spellCheck={false}
                    aria-invalid={problem !== null}
                    onChange={(event) => {
                        setText(event.target.value);
                        if (/^[0-9a-f]{1,2}$/i.test(event.target.value)) onDevice(parseInt(event.target.value, 16));
                    }}
                    className="w-12 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-mono text-zinc-100"
                />
            </label>
            <span className="text-zinc-500">{t("ctl.channel", { channel: device >> 4 })}</span>
            {message && <p role="alert" className="basis-full text-red-300">{message}</p>}
        </>
    );
}
