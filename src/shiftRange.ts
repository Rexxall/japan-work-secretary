import { moment, Moment } from './time';
import { JapanWorkSecretaryData, Shift, buildRecurringInstanceId, knowsStore } from './data';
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

            const exists = shifts.some(s =>
                s.date === dateStr &&
                s.startTime === rs.startTime &&
                s.endTime === rs.endTime &&
                s.storeName === rs.storeName
            );
            if (!exists) {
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

    return shifts.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
}
