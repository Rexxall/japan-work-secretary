import { moment, Moment } from './time';
import { sameMomentKey } from './aiParser';
import { JapanWorkSecretaryData, Shift, buildRecurringInstanceId, getStoreDisplayName, knowsStore } from './data';
import { WageCalculator } from './wageCalculator';
import type { JapanWorkSecretarySettings } from './settings';

/**
 * One-off shifts and expanded recurring shifts in a date range, with hours and pay worked out
 * by the current settings. Shared by the dashboard and the hours declaration.
 */
export function expandShiftsInRange(data: Pick<JapanWorkSecretaryData, 'shifts' | 'recurringShifts'>, settings: JapanWorkSecretarySettings, start: Moment, end: Moment): Shift[] {
    const calculator = new WageCalculator(settings);

    // Manual shifts
    const shifts = data.shifts.filter(s => {
        const m = moment(s.date);
        return m.isSameOrAfter(start, 'day') && m.isSameOrBefore(end, 'day');
    }).map(s => {
        // Re-calculate to match newest logic/settings; a store removed from settings keeps the pay it was saved with.
        if (!knowsStore(settings, s.storeName) && s.calculatedWage > 0) return { ...s };
        const res = calculator.calculateShiftWage(s.date, s.startTime, s.endTime, s.isPaidLeave, s.breakMinutes, s.storeName, s.breakConfirmed);
        return {
            ...s,
            calculatedHours: res.totalHours,
            calculatedWage: res.wageAmount
        };
    });

    // A one-off shift at the same store and times stands for the weekly one that day, however midnight is written.
    const taken = new Set(shifts.map(s => `${s.storeName}|${sameMomentKey(s)}`));

    // Expand recurring shifts
    const curr = start.clone();
    while (curr.isSameOrBefore(end, 'day')) {
        const dow = curr.day(); // 0-6
        const recurrences = data.recurringShifts.filter(rs => rs.dayOfWeek === dow);

        for (const rs of recurrences) {
            const dateStr = curr.format('YYYY-MM-DD');
            if (rs.startDate && curr.isBefore(moment(rs.startDate), 'day')) continue;
            if (rs.endDate && curr.isAfter(moment(rs.endDate), 'day')) continue;
            if (rs.exceptions && rs.exceptions.includes(dateStr)) continue;

            const key = `${rs.storeName}|${sameMomentKey({ date: dateStr, startTime: rs.startTime, endTime: rs.endTime })}`;
            if (!taken.has(key)) {
                taken.add(key);
                const res = calculator.calculateShiftWage(dateStr, rs.startTime, rs.endTime, false, undefined, rs.storeName);
                shifts.push({
                    id: buildRecurringInstanceId(rs.id, dateStr),
                    date: dateStr,
                    startTime: rs.startTime,
                    endTime: rs.endTime,
                    storeName: rs.storeName,
                    calculatedHours: res.totalHours,
                    calculatedWage: res.wageAmount
                });
            }
        }
        curr.add(1, 'day');
    }

    shifts.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    payCommutingOncePerDay(shifts, settings, calculator);
    return shifts;
}

const hasOwnPay = (shift: Shift, settings: JapanWorkSecretarySettings) => !shift.isPaidLeave && knowsStore(settings, shift.storeName);

/** The commuting allowance is per day: of several shifts at one store on one day, only the first carries it. */
export function payCommutingOncePerDay(shifts: Shift[], settings: JapanWorkSecretarySettings, calculator: WageCalculator): void {
    const byDate = new Map<string, Shift[]>();
    for (const shift of shifts) {
        const list = byDate.get(shift.date);
        if (list) list.push(shift); else byDate.set(shift.date, [shift]);
    }
    for (const list of byDate.values()) {
        if (list.length < 2) continue;
        const paid = new Set<string>();
        for (const shift of [...list].sort((a, b) => a.startTime.localeCompare(b.startTime))) {
            if (!hasOwnPay(shift, settings)) continue;
            const store = getStoreDisplayName(settings, shift.storeName);
            if (paid.has(store)) shift.calculatedWage = calculator.calculateShiftWage(shift.date, shift.startTime, shift.endTime, false, shift.breakMinutes, shift.storeName, shift.breakConfirmed, true).wageAmount;
            paid.add(store);
        }
    }
}

/** The same workplace by name or alias. A store no longer in settings is only itself. */
export function sameStore(settings: JapanWorkSecretarySettings, a: string, b: string): boolean {
    return a === b || (knowsStore(settings, a) && knowsStore(settings, b) && getStoreDisplayName(settings, a) === getStoreDisplayName(settings, b));
}

/** Whether one of these shifts already carries the day's commuting allowance at this store. */
export function commutingAlreadyPaid(shifts: Shift[], settings: JapanWorkSecretarySettings, date: string, storeName: string): boolean {
    const store = getStoreDisplayName(settings, storeName);
    return shifts.some(s => s.date === date && hasOwnPay(s, settings) && getStoreDisplayName(settings, s.storeName) === store);
}

/** Start and end in minutes on one time line, so shifts on neighbouring days can be compared. Null when a time cannot be read. */
function minuteSpan(shift: Pick<Shift, 'date' | 'startTime' | 'endTime'>): [number, number] | null {
    const minutes = (time: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(time); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
    const day = Date.parse(`${shift.date}T00:00:00Z`) / 60_000;
    const start = minutes(shift.startTime);
    let end = minutes(shift.endTime);
    if (end < start) end += 1440;
    return Number.isNaN(day + start + end) ? null : [day + start, day + end];
}

/** The shifts whose time overlaps this one, past midnight included. One that starts as the other ends does not overlap. */
export function overlappingShifts<T extends Pick<Shift, 'date' | 'startTime' | 'endTime'>>(shifts: T[], shift: Pick<Shift, 'date' | 'startTime' | 'endTime'>): T[] {
    const span = minuteSpan(shift);
    if (!span) return [];
    return shifts.filter(other => {
        const o = minuteSpan(other);
        return o !== null && o[0] < span[1] && span[0] < o[1];
    });
}

/** Saved and weekly shifts on the date and the days beside it, for checking a new shift against. */
export function shiftsAround(data: Pick<JapanWorkSecretaryData, 'shifts' | 'recurringShifts'>, settings: JapanWorkSecretarySettings, date: string): Shift[] {
    const day = moment(date, 'YYYY-MM-DD');
    return expandShiftsInRange(data, settings, day.clone().subtract(1, 'day'), day.clone().add(1, 'day'));
}
