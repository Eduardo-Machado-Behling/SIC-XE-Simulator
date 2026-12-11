// The interval timer's time base (instructions per timer millisecond), per project, in this browser
// only, like the link settings. Whole numbers from 1 to 1,000,000.

export const DEFAULT_TIMER_BASE = 1;
export const MAX_TIMER_BASE = 1_000_000;

const key = (projectId: string) => `sicxe.timerbase.${projectId}`;

export function readTimerBase(projectId: string): number {
    try {
        const raw = localStorage.getItem(key(projectId));
        if (raw === null || !/^\d{1,7}$/.test(raw)) return DEFAULT_TIMER_BASE;
        const value = Number(raw);
        return value >= 1 && value <= MAX_TIMER_BASE ? value : DEFAULT_TIMER_BASE;
    } catch {
        return DEFAULT_TIMER_BASE;
    }
}

export function writeTimerBase(projectId: string, value: number): void {
    try {
        localStorage.setItem(key(projectId), String(value));
    } catch {
        // Private windows and blocked storage: the setting lasts until the page closes.
    }
}
