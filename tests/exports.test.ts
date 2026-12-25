import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayNote, buildShiftsIcs, mergePayNote } from '../src/exportShifts';
import { knowsStore } from '../src/data';
import { mergeCssClasses } from '../src/noteClass';
import { parseShiftReply } from '../src/aiParser';
import { Shift } from '../src/data';

const shift = (id: string, date: string, startTime: string, endTime: string, storeName: string, hours: number, wage: number, isPaidLeave = false): Shift =>
    ({ id, date, startTime, endTime, storeName, calculatedHours: hours, calculatedWage: wage, isPaidLeave });

test('pay note lists every shift, totals by store and the overtime part', () => {
    const shifts = [
        shift('b', '2026-10-22', '17:00', '22:00', 'Store A', 4.25, 6000),
        shift('a', '2026-10-21', '09:00', '13:00', 'Cafe | Two', 4, 5000),
        shift('c', '2026-10-23', '00:00', '00:00', 'Store A', 0, 8000, true)
    ];
    const note = buildPayNote(shifts, '2026-10-21', '2026-11-20', 19500, new Date('2026-11-21T00:00:00Z'));
    assert.match(note, /^---\ntype: japan-work-pay-summary/);
    assert.match(note, /estimated_pay: 19500/);
    assert.match(note, /8\.25 h over 2 shifts/);
    assert.match(note, /including ¥500 overtime/);
    assert.match(note, /Cafe \\\| Two/);
    assert.ok(note.indexOf('2026-10-21') < note.indexOf('| 2026-10-22'));
    assert.match(note, /Paid leave/);
});

test('pay note for an empty period says so', () => {
    const note = buildPayNote([], '2026-10-21', '2026-11-20', 0, new Date());
    assert.match(note, /No shifts in this period/);
    assert.doesNotMatch(note, /## By store/);
});

test('ics: Japan time zone, overnight shifts end the next day, paid leave skipped, stable UID', () => {
    const ics = buildShiftsIcs([
        shift('n1', '2026-12-31', '22:00', '02:00', 'Night, Store', 4, 7000),
        shift('p1', '2027-01-02', '00:00', '00:00', 'Store A', 0, 8000, true)
    ], '打工', new Date('2026-12-01T00:00:00Z'));
    assert.match(ics, /DTSTART;TZID=Asia\/Tokyo:20261231T220000/);
    assert.match(ics, /DTEND;TZID=Asia\/Tokyo:20270101T020000/);
    assert.match(ics, /UID:jws-n1/);
    assert.match(ics, /SUMMARY:打工: Night\\, Store/);
    assert.doesNotMatch(ics, /jws-p1/);
    assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('AI reply: malformed rows are dropped, times padded, stores normalized', () => {
    const reply = '```json\n[{"date":"2026-11-03","startTime":"9:00","endTime":"13:30","storeName":"A"},{"date":"11/04","startTime":"10:00","endTime":"12:00"},"x"]\n```';
    const drafts = parseShiftReply(reply, name => (name === 'A' ? 'Store A' : name));
    assert.deepEqual(drafts, [{ date: '2026-11-03', startTime: '09:00', endTime: '13:30', storeName: 'Store A' }]);
    assert.throws(() => parseShiftReply('{"date":"2026-11-03"}', n => n));
});

test('pay note carries the note classes, and none by default', () => {
    assert.match(buildPayNote([], '2026-10-21', '2026-11-20', 0, new Date(), ['wide', 'pay-note']), /\ncssclasses: \["wide","pay-note"\]\n---/);
    assert.doesNotMatch(buildPayNote([], '2026-10-21', '2026-11-20', 0, new Date()), /cssclasses/);
});

test('note classes keep the ones a note has, turn the old field into a list, and skip invalid names', () => {
    assert.deepEqual(mergeCssClasses(['wide'], 'pay-note'), ['wide', 'pay-note']);
    assert.deepEqual(mergeCssClasses('a b', 'a'), ['a', 'b']);
    assert.deepEqual(mergeCssClasses(undefined, ''), []);
    assert.deepEqual(mergeCssClasses(undefined, '1 bad'), []);
});

test('saving a pay note again keeps what the user wrote under Notes', () => {
    const first = buildPayNote([shift('a', '2026-11-02', '17:00', '22:00', 'Store A', 5, 6000)], '2026-11-01', '2026-11-30', 6000, new Date());
    assert.match(first, /\n## Notes\n/);
    const edited = `${first}Commute for 11/14 still missing.\n`;
    const fresh = buildPayNote([shift('a', '2026-11-02', '17:00', '22:00', 'Store A', 5, 6000), shift('b', '2026-11-04', '18:00', '23:00', 'Store A', 5, 6300)], '2026-11-01', '2026-11-30', 12300, new Date());
    const merged = mergePayNote(edited, fresh);
    assert.match(merged, /2026-11-04/);
    assert.match(merged, /## Notes\nCommute for 11\/14 still missing\.\n$/);
    assert.equal(mergePayNote(first, fresh), fresh);
    assert.equal(mergePayNote(null, fresh), fresh);
});

test('a pay note saved before the Notes heading keeps every line the plugin did not write', () => {
    const old = buildPayNote([shift('a', '2026-11-02', '17:00', '22:00', 'Store A', 5, 6000)], '2026-11-01', '2026-11-30', 6000, new Date()).replace(/\n## Notes\n$/, '\n');
    const fresh = buildPayNote([], '2026-11-01', '2026-11-30', 0, new Date());
    const merged = mergePayNote(`${old}\nPayslip said ¥5,800.\n`, fresh);
    assert.match(merged, /## Notes\nPayslip said ¥5,800\.\n$/);
    assert.equal((merged.match(/\| Store \|/g) || []).length, 0);
});

test('a store is known by its name or an alias', () => {
    const settings = { baseWage: 1000, morningWage: 1000, eveningWage: 1000, nightWage: 1250, holidayBonus: 0, commutingAllowance: 0,
        storeConfigs: [{ id: 'a', name: 'Café Hinata', aliases: ['ひなた'], shortName: 'ひ', colorClass: 'store-0', baseWage: 1150, morningWage: 1150, eveningWage: 1150, nightWage: 1438, holidayBonus: 0, commutingAllowance: 0, wageBands: [] }] };
    assert.ok(knowsStore(settings as never, 'Café Hinata'));
    assert.ok(knowsStore(settings as never, 'ひなた'));
    assert.ok(!knowsStore(settings as never, 'かえで書店'));
});

test('saving a pay note again keeps your own table, in an old note or one saved with Windows line endings', () => {
    const fresh = '# Pay 2026-12-01 to 2026-12-31\n\n## By store\n\n| Store | Hours |\n| --- | ---: |\n| A | 10 |\n\n## Notes\n';
    const old = '# Pay 2026-12-01 to 2026-12-31\n\n## By store\n\n| Store | Hours |\n| --- | ---: |\n| A | 9 |\n\n## Shifts\n\n| Date | Store |\n| --- | --- |\n| 2026-12-01 | A |\n\n| My check | Yen |\n| --- | ---: |\n| payslip | 12000 |\n';
    const merged = mergePayNote(old, fresh);
    assert.match(merged, /\| payslip \| 12000 \|/);
    assert.doesNotMatch(merged, /\| A \| 9 \|/, 'the old generated table goes');
    const crlf = (fresh + 'my note\n| mine | 1 |\n').replace(/\n/g, '\r\n');
    assert.match(mergePayNote(crlf, fresh), /\| mine \| 1 \|/);
});

// 2026-12-11 final review: nothing the person wrote in a pay note is lost on saving again
test('saving a pay note again keeps added properties and writing above Notes', () => {
    const first = buildPayNote([shift('a', '2026-11-02', '17:00', '22:00', 'Store A', 5, 6000)], '2026-11-01', '2026-11-30', 6000, new Date());
    const edited = first
        .replace('\n---\n', () => '\nactual_pay: 98500\ntags: [payslip]\n---\n')
        .replace('## By store', 'Checked against the slip on 12/1.\n\n## By store');
    const fresh = buildPayNote([shift('a', '2026-11-02', '17:00', '22:00', 'Store A', 5, 6000)], '2026-11-01', '2026-11-30', 6000, new Date());
    const merged = mergePayNote(edited, fresh);
    assert.match(merged, /^actual_pay: 98500$/m);
    assert.match(merged, /^tags: \[payslip\]$/m);
    assert.match(merged, /Checked against the slip on 12\/1\./);
    assert.equal((merged.match(/^estimated_pay:/gm) ?? []).length, 1);
});

test('ics: 24:00 is written as midnight of the next day, and a zero-hour shift has no end', () => {
    const lines = (start: string, end: string) => buildShiftsIcs([shift('x', '2026-12-31', start, end, 'Store A', 7, 0)], '', new Date('2026-12-01T00:00:00Z'))
        .split('\r\n').filter(line => /^DT(START|END);TZID/.test(line)).map(line => line.replace(';TZID=Asia/Tokyo', ''));
    assert.deepEqual(lines('17:00', '24:00'), ['DTSTART:20261231T170000', 'DTEND:20270101T000000']);
    assert.deepEqual(lines('17:00', '00:00'), ['DTSTART:20261231T170000', 'DTEND:20270101T000000']);
    assert.deepEqual(lines('00:00', '24:00'), ['DTSTART:20261231T000000', 'DTEND:20270101T000000']);
    assert.deepEqual(lines('24:00', '08:00'), ['DTSTART:20270101T000000', 'DTEND:20270101T080000']);
    assert.deepEqual(lines('09:00', '09:00'), ['DTSTART:20261231T090000']);
});
