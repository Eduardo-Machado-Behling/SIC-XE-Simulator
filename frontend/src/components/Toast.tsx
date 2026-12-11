"use client";

// A short notice at the top centre, below the top bar. It never takes focus.
export function Toast({ message }: { message: string | null }) {
    if (message === null) return null;
    return (
        <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center"
        >
            <p className="rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-100 shadow-lg ring-1 ring-zinc-700">{message}</p>
        </div>
    );
}

export default Toast;
