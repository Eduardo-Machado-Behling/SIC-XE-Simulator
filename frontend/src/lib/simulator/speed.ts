// The speed of a continuous run, in instructions per second, and how many instructions each
// animation frame owes at that speed.

/** Instructions per second, 1 to 10000, or "max" (no waiting). */
export type Speed = number | "max";

export const SPEED_PRESETS: readonly Speed[] = [1, 10, 100, 5000, 10000, "max"];
export const DEFAULT_SPEED: Speed = 100;

const MIN_SPEED = 1;
const TOP_SPEED = 10000;

/** The slider's last notch, which is MAX. */
export const MAX_POSITION = 101;

/** The most instructions one request asks for. */
export const MAX_BATCH = 1000;

/** One Continue pauses by itself after this many instructions. */
export const AUTO_PAUSE_AFTER = 1_000_000;

// The slider is logarithmic: positions 0..100 cover 1..10000.
const POSITIONS = 100;
const DECADES = 4;

export function speedToPosition(speed: Speed): number {
    if (speed === "max") return MAX_POSITION;
    return Math.round((Math.log10(speed) / DECADES) * POSITIONS);
}

export function positionToSpeed(position: number): Speed {
    if (position >= MAX_POSITION) return "max";
    const speed = Math.round(10 ** ((position / POSITIONS) * DECADES));
    return Math.max(MIN_SPEED, Math.min(TOP_SPEED, speed));
}

/**
 * Reads what the user typed in the speed field: "max" in any case, or a whole number clamped to
 * 1..10000. Anything else gives back `previous`.
 */
export function parseSpeed(text: string, previous: Speed): Speed {
    const raw = text.trim().toLowerCase();
    if (raw === "max") return "max";
    if (!/^[+-]?\d+$/.test(raw)) return previous;
    const value = Number.parseInt(raw, 10);
    return Math.max(MIN_SPEED, Math.min(TOP_SPEED, value));
}

/**
 * The instructions one frame owes: `speed` x `elapsedMs`, plus the `carry` of the earlier frames.
 * The whole part is the count (at most MAX_BATCH) and the fraction is the new carry. MAX always
 * asks for a full batch.
 */
export function stepsDue(speed: Speed, elapsedMs: number, carry: number): { count: number; carry: number } {
    if (speed === "max") return { count: MAX_BATCH, carry: 0 };
    const total = carry + (speed * Math.max(0, elapsedMs)) / 1000;
    const whole = Math.floor(total);
    return { count: Math.min(MAX_BATCH, whole), carry: total - whole };
}
