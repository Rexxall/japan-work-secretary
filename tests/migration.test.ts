// Data saved by 1.1.x (the shape of a real file, every value made up) loads without loss.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INCOME_ALERTS, countOutdatedAlerts, migrateIncomeAlerts, replaceOutdatedAlerts } from '../src/incomeAlerts';
import { calendarSyncFromSaved, getStoreColorClass, getStoreWageBand, normalizeStoreConfigs, shiftFormProblem, shiftForFields, timeForField, timesFromFields } from '../src/data';
import { readFileSync } from 'node:fs';

test('1.1.x on/off switches become the three income alerts, keeping which were on', () => {
    const alerts = migrateIncomeAlerts({ taxWall88k: true, taxWall103k: false, taxWall130k: true });
    assert.deepEqual(alerts.map(a => [a.amount, a.period, a.enabled]), [[88000, 'monthly', true], [1030000, 'annual', false], [1300000, 'annual', true]]);
});

test('alerts saved by a newer version are kept as they are', () => {
    const alerts = migrateIncomeAlerts({ incomeAlerts: [{ label: 'Mine', amount: 500000, period: 'annual', enabled: true }], taxWall88k: false });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].label, 'Mine');
});

test('1.1.x stores with a dated raise keep the old rate before the date and the new one after', () => {
    const legacyStore = {
        id: 'store-1', name: 'Cafe Test', aliases: ['Cafe Test', 'カフェ', 'CT'], shortName: 'CT', colorClass: 'store-0',
        baseWage: 1460, morningWage: 1600, eveningWage: 1530, nightWage: 1825, holidayBonus: 50, commutingAllowance: 0,
        effectiveFrom: '2026-05-21',
        wageBands: [
            { effectiveFrom: '0000-01-01', baseWage: 1370, morningWage: 1510, eveningWage: 1440, nightWage: 1720, holidayBonus: 50, commutingAllowance: 0 },
            { effectiveFrom: '2026-05-21', baseWage: 1460, morningWage: 1600, eveningWage: 1530, nightWage: 1825, holidayBonus: 50, commutingAllowance: 0 }
        ]
    };
    const settings = { baseWage: 1, morningWage: 1, eveningWage: 1, nightWage: 1, holidayBonus: 0, commutingAllowance: 0, storeConfigs: normalizeStoreConfigs([legacyStore]) };
    assert.equal(getStoreWageBand(settings, 'カフェ', '2026-05-20').baseWage, 1370);
    assert.equal(getStoreWageBand(settings, 'CT', '2026-05-21').baseWage, 1460);
    assert.equal(settings.storeConfigs[0].aliases.length, 3);
});

test('an alert list the user emptied stays empty', () => {
    assert.deepEqual(migrateIncomeAlerts({ incomeAlerts: [] }), []);
    assert.equal(migrateIncomeAlerts({}).length, 3);
});

test('a new install gets the 2026 lines, all off', () => {
    const alerts = migrateIncomeAlerts({});
    assert.deepEqual(alerts.map(a => [a.amount, a.period, a.enabled]), [[1500000, 'annual', false], [1590000, 'annual', false], [1780000, 'annual', false]]);
    assert.equal(countOutdatedAlerts(alerts), 0);
});

test('saved old defaults load unchanged, and only the button replaces them', () => {
    const saved = [
        { label: 'Monthly income alert', amount: 88000, period: 'monthly' as const, enabled: true },
        { label: 'Annual income alert 1', amount: 1030000, period: 'annual' as const, enabled: false },
        { label: '年收入提醒 2', amount: 1300000, period: 'annual' as const, enabled: true }
    ];
    const loaded = migrateIncomeAlerts({ incomeAlerts: saved.map(a => ({ ...a })) });
    assert.deepEqual(loaded, saved);
    assert.equal(countOutdatedAlerts(loaded), 3);
    const replaced = replaceOutdatedAlerts(loaded);
    assert.deepEqual(replaced.map(a => [a.amount, a.enabled]), [[1590000, false], [1780000, false], [1500000, true]]);
    assert.equal(replaced[2].label, DEFAULT_INCOME_ALERTS[0].label);
    assert.equal(countOutdatedAlerts(replaced), 0);
});

test('alerts the user renamed or re-priced are not offered for replacement and stay put', () => {
    const saved = [
        { label: 'Dad 103', amount: 1030000, period: 'annual' as const, enabled: true },
        { label: 'Annual income alert 2', amount: 1250000, period: 'annual' as const, enabled: true },
        { label: 'Own income tax', amount: 1780000, period: 'annual' as const, enabled: true },
        { label: 'Annual income alert 1', amount: 1030000, period: 'annual' as const, enabled: true }
    ];
    assert.equal(countOutdatedAlerts(saved), 1);
    const replaced = replaceOutdatedAlerts(saved);
    assert.deepEqual(replaced.slice(0, 3), saved.slice(0, 3));
    // 1.78M is already there, so only the parent's line is added.
    assert.deepEqual(replaced.slice(3).map(a => [a.amount, a.enabled]), [[1590000, true]]);
});

test('1.1.x switches keep the amounts they stood for', () => {
    const alerts = migrateIncomeAlerts({ taxWall103k: true });
    assert.deepEqual(alerts.map(a => [a.amount, a.enabled]), [[88000, false], [1030000, true], [1300000, false]]);
    assert.equal(countOutdatedAlerts(alerts), 3);
});

test('macOS Calendar sync: on for people who already used the plugin, off for a new install, and the saved choice wins', () => {
    assert.equal(calendarSyncFromSaved(null), false);
    assert.equal(calendarSyncFromSaved(undefined), false);
    assert.equal(calendarSyncFromSaved({ calendarName: 'Work' }), true, 'settings saved before the switch existed keep syncing');
    assert.equal(calendarSyncFromSaved({ syncToCalendar: false }), false);
    assert.equal(calendarSyncFromSaved({ syncToCalendar: true }), true);
});

test('every automatic Calendar write goes through the switch', () => {
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    const main = readFileSync('src/main.ts', 'utf8');
    assert.doesNotMatch(dashboard, /^\s*if \(Platform\.isMacOS\)/m, 'no Calendar write is decided by the platform alone');
    assert.equal((dashboard.match(/this\.plugin\.calendarSyncOn\(\)/g) ?? []).length >= 4, true);
    const addShifts = main.slice(main.indexOf('const newlyAddedShifts'), main.indexOf('async parseShiftSelection'));
    assert.match(addShifts, /if \(!this\.calendarSyncOn\(\)\) return;/);
    assert.match(main, /calendarSyncOn\(\): boolean \{\s*return Platform\.isMacOS && this\.settings\.syncToCalendar === true;/);
});

test('times a time field cannot show are shown as the next-morning time; a form without a date or time is not saved', () => {
    assert.equal(timeForField('24:00'), '00:00');
    assert.equal(timeForField('25:30'), '01:30');
    assert.equal(timeForField('09:15'), '09:15');
    assert.equal(shiftFormProblem('', '17:00', '22:00'), 'date');
    assert.equal(shiftFormProblem('2026-12-15', '22:00', ''), 'time');
    assert.equal(shiftFormProblem('2026-12-15', '22:00', '00:00'), null);
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.equal((dashboard.match(/const missing = shiftFormProblem\(/g) ?? []).length, 3, 'the add and edit dialogs and the records page check');
});

test('on a long-vacation day the time card answers with the 8-hour day, unless the week is over 28 h', () => {
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.match(dashboard, /const dayLimited = vacationDay && !over && \(dayHours > 8 \|\| 8 - dayHours <= result\.remainingHours\);/);
    assert.match(dashboard, /const shiftsForCheck = rawShifts\.flatMap\(splitByDay\);/, 'night shifts count on the day each part was worked');
    assert.match(dashboard, /const dayHours = workedHours\(shiftsForCheck\.filter\(s => s\.date === selected\)\)/);
});

test('the shift form shows what it saves: a 24:00 start is the next morning, and 00:00–00:00 is the whole day', () => {
    assert.deepEqual(shiftForFields('2026-12-19', '24:00', '08:00'), { date: '2026-12-20', start: '00:00', end: '08:00' });
    assert.deepEqual(shiftForFields('2026-12-31', '24:00', '06:00'), { date: '2027-01-01', start: '00:00', end: '06:00' });
    assert.deepEqual(shiftForFields('2026-12-12', '22:00', '25:00'), { date: '2026-12-12', start: '22:00', end: '01:00' });
    assert.deepEqual(shiftForFields('2026-12-12', '00:00', '24:00'), { date: '2026-12-12', start: '00:00', end: '00:00' });
    assert.deepEqual(timesFromFields('00:00', '00:00'), { start: '00:00', end: '24:00' });
    assert.deepEqual(timesFromFields('00:00', '06:00'), { start: '00:00', end: '06:00' }, 'the same morning can be typed in');
    assert.deepEqual(timesFromFields('02:00', '06:00'), { start: '02:00', end: '06:00' }, 'no 25:00 or 26:00 comes back');
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.doesNotMatch(dashboard, /savedTime/);
    assert.match(dashboard, /const times = timesFromFields\(startInput\.value, endInput\.value\);\n            const res = calculator\.calculateShiftWage\(this\.date, times\.start, times\.end/, 'the quick-add preview counts what will be saved');
    assert.match(dashboard, /startTime: times\.start, endTime: times\.end/, 'and checks the 7 days with it');
});

test('editing a saved midnight shift preserves zero hours and full days', () => {
    const saved = { date: '2026-12-12', startTime: '00:00', endTime: '00:00' };
    for (const endTime of ['00:00', '24:00']) {
        const shift = { ...saved, endTime };
        const shown = shiftForFields(shift.date, shift.startTime, shift.endTime);
        assert.deepEqual(timesFromFields(shown.start, shown.end, shift), { start: '00:00', end: endTime });
    }
    assert.deepEqual(timesFromFields('00:00', '06:00', saved), { start: '00:00', end: '06:00' });
    assert.deepEqual(timesFromFields('00:00', '00:00', { ...saved, startTime: '20:00' }), { start: '00:00', end: '24:00' });
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.equal(dashboard.match(/timesFromFields\(startInput\.value, endInput\.value, this\.shift\)/g)?.length, 2, 'preview and save both use the original shift');
});

test('editing a saved 24:00–24:00 shift preserves zero hours', () => {
    const saved = { date: '2026-12-12', startTime: '24:00', endTime: '24:00' };
    const shown = shiftForFields(saved.date, saved.startTime, saved.endTime);
    assert.deepEqual(shown, { date: '2026-12-13', start: '00:00', end: '00:00' });
    assert.deepEqual(timesFromFields(shown.start, shown.end, saved), { start: '00:00', end: '00:00' });
});

test('the records page does not add a shift with an emptied date or time', () => {
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    const add = dashboard.slice(dashboard.indexOf("tr('Add to records', '加入记录')"), dashboard.indexOf("tr('Add to records', '加入记录')") + 700);
    assert.match(add, /const missing = shiftFormProblem\(dateInput\.value, startInput\.value, endInput\.value\);/);
});

// 2026-12-11 patch rule: no pay recorded wrong, nothing sent unsaid
test('a shift at a removed store keeps its saved pay when edited or marked paid leave', () => {
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.match(dashboard, /const keepsPay = !knowsStore\(this\.plugin\.settings, storeSelect\.value\) && this\.shift\.calculatedWage > 0;/);
    assert.match(dashboard, /if \(!keepsPay\) \{\n                const calculator = new WageCalculator/);
    assert.match(dashboard, /if \(!knowsStore\(this\.plugin\.settings, shift\.storeName\) && shift\.calculatedWage > 0\) \{\n                                new Notice/);
});

test('settings say the roster names go to the AI service with the roster', () => {
    const settings = readFileSync('src/settings.ts', 'utf8');
    assert.match(settings, /with your names on the roster \(below\) so it can find your rows/);
    assert.match(settings, /They are sent to the AI service with the roster\./);
});

test('weekly shifts saved by 1.9.2 past midnight are read like one-off shifts', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    assert.match(main, /for \(const rs of this\.shiftData\.recurringShifts \?\? \[\]\) \{\n            const read = normalizeOvernight/);
});

// 2026-12-11 final review
test('weekly overtime keys by ISO week-year; pay months take their own length; 7-day checks split night shifts from the day before', () => {
    const dashboard = readFileSync('src/dashboardView.ts', 'utf8');
    assert.match(dashboard, /const weekKey = moment\(date\)\.format\('GGGG-WW'\);/);
    assert.match(dashboard, /const before = this\.getPeriodForDate\(start\.clone\(\)\.subtract\(1, 'day'\)\);/);
    assert.match(dashboard, /const next = this\.getWorkMonthPeriod\(current\.end\.clone\(\)\.add\(1, 'day'\)\);/);
    assert.equal((dashboard.match(/subtract\(7, 'days'\), this\.selectedDate\.clone\(\)\.add\(6, 'days'\)\);\n        const shiftsForCheck = rawShifts\.flatMap\(splitByDay\);/g) ?? []).length, 2);
    assert.match(dashboard, /this\.getShifts\(anchor\.clone\(\)\.subtract\(7, 'days'\), anchor\.clone\(\)\.add\(7, 'days'\)\)\.flatMap\(splitByDay\);/);
    assert.match(dashboard, /\} else if \(vacationDay && dayTotal > 8\) \{/, 'the 8-hour check counts the whole day');
    assert.match(dashboard, /const real = shifts\.filter\(shift => !shift\.isSample\);\n            await this\.plugin\.savePayNote\(real, [^\n]*this\.calculateTotal\(r\.start, r\.end, shift => !shift\.isSample\)\);/);
    const main = readFileSync('src/main.ts', 'utf8');
    assert.match(main, /displayName: storeNameResolver\(this\.settings, \[\.\.\.this\.shiftData\.shifts, \.\.\.shifts\]\),/);
});

test('a store saved without wage bands keeps its own rates', () => {
    const own = { baseWage: 1600, morningWage: 1700, eveningWage: 1650, nightWage: 2000, holidayBonus: 30, commutingAllowance: 400 };
    const [store] = normalizeStoreConfigs([{ id: 'x', name: 'Store X', aliases: [], ...own }]);
    assert.deepEqual(store.wageBands, [{ effectiveFrom: '0000-01-01', ...own }]);
    assert.equal(store.baseWage, 1600);
    // Nothing saved at all still starts on the defaults.
    assert.equal(normalizeStoreConfigs([{ id: 'y', name: 'Store Y' } as never])[0].baseWage, 1200);
});

test('stores saved with a colour that no longer exists each get one of their own', () => {
    const store = (id: string, colorClass: string) => ({ ...normalizeStoreConfigs()[0], id, name: id, aliases: [id], colorClass });
    const settings = { storeConfigs: [store('a', 'store-old1'), store('b', 'store-old2'), store('c', 'store-0')] } as unknown as Parameters<typeof getStoreColorClass>[0];
    assert.deepEqual(['a', 'b', 'c'].map(name => getStoreColorClass(settings, name)), ['store-1', 'store-2', 'store-0']);
});
