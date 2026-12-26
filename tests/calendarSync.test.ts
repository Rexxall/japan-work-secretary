import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildCalendarSyncFingerprint,
    buildCalendarSyncStateKey,
    collectCalendarSyncShifts,
    findCalendarSyncOrphans,
    planCalendarSync
} from '../src/calendarSyncPlanner';
import { JapanWorkSecretaryData, RecurringShift, Shift, buildRecurringInstanceId } from '../src/data';
import { MacCalendarSync, normalizeCalendarDeleteAction, normalizeCalendarSyncAction } from '../src/macCalendarSync';

// Tests never reach the Calendar app: each one gives its own service a stand-in for the script.
Object.assign(MacCalendarSync.prototype, { executeAppleScript: () => Promise.reject(new Error('No Calendar in tests.')) });

function shift(overrides: Partial<Shift> = {}): Shift {
    return {
        id: 'shift-1',
        date: '2026-09-04',
        startTime: '16:00',
        endTime: '20:00',
        storeName: 'Store B',
        calculatedHours: 4,
        calculatedWage: 6050,
        ...overrides
    };
}

function data(overrides: Partial<JapanWorkSecretaryData> = {}): JapanWorkSecretaryData {
    return {
        shifts: [],
        recurringShifts: [],
        shiftTemplates: [],
        exchangeRates: {},
        calendarSyncState: {},
        lastSyncTime: null,
        lastSyncAttemptTime: null,
        ...overrides
    };
}

function recurringFactory(date: string, rule: RecurringShift): Shift {
    return shift({
        id: buildRecurringInstanceId(rule.id, date),
        date,
        startTime: rule.startTime,
        endTime: rule.endTime,
        storeName: rule.storeName
    });
}

test('fingerprint tracks Calendar fields but ignores wage bookkeeping', () => {
    const original = shift();
    const fingerprint = buildCalendarSyncFingerprint(original, 'Arubaito');

    assert.equal(
        buildCalendarSyncFingerprint({ ...original, calculatedWage: 9999, isSynced: false }, 'Arubaito'),
        fingerprint
    );
    assert.notEqual(buildCalendarSyncFingerprint({ ...original, endTime: '21:00' }, 'Arubaito'), fingerprint);
    assert.notEqual(buildCalendarSyncFingerprint(original, 'Second Calendar'), fingerprint);
});

test('smart plan skips matching fingerprints and queues new or changed shifts', () => {
    const unchanged = shift({ id: 'unchanged' });
    const changed = shift({ id: 'changed', endTime: '21:00' });
    const newShift = shift({ id: 'new' });
    const calendarName = 'Arubaito';
    const state = {
        [buildCalendarSyncStateKey('unchanged', calendarName)]: {
            fingerprint: buildCalendarSyncFingerprint(unchanged, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z',
            calendarName
        },
        [buildCalendarSyncStateKey('changed', calendarName)]: {
            fingerprint: buildCalendarSyncFingerprint({ ...changed, endTime: '20:00' }, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z',
            calendarName
        }
    };

    const plan = planCalendarSync([unchanged, changed, newShift], state, calendarName, false);
    assert.deepEqual(plan.skipped.map(item => item.shift.id), ['unchanged']);
    assert.deepEqual(plan.toSync.map(item => item.shift.id), ['changed', 'new']);
});

test('legacy isSynced without a fingerprint is reconciled once', () => {
    const legacy = shift({ isSynced: true });
    const plan = planCalendarSync([legacy], {}, 'Arubaito', false);
    assert.equal(plan.toSync.length, 1);
    assert.equal(plan.skipped.length, 0);
});

test('legacy unscoped fingerprints remain readable for one-time metadata migration', () => {
    const item = shift();
    const calendarName = 'Arubaito';
    const state = {
        [item.id]: {
            fingerprint: buildCalendarSyncFingerprint(item, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z'
        }
    };

    const plan = planCalendarSync([item], state, calendarName, false);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.toSync.length, 0);
});

test('Friday 16:00-20:00 to 16:00-21:00 is detected as a change', () => {
    const oldShift = shift({ endTime: '20:00' });
    const updatedShift = shift({ endTime: '21:00' });
    const state = {
        [oldShift.id]: {
            fingerprint: buildCalendarSyncFingerprint(oldShift, 'Arubaito'),
            syncedAt: '2026-08-01T00:00:00.000Z'
        }
    };
    assert.equal(planCalendarSync([updatedShift], state, 'Arubaito', false).toSync.length, 1);
});

test('a failed sync record is retained but Smart retries it', () => {
    const item = shift();
    const calendarName = 'Arubaito';
    const key = buildCalendarSyncStateKey(item.id, calendarName);
    const state = {
        [key]: {
            fingerprint: buildCalendarSyncFingerprint(item, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z',
            status: 'failed' as const,
            failedAt: '2026-08-02T00:00:00.000Z',
            calendarName,
            source: 'manual' as const,
            shift: {
                id: item.id,
                date: item.date,
                startTime: item.startTime,
                endTime: item.endTime,
                storeName: item.storeName
            }
        }
    };

    assert.equal(planCalendarSync([item], state, calendarName, false).toSync.length, 1);
    assert.equal(
        findCalendarSyncOrphans([], state, calendarName, '2026-09-01', '2026-09-30', true).length,
        1
    );
});

test('range collection is inclusive and respects recurring bounds, exceptions, and manual override', () => {
    const manualAtStart = shift({ id: 'manual-start', date: '2026-09-01' });
    const manualOverride = shift({ id: 'manual-override', date: '2026-09-04' });
    const manualAtEnd = shift({ id: 'manual-end', date: '2026-09-18' });
    const outside = shift({ id: 'outside', date: '2026-09-19' });
    const rule: RecurringShift = {
        id: 'friday-rule',
        dayOfWeek: 5,
        startTime: '16:00',
        endTime: '20:00',
        storeName: 'Store B',
        startDate: '2026-09-01',
        endDate: '2026-09-30',
        exceptions: ['2026-09-11']
    };

    const collected = collectCalendarSyncShifts(
        data({
            shifts: [manualAtStart, manualOverride, manualAtEnd, outside],
            recurringShifts: [rule]
        }),
        '2026-09-01',
        '2026-09-18',
        false,
        recurringFactory
    );

    assert.deepEqual(
        collected.map(item => item.id).sort(),
        ['manual-end', 'manual-override', 'manual-start'].sort()
    );
});

test('recurring instances use stable IDs and full mode ignores matching fingerprints', () => {
    const rule: RecurringShift = {
        id: 'friday-rule',
        dayOfWeek: 5,
        startTime: '16:00',
        endTime: '21:00',
        storeName: 'Store B',
        startDate: '2026-09-01',
        endDate: '2026-09-30'
    };
    const collected = collectCalendarSyncShifts(
        data({ recurringShifts: [rule] }),
        '2026-09-18',
        '2026-09-18',
        false,
        recurringFactory
    );
    assert.equal(collected[0].id, buildRecurringInstanceId(rule.id, '2026-09-18'));

    const fingerprint = buildCalendarSyncFingerprint(collected[0], 'Arubaito');
    const plan = planCalendarSync(
        collected,
        { [collected[0].id]: { fingerprint, syncedAt: '2026-08-01T00:00:00.000Z' } },
        'Arubaito',
        true
    );
    assert.equal(plan.toSync.length, 1);
    assert.equal(plan.skipped.length, 0);
});

test('orphaned recurring instances are scoped and returned for Calendar deletion', () => {
    const recurringId = buildRecurringInstanceId('old-rule', '2026-09-11');
    const oldShift = shift({ id: recurringId, date: '2026-09-11' });
    const calendarName = 'Arubaito';
    const state = {
        [buildCalendarSyncStateKey(recurringId, calendarName)]: {
            fingerprint: buildCalendarSyncFingerprint(oldShift, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z',
            calendarName,
            source: 'recurring' as const,
            shift: {
                id: oldShift.id,
                date: oldShift.date,
                startTime: oldShift.startTime,
                endTime: oldShift.endTime,
                storeName: oldShift.storeName
            }
        }
    };

    assert.equal(
        findCalendarSyncOrphans([], state, calendarName, '2026-09-01', '2026-09-30', false).length,
        1
    );
    assert.equal(
        findCalendarSyncOrphans([], state, calendarName, '2026-10-01', '2026-10-31', false).length,
        0
    );
});

test('calendar-scoped state does not classify a desired shift as an orphan', () => {
    const calendarName = 'Arubaito';
    const desired = shift({ id: 'still-scheduled' });
    const state = {
        [buildCalendarSyncStateKey(desired.id, calendarName)]: {
            fingerprint: buildCalendarSyncFingerprint(desired, calendarName),
            syncedAt: '2026-08-01T00:00:00.000Z',
            calendarName,
            source: 'manual' as const,
            shift: {
                id: desired.id,
                date: desired.date,
                startTime: desired.startTime,
                endTime: desired.endTime,
                storeName: desired.storeName
            }
        }
    };

    assert.equal(
        findCalendarSyncOrphans([desired], state, calendarName, '2026-09-01', '2026-09-30', true).length,
        0
    );
});

test('Calendar result values map to created and updated', () => {
    assert.equal(normalizeCalendarSyncAction('Synced'), 'created');
    assert.equal(normalizeCalendarSyncAction('Created'), 'created');
    assert.equal(normalizeCalendarSyncAction('Updated'), 'updated');
    assert.throws(() => normalizeCalendarSyncAction('Unknown'), /Unexpected Calendar sync result/);
    assert.equal(normalizeCalendarDeleteAction('Deleted'), 'deleted');
    assert.equal(normalizeCalendarDeleteAction('Not found'), 'not-found');
    assert.equal(normalizeCalendarDeleteAction('Kept'), 'kept');
});

test('Calendar deletion targets only the plugin event marker', async () => {
    const service = new MacCalendarSync('Arubaito') as any;
    let capturedScript = '';
    let capturedArgs: string[] = [];
    service.executeAppleScript = async (script: string, args: string[]) => {
        capturedScript = script;
        capturedArgs = args;
        return 'Deleted';
    };

    assert.equal(await service.deleteShift(shift()), 'deleted');
    assert.deepEqual(capturedArgs, ['Arubaito', 'JWS_SHIFT_ID:shift-1']);
    assert.match(capturedScript, /description is eventMarker/);
    assert.doesNotMatch(capturedScript, /dayEvents|theSummary/);
    // Only an event that holds nothing but the marker is deleted; one with notes is reported.
    assert.equal((capturedScript.match(/^\s*delete /gm) ?? []).length, 1);
    assert.match(capturedScript, /delete item eventIndex of markedEvents/);
    assert.match(capturedScript, /my notedEvent\(targetCalendar, eventMarker\) is not missing value then return "Kept"/);
});

test('batch sync continues after an item fails and returns accurate counts', async () => {
    const service = new MacCalendarSync('Arubaito');
    const actions = new Map<string, 'created' | 'updated' | Error>([
        ['created', 'created'],
        ['failed', new Error('boom')],
        ['updated', 'updated']
    ]);
    service.syncShift = async (item: Shift) => {
        const action = actions.get(item.id);
        if (action instanceof Error) throw action;
        if (!action) throw new Error('missing action');
        return action;
    };

    const result = await service.syncMultipleShifts([
        shift({ id: 'created' }),
        shift({ id: 'failed' }),
        shift({ id: 'updated' })
    ]);

    assert.deepEqual(
        { created: result.created, updated: result.updated, failed: result.failed },
        { created: 1, updated: 1, failed: 1 }
    );
    assert.equal(result.items.length, 3);
});

test('fingerprint ignores the default title prefix but changes with a custom one', () => {
    const base: Shift = { id: 'p1', date: '2026-10-01', startTime: '10:00', endTime: '14:00', storeName: 'Store A', calculatedWage: 0, calculatedHours: 4 };
    const legacy = buildCalendarSyncFingerprint(base, 'Work');
    assert.equal(buildCalendarSyncFingerprint(base, 'Work', '打工'), legacy);
    assert.notEqual(buildCalendarSyncFingerprint(base, 'Work', 'シフト'), legacy);
});

test('sync leaves unrelated events alone, even at the same time or with a longer marker', async () => {
    const service = new MacCalendarSync('Work') as any;
    let capturedScript = '';
    let capturedArgs: string[] = [];
    service.executeAppleScript = async (script: string, args: string[]) => {
        capturedScript = script;
        capturedArgs = args;
        return 'Created';
    };
    await service.syncShift(shift({ id: 'abc' }));
    assert.equal(capturedArgs[13], 'JWS_SHIFT_ID:abc');
    assert.match(capturedScript, /whose description is eventMarker/);
    assert.doesNotMatch(capturedScript, /dayEvents|summary of anEvent/);
    // An event with the user's notes is found by its marker line, and the notes are never overwritten.
    assert.match(capturedScript, /paragraphs of \(description of anEvent as text\)\) contains eventMarker/);
    assert.equal((capturedScript.match(/set description of/g) ?? []).length, 1);
    assert.match(capturedScript, /set description of targetEvent to my replaceLine\(description of targetEvent as text, replacedMarker, eventMarker\)/);
    // An error looking up a marker must not be mistaken for a missing event.
    assert.doesNotMatch(capturedScript, /\btry\s+set markedEvents/);
});

test('calendar dates start on day one before changing month or year, including the end of a night shift', async () => {
    const service = new MacCalendarSync('Work') as any;
    let script = '';
    let fields: string[] = [];
    service.executeAppleScript = async (s: string, args: string[]) => {
        script = s;
        fields = args;
        return 'Created';
    };
    await service.syncShift(shift({ date: '2027-01-31', startTime: '21:00', endTime: '02:00' }));
    assert.deepEqual(fields.slice(3, 13), ['2027', '1', '31', '21', '0', '2027', '2', '1', '2', '0']);
    for (const name of ['startDate', 'endDate']) {
        const reset = script.indexOf('set day of ' + name + ' to 1');
        assert.ok(reset > script.indexOf('set ' + name + ' to (current date)') && reset < script.indexOf('set year of ' + name));
        assert.ok(reset < script.indexOf('set month of ' + name));
    }
});

test('a manual shift ending at midnight replaces its weekly instance across New Year', () => {
    const date = '2026-12-31';
    const manual = shift({ id: 'manual', date, startTime: '20:00', endTime: '24:00' });
    const weekly: RecurringShift = { id: 'week', dayOfWeek: 4, startTime: '20:00', endTime: '00:00', storeName: manual.storeName };
    const different = { ...weekly, id: 'second-store', storeName: 'Store C' };
    for (const all of [false, true]) {
        const result = collectCalendarSyncShifts(data({ shifts: [manual], recurringShifts: [weekly, different] }), date, '2027-01-01', all, recurringFactory);
        assert.deepEqual(result.map(s => s.id).sort(), ['manual', buildRecurringInstanceId(different.id, date)].sort());
    }
});

test('a sample cannot hide a real weekly shift and equivalent weekly rules produce only one event', () => {
    const date = '2026-12-31';
    const sample = shift({ date, isSample: true });
    const weekly: RecurringShift = { id: 'week', dayOfWeek: 4, startTime: sample.startTime, endTime: sample.endTime, storeName: sample.storeName };
    const collect = (shifts: Shift[], recurringShifts: RecurringShift[]) =>
        collectCalendarSyncShifts(data({ shifts, recurringShifts }), date, date, false, recurringFactory).map(s => s.id);
    const expected = [buildRecurringInstanceId(weekly.id, date)];
    assert.deepEqual(collect([sample], [weekly]), expected);
    assert.deepEqual(collect([], [weekly, { ...weekly, id: 'copy' }]), expected);
});

test('an event of a later month goes when its weekly rule no longer has that day, and stays otherwise', () => {
    const calendarName = 'Work';
    const rule: RecurringShift = { id: 'week', dayOfWeek: 4, startTime: '16:00', endTime: '20:00', storeName: 'Store B' };
    const state = Object.fromEntries(['2026-07-02', '2027-07-01'].map(date => {
        const s = shift({ id: buildRecurringInstanceId(rule.id, date), date });
        return [buildCalendarSyncStateKey(s.id, calendarName), { fingerprint: 'x', syncedAt: 'x', calendarName, source: 'recurring' as const, shift: s }];
    }));
    const orphans = (rules: RecurringShift[], all = true) => findCalendarSyncOrphans([], state, calendarName, '2026-12-01', '2027-03-31', all, rules).map(o => o.shift.date);
    assert.deepEqual(orphans([rule]), []);
    assert.deepEqual(orphans([]), ['2027-07-01'], 'past events stay');
    assert.deepEqual(orphans([{ ...rule, exceptions: ['2027-07-01'] }]), ['2027-07-01']);
    assert.deepEqual(orphans([{ ...rule, dayOfWeek: 5 }]), ['2027-07-01']);
    assert.deepEqual(orphans([], false), [], 'a range sync keeps to its dates');
});
