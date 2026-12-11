"use client";

import Link from "next/link";
import { ChevronLeft, Eraser, FastForward, Pause, Play, RotateCcw, Search, StepBack, StepForward } from "lucide-react";

import { LanguageSwitch, useT } from "@/lib/i18n";

// ============================================================
// Types
// ============================================================

export type TopBarProps = {
    title: string;
    /** "Run", or "Run · 3 files" when files are switched on for linking. */
    runLabel?: string;
    /** The load address as typed (hexadecimal); `loadAddressInvalid` disables Run. */
    loadAddress?: string;
    loadAddressInvalid?: boolean;
    onLoadAddressChange?: (text: string) => void;
    /** The link variant: the loader relocates ("linker") or the linker does. */
    linkVariant?: "linker" | "linker-relocator";
    onLinkVariantChange?: (variant: "linker" | "linker-relocator") => void;
    onRun: () => void;
    onStep: () => void;
    /** Undo the last instruction; `canStepBack` is false at the start of the program and while running. */
    onStepBack?: () => void;
    canStepBack?: boolean;
    /** A continuous run is going: Step is off and the Continue button reads Pause. */
    running?: boolean;
    /** A program is loaded: Step and Continue have something to run (false before the first Run and after Clear). */
    canExecute?: boolean;
    onContinue?: () => void;
    onPause?: () => void;
    onReset: () => void;
    onClear: () => void;
    onOpenCommandPalette: () => void;
};

const GHOST = "flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400";

const DISABLED = "disabled:cursor-not-allowed disabled:text-zinc-500 disabled:hover:bg-transparent disabled:hover:text-zinc-500";

// ============================================================
// TopBar
// ============================================================

export function TopBar({
    title, runLabel, loadAddress = "0", loadAddressInvalid = false, onLoadAddressChange,
    linkVariant = "linker", onLinkVariantChange,
    onRun, onStep, onStepBack, canStepBack = false, running = false, canExecute = true, onContinue, onPause, onReset, onClear, onOpenCommandPalette,
}: TopBarProps) {
    const t = useT();
    return (
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3">
            <Link
                href="/"
                aria-label={t("top.back")}
                title={t("top.back")}
                className="flex h-7 w-7 items-center justify-center rounded text-zinc-300 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400"
            >
                <ChevronLeft size={16} aria-hidden="true" />
            </Link>
            <div className="mr-3 min-w-0 truncate text-sm font-semibold">{title}</div>

            <button
                type="button"
                onClick={onRun}
                disabled={loadAddressInvalid}
                title={t("top.runHint")}
                aria-keyshortcuts="F5"
                className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
            >
                <Play size={14} aria-hidden="true" />
                {runLabel ?? t("top.run")}
            </button>

            <span className="flex items-center gap-1 text-xs text-zinc-400">
                <span aria-hidden="true">{t("top.loadAt")}</span>
                <input
                    type="text"
                    inputMode="text"
                    spellCheck={false}
                    autoComplete="off"
                    value={loadAddress}
                    onChange={(event) => onLoadAddressChange?.(event.target.value)}
                    aria-label={t("top.loadAddress")}
                    aria-invalid={loadAddressInvalid}
                    title={t("top.loadAddressHint")}
                    className={`w-[4.5rem] rounded border bg-zinc-950 px-1.5 py-1 font-mono text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-blue-400 ${
                        loadAddressInvalid ? "border-red-500" : "border-zinc-700"
                    }`}
                />
            </span>
            <select
                value={linkVariant}
                onChange={(event) => onLinkVariantChange?.(event.target.value === "linker-relocator" ? "linker-relocator" : "linker")}
                aria-label={t("top.linkVariant")}
                title={t("top.linkVariantHint")}
                className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-1 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-blue-400"
            >
                <option value="linker">{t("top.variantLinker")}</option>
                <option value="linker-relocator">{t("top.variantRelocator")}</option>
            </select>
            {loadAddressInvalid && (
                <span role="alert" className="text-xs text-red-300">{t("top.loadAddressInvalid")}</span>
            )}

            <button type="button" onClick={onStepBack} disabled={!canStepBack} title={t("top.stepBackHint")} aria-keyshortcuts="F7" className={`${GHOST} ${DISABLED}`}>
                <StepBack size={14} aria-hidden="true" />
                {t("top.stepBack")}
            </button>

            <button type="button" onClick={onStep} disabled={running || !canExecute} title={canExecute ? t("top.stepHint") : t("top.runFirst")} aria-keyshortcuts="F10" className={`${GHOST} ${DISABLED}`}>
                <StepForward size={14} aria-hidden="true" />
                {t("top.step")}
            </button>

            <button
                type="button"
                onClick={running ? onPause : onContinue}
                disabled={!running && !canExecute}
                title={running ? t("top.pauseHint") : canExecute ? t("top.continueHint") : t("top.runFirst")}
                aria-keyshortcuts="F8"
                className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
            >
                {running ? <Pause size={14} aria-hidden="true" /> : <FastForward size={14} aria-hidden="true" />}
                {running ? t("top.pause") : t("top.continue")}
            </button>

            <button type="button" onClick={onReset} title={t("top.resetHint")} className={GHOST}>
                <RotateCcw size={14} aria-hidden="true" />
                {t("top.reset")}
            </button>

            <button type="button" onClick={onClear} title={t("top.clearHint")} className={`${GHOST} hover:bg-red-950/50 hover:text-red-200`}>
                <Eraser size={14} aria-hidden="true" />
                {t("top.clear")}
            </button>

            <div className="flex-1" />

            <button
                type="button"
                onClick={onOpenCommandPalette}
                aria-keyshortcuts="Control+Shift+P"
                className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400"
            >
                <Search size={14} aria-hidden="true" />
                <span>{t("top.commands")}</span>
                <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-sans text-zinc-300">Ctrl ⇧ P</kbd>
            </button>

            <LanguageSwitch />
        </header>
    );
}

export default TopBar;
