import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error: the test shim, aliased to 'obsidian', adds a way to answer requests.
import { net } from 'obsidian';
import { AIParser, normalizeOvernight, parseShiftReply, shiftTimeProblem } from '../src/aiParser';
import { initialKeep, isDuplicateShift } from '../src/reviewModal';
import { WageCalculator } from '../src/wageCalculator';
import { createAiClient } from '../src/ai/kit';
import { cloneDefaultStoreConfigs } from '../src/data';

(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

const band = { baseWage: 1200, morningWage: 1300, eveningWage: 1440, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0 };
const settings = { ...band, overtimeRate: 1.25, customHolidays: [], storeConfigs: [{ name: 'A', aliases: [], wageBands: [{ effectiveFrom: '2026-01-01', ...band }] }] };
const calc = new WageCalculator(settings as unknown as ConstructorParameters<typeof WageCalculator>[0]);

/** What the review shows for one row the model returned: the row as read, its hours and wage. */
function read(startTime: string, endTime: string, date = '2026-12-12') {
    const drafts = parseShiftReply(JSON.stringify([{ date, startTime, endTime, storeName: 'A' }]), n => n);
    return drafts.map(draft => {
        const wage = calc.calculateShiftWage(draft.date, draft.startTime, draft.endTime, false, undefined, 'A');
        return { ...draft, hours: wage.totalHours, wage: wage.wageAmount };
    });
}

// Each time below already came out right before past-midnight times were handled. Row, hours and pay stay exactly so.
test('times the wage calculator already read are kept as they were, 24:00 included', () => {
    assert.deepEqual(read('20:00', '24:00'), [{ date: '2026-12-12', startTime: '20:00', endTime: '24:00', storeName: 'A', hours: 4, wage: 2 * 1440 + 2 * 1500 }]);
    assert.deepEqual(read('00:00', '24:00').map(r => [r.startTime, r.endTime, r.hours]), [['00:00', '24:00', 24]]);
    assert.deepEqual(read('22:00', '02:00').map(r => [r.date, r.startTime, r.endTime, r.hours]), [['2026-12-12', '22:00', '02:00', 4]]);
    assert.deepEqual(read('24:00', '08:00').map(r => [r.date, r.startTime, r.endTime, r.hours]), [['2026-12-12', '24:00', '08:00', 8]]);
    assert.deepEqual(read('9:00', '17:30').map(r => [r.startTime, r.endTime, r.hours]), [['09:00', '17:30', 8.5]]);
});

test('a 20:00-24:00 shift saved before is still found again when the same roster is read again', () => {
    const saved = [{ id: 's', date: '2026-12-12', startTime: '20:00', endTime: '24:00', storeName: 'A', calculatedHours: 4, calculatedWage: 5880 }];
    const [again] = parseShiftReply('[{"date":"2026-12-12","startTime":"20:00","endTime":"24:00","storeName":"A"}]', n => n);
    assert.equal(isDuplicateShift(saved, again), true);
    assert.equal(initialKeep(saved, again, []), false);
    // The same shift written 20:00-00:00 is the same moment, so it is a duplicate too.
    const [midnight] = parseShiftReply('[{"date":"2026-12-12","startTime":"20:00","endTime":"00:00","storeName":"A"}]', n => n);
    assert.equal(isDuplicateShift(saved, midnight), true);
});

test('a saved zero-hour shift does not hide a full day in roster review', () => {
    const saved = { id: 's', date: '2026-12-12', startTime: '00:00', endTime: '00:00', storeName: 'A', calculatedHours: 0, calculatedWage: 0 };
    const [full] = read('00:00', '24:00');
    assert.equal(isDuplicateShift([saved], full), false);
    assert.equal(initialKeep([saved], full, []), true);
    const savedFull = { ...saved, endTime: '24:00', calculatedHours: full.hours, calculatedWage: full.wage };
    const [zero] = read('00:00', '00:00');
    assert.equal(isDuplicateShift([savedFull], zero), false);
    assert.equal(initialKeep([savedFull], full, []), false);
    assert.equal(initialKeep([], zero, []), false);
    const previousMidnight = { ...saved, date: '2026-12-11', startTime: '24:00', endTime: '24:00' };
    assert.equal(isDuplicateShift([previousMidnight], zero), true);
    assert.equal(isDuplicateShift([previousMidnight], full), false);
});

test('a 22:00-25:00 shift saved by 1.9.2 matches the 22:00-01:00 it reads as now', () => {
    const saved = [{ id: 's', date: '2026-12-12', startTime: '22:00', endTime: '25:00', storeName: 'A', calculatedHours: NaN, calculatedWage: 0 }];
    const [again] = parseShiftReply('[{"date":"2026-12-12","startTime":"22:00","endTime":"25:00","storeName":"A"}]', n => n);
    assert.equal(isDuplicateShift(saved, again), true);
    assert.equal(initialKeep(saved, again, []), false);
});

test('rows that cannot be a real shift are kept as read and start unticked', () => {
    for (const [start, end] of [['09:00', '33:00'], ['25:00', '01:00'], ['47:00', '47:30'], ['12:60', '13:00'], ['10:00', '35:00'], ['09:00', '09:00'], ['24:00', '00:00']]) {
        const drafts = parseShiftReply(JSON.stringify([{ date: '2026-12-12', startTime: start, endTime: end, storeName: 'A' }]), n => n);
        assert.equal(drafts.length, 1, `${start}-${end} is shown, not dropped`);
        assert.deepEqual([drafts[0].startTime, drafts[0].endTime], [start, end], `${start}-${end} is shown as read`);
        assert.equal(initialKeep([], drafts[0], []), false, `${start}-${end} starts unticked`);
    }
    // Real past-midnight shifts still start ticked.
    for (const [start, end] of [['22:00', '25:00'], ['25:00', '26:30'], ['22:00', '30:00']]) {
        const [draft] = parseShiftReply(JSON.stringify([{ date: '2026-12-12', startTime: start, endTime: end, storeName: 'A' }]), n => n);
        assert.equal(initialKeep([], draft, []), true, `${start}-${end} starts ticked`);
    }
});

test('a roster name with quotes or a line break stays one quoted name in the prompt', async () => {
    let body = '';
    net.handler = (request: { body?: string }) => { body = request.body ?? ''; return { status: 200, text: JSON.stringify({ choices: [{ message: { content: '{"shifts":[]}' } }] }) }; };
    const client = createAiClient({ getSecret: () => 'K' }, undefined);
    await new AIParser(client, { provider: 'deepseek', model: 'deepseek-flash' }, cloneDefaultStoreConfigs(), new Date('2026-12-10T00:00:00+09:00'), ['佐藤 "サトちゃん"', 'a\nb']).parseText('x');
    net.handler = null;
    const content = (JSON.parse(body) as { messages: { content: string }[] }).messages[0].content;
    assert.match(content, /appears on it as: "佐藤 \\"サトちゃん\\"", "a\\nb" \(different spellings/);
});

test('two times both past midnight with the end first are not read as a 23-hour shift', () => {
    const row = { date: '2026-12-10', startTime: '26:00', endTime: '25:00' };
    const out = normalizeOvernight(row);
    assert.equal(out, row, 'left as read');
    assert.equal(shiftTimeProblem(out), 'unreadable', 'and flagged, so it starts unticked');
});

test('a 22:00–25:00 shift saved by 1.9.2 becomes 22:00–01:00 on load and is paid; reading it again finds it', () => {
    const old = { id: 'x', date: '2026-11-20', startTime: '22:00', endTime: '25:00', storeName: 'S', calculatedHours: NaN, calculatedWage: 0 };
    const now = normalizeOvernight(old);
    assert.deepEqual([now.date, now.startTime, now.endTime], ['2026-11-20', '22:00', '01:00']);
    assert.equal(isDuplicateShift([now as never], { date: '2026-11-20', startTime: '22:00', endTime: '01:00', storeName: 'S' } as never), true);
    const main = readFileSync('src/main.ts', 'utf8');
    assert.match(main, /Object\.assign\(shift, normalizeOvernight\(shift\)\);/);
    assert.match(main, /const isDuplicate = isDuplicateShift\(this\.shiftData\.shifts, newShift\);/);
});
