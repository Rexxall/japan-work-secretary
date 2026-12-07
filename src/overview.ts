import { Shift } from './data';

/** Hours as h:mm, the way a time card prints them: 7.75 → "7:45". */
export function formatHM(hours: number): string {
    const minutes = Math.round(Math.abs(hours) * 60);
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Hours in words: 7.75 → "7 h 45 m" / "7 小时 45 分". Whole hours drop the minutes. */
export function formatHMWords(hours: number, zh: boolean): string {
    const minutes = Math.round(Math.abs(hours) * 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (zh) return m === 0 ? `${h} 小时` : h === 0 ? `${m} 分钟` : `${h} 小时 ${m} 分`;
    return m === 0 ? `${h} h` : h === 0 ? `${m} min` : `${h} h ${m} m`;
}

/**
 * Pay already worked and pay still on the schedule. A shift counts as worked once its end has passed;
 * a shift past midnight ends on the next day.
 */
export function splitEarned(shifts: Shift[], today: string, now: string): { earned: number; ahead: number } {
    let earned = 0;
    let ahead = 0;
    for (const shift of shifts) {
        const wage = shift.calculatedWage || 0;
        const overnight = shift.endTime <= shift.startTime && !shift.isPaidLeave;
        const done = shift.date < today || (shift.date === today && !overnight && shift.endTime <= now);
        if (done) earned += wage;
        else ahead += wage;
    }
    return { earned, ahead };
}

export interface ShiftPattern {
    storeName: string;
    startTime: string;
    endTime: string;
    breakMinutes?: number;
    count: number;
    last: string;
}

/** The shifts this person works most, newest first among equals, for one-tap entry. Samples and paid leave are left out. */
export function recentPatterns(shifts: Shift[], limit = 4): ShiftPattern[] {
    const byKey = new Map<string, ShiftPattern>();
    for (const shift of shifts) {
        if (shift.isSample || shift.isPaidLeave) continue;
        const key = [shift.storeName, shift.startTime, shift.endTime, shift.breakMinutes ?? ''].join('|');
        const row = byKey.get(key);
        if (row) {
            row.count += 1;
            if (shift.date > row.last) row.last = shift.date;
        } else {
            byKey.set(key, { storeName: shift.storeName, startTime: shift.startTime, endTime: shift.endTime, breakMinutes: shift.breakMinutes, count: 1, last: shift.date });
        }
    }
    return [...byKey.values()]
        .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))
        .slice(0, limit);
}

/** "17:00" → "17", "17:30" → "17:30": short enough for a chip. */
export function shortTime(time: string): string {
    return time.endsWith(':00') ? String(Number(time.slice(0, 2))) : time.replace(/^0/, '');
}
