"use client";

import { useT } from "@/lib/i18n";

export type StatusBarProps = {
    left: string;
    activeFile: string;
    // The file the last Run assembled and loaded, or null before any Run.
    loadedFile?: string | null;
    language?: string;
    // A mode the user switched on and must know about (controller capture), or null.
    notice?: string | null;
};

export function StatusBar({ left, activeFile, loadedFile = null, language = "Assembly", notice = null }: StatusBarProps) {
    const t = useT();
    return (
        <footer className="flex h-6 shrink-0 items-center bg-blue-700 px-3 text-xs text-white">
            <span>{left}</span>
            <span className="mx-3" aria-hidden="true">|</span>
            <span>{activeFile}</span>

            <div className="flex-1" />

            {notice && (
                <>
                    <span role="status" className="rounded bg-amber-400 px-1.5 font-semibold text-zinc-950">{notice}</span>
                    <span className="mx-3" aria-hidden="true">|</span>
                </>
            )}

            <span>{loadedFile ? t("status.loaded", { file: loadedFile }) : t("status.nothingLoaded")}</span>
            <span className="mx-3" aria-hidden="true">|</span>
            <span>{language}</span>
        </footer>
    );
}

export default StatusBar;
