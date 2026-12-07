import test from 'node:test';
import assert from 'node:assert/strict';
import { formatHM, formatHMWords, recentPatterns, shortTime, splitEarned } from '../src/overview';
import { Shift } from '../src/data';

const s = (date: string, startTime: string, endTime: string, storeName: string, wage: number, extra: Partial<Shift> = {}): Shift =>
    ({ id: `${date}${startTime}`, date, startTime, endTime, storeName, calculatedHours: 0, calculatedWage: wage, ...extra });

test('hours print as h:mm and in words', () => {
    assert.equal(formatHM(7.75), '7:45');
    assert.equal(formatHM(20.25), '20:15');
    assert.equal(formatHM(0), '0:00');
    assert.equal(formatHM(-1.5), '1:30');
    assert.equal(formatHM(5.2666), '5:16');
    assert.equal(formatHMWords(7.75, true), '7 小时 45 分');
    assert.equal(formatHMWords(8, true), '8 小时');
    assert.equal(formatHMWords(0.5, false), '30 min');
    assert.equal(formatHMWords(2.25, false), '2 h 15 m');
});

test('pay counts as worked once the shift has ended', () => {
    const shifts = [
        s('2026-12-05', '10:00', '16:00', 'A', 100),
        s('2026-12-07', '09:00', '12:00', 'A', 10),
        s('2026-12-07', '17:00', '22:00', 'A', 20),
        s('2026-12-07', '22:00', '02:00', 'A', 40),
        s('2026-12-09', '18:00', '22:00', 'A', 1000)
    ];
    assert.deepEqual(splitEarned(shifts, '2026-12-07', '13:00'), { earned: 110, ahead: 1060 });
    assert.deepEqual(splitEarned(shifts, '2026-12-07', '23:00'), { earned: 130, ahead: 1040 });
    assert.deepEqual(splitEarned(shifts, '2026-12-08', '00:00'), { earned: 170, ahead: 1000 });
});

test('the most worked shifts come first, newest among equals, without samples or paid leave', () => {
    const shifts = [
        s('2026-11-02', '17:00', '22:00', 'Café', 0),
        s('2026-11-09', '17:00', '22:00', 'Café', 0),
        s('2026-11-07', '10:00', '16:00', 'Books', 0, { breakMinutes: 45 }),
        s('2026-11-14', '10:00', '16:00', 'Books', 0, { breakMinutes: 45 }),
        s('2026-11-21', '10:00', '16:00', 'Books', 0, { breakMinutes: 45 }),
        s('2026-11-25', '18:00', '22:00', 'Café', 0),
        s('2026-12-01', '17:00', '22:00', 'Sample', 0, { isSample: true }),
        s('2026-12-02', '00:00', '00:00', 'Café', 0, { isPaidLeave: true })
    ];
    const rows = recentPatterns(shifts, 3);
    assert.deepEqual(rows.map(r => `${r.storeName} ${r.startTime}-${r.endTime} ${r.count}`), ['Books 10:00-16:00 3', 'Café 17:00-22:00 2', 'Café 18:00-22:00 1']);
    assert.equal(rows[0].breakMinutes, 45);
    assert.equal(rows[1].last, '2026-11-09');
    assert.deepEqual(recentPatterns([]), []);
});

test('chip times drop zero minutes', () => {
    assert.equal(shortTime('17:00'), '17');
    assert.equal(shortTime('09:00'), '9');
    assert.equal(shortTime('17:30'), '17:30');
    assert.equal(shortTime('09:30'), '9:30');
});
