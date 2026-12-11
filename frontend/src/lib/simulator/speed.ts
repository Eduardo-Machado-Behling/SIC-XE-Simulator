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

/** The most instructions one lean request asks for (see isLean). */
export const MAX_BATCH_LEAN = 20_000;

/** Above this many instructions a second a continuous run asks for lean batches: the screen cannot show more. */
const LEAN_ABOVE = 60;

export function isLean(speed: Speed): boolean {
    return speed === "max" || speed > LEAN_ABOVE;
}

/** The cap on instructions per request at this speed. */
export function maxBatch(speed: Speed): number {
    return isLean(speed) ? MAX_BATCH_LEAN : MAX_BATCH;
}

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
 * The whole part is the count (at most `cap`) and the fraction is the new carry. MAX always
 * asks for a full batch.
 */
export function stepsDue(
    speed: Speed,
    elapsedMs: number,
    carry: number,
    cap: number = MAX_BATCH,
): { count: number; carry: number } {
    if (speed === "max") return { count: cap, carry: 0 };
    const total = carry + (speed * Math.max(0, elapsedMs)) / 1000;
    const whole = Math.floor(total);
    return { count: Math.min(cap, whole), carry: total - whole };
}

// The speed is kept per project, in this browser only, like the timer base: FAuLLty starts at MAX.
const speedKey = (projectId: string) => `sicxe.speed.${projectId}`;

export function readSpeed(projectId: string): Speed {
    try {
        const raw = localStorage.getItem(speedKey(projectId));
        if (raw === "max") return "max";
        if (raw === null || !/^\d{1,5}$/.test(raw)) return DEFAULT_SPEED;
        const value = Number(raw);
        return value >= MIN_SPEED && value <= TOP_SPEED ? value : DEFAULT_SPEED;
    } catch {
        return DEFAULT_SPEED;
    }
}

export function writeSpeed(projectId: string, speed: Speed): void {
    try {
        localStorage.setItem(speedKey(projectId), String(speed));
    } catch {
        // Private windows and blocked storage: the speed lasts until the page closes.
    }
}
