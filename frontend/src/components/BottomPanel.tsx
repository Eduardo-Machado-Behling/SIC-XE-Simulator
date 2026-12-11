"use client";

import { useState, type ReactNode } from "react";

import { Tabs } from "@/components/Tabs";
import { useT } from "@/lib/i18n";

export type BottomPanelProps = {
    terminal: ReactNode;
    // The console's video output; the placeholder shows until a video device provides it.
    screen?: ReactNode;
    maximized: boolean;
    // A double-click on a tab asks to maximise it, or to restore it when already maximised.
    onToggleMaximized: () => void;
    /** The selected tab changed: "terminal" or "screen". */
    onSelectedChange?: (id: string) => void;
};

// The tabs of the bottom panel: Terminal and Screen.
export function BottomPanel({ terminal, screen, maximized, onToggleMaximized, onSelectedChange }: BottomPanelProps) {
    const t = useT();
    const [selectedId, setSelectedId] = useState("terminal");
    return (
        <div data-maximized={maximized} className="h-full min-h-0 w-full">
            <Tabs
                label={t("bottom.label")}
                selectedId={selectedId}
                onSelect={(id) => { setSelectedId(id); onSelectedChange?.(id); }}
                onTabDoubleClick={(id) => {
                    setSelectedId(id);
                    onSelectedChange?.(id);
                    onToggleMaximized();
                }}
                tabs={[
                    { id: "terminal", label: t("bottom.terminal"), content: terminal },
                    {
                        id: "screen",
                        label: t("bottom.screen"),
                        // Focusable, so a click on the screen sends the keys to the Controller tools.
                        content: (
                            <div data-bottom-screen tabIndex={-1} className="h-full min-h-0 outline-none">
                                {screen ?? <p role="status" className="px-3 py-3 text-xs text-zinc-400">{t("bottom.noScreen")}</p>}
                            </div>
                        ),
                    },
                ]}
            />
        </div>
    );
}

export default BottomPanel;
