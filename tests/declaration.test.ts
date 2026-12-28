// The hours sheet for one employer, and the shared shift expansion the dashboard now uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moment } from 'obsidian';
import { buildDeclarationNote, declarationFileName, splitByDay, declarationRange, mergeDeclarationNote, numberedFileName, resaveTarget, storeNameResolver, summarizeDeclaration, DeclarationInput } from '../src/declaration';
import { expandShiftsInRange } from '../src/shiftRange';
import { Shift, StoreConfig, findStoreConfig, normalizeStoreConfigs } from '../src/data';

const stores: StoreConfig[] = normalizeStoreConfigs([
    { id: 'a', name: 'ローソン新宿', aliases: ['Lawson'], baseWage: 1200, morningWage: 1200, eveningWage: 1200, nightWage: 1500 },
    { id: 'b', name: '松屋高田馬場', aliases: [], baseWage: 1300, morningWage: 1300, eveningWage: 1300, nightWage: 1600 },
    { id: 'c', name: 'Cafe | Two', aliases: [], baseWage: 1250, morningWage: 1250, eveningWage: 1250, nightWage: 1500 }
] as StoreConfig[]);

// The resolver main.ts passes: the dashboard's findStoreConfig.
const displayName = storeNameResolver({ storeConfigs: stores } as never);

function shift(date: string, storeName: string, hours: number, extra: Partial<Shift> = {}): Shift {
    return { id: `${date}-${storeName}-${hours}`, date, startTime: '17:00', endTime: '21:00', storeName, calculatedHours: hours, calculatedWage: 98765, ...extra };
}

function input(shifts: Shift[], extra: Partial<DeclarationInput> = {}): DeclarationInput {
    return {
        employer: stores[0], start: '2026-12-07', end: '2026-12-13', shifts, vacationPeriods: [],
        showOtherNames: false, displayName, now: new Date('2026-12-10T03:00:00Z'), ...extra
    };
}

test('other workplaces are numbered by first appearance and their names are hidden by default', () => {
    const note = buildDeclarationNote(input([
        shift('2026-12-08', '松屋高田馬場', 4),
        shift('2026-12-07', 'Cafe | Two', 3),
        shift('2026-12-09', 'ローソン新宿', 5)
    ]));
    assert.doesNotMatch(note, /松屋|Cafe/);
    assert.match(note, /\| 日付 \| 他の勤務先1 \| 他の勤務先2 \| 他の勤務先 計 \| 当店 計 \| 当店のシフト \| 備考 \|/);
    assert.match(note, /12\/7（月） \| 3 \|  \| 3 \|  \|/);
    assert.match(note, /12\/8（火） \|  \| 4 \| 4 \|  \|/);
    assert.match(note, /12\/9（水） \|  \|  \|  \| 5 \| 17:00\u2060–\u206021:00 \|/);
    assert.match(note, /2か所（名称は伏せています）/);
    assert.match(note, /提出先：\*\* ローソン新宿 御中/);
});

test('names show only when asked, with table pipes escaped', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', 'Cafe | Two', 3)], { showOtherNames: true }));
    assert.match(note, /\| 日付 \| Cafe \\\| Two \| 他の勤務先 計 \|/);
    assert.doesNotMatch(note, /名称は伏せています/);
});

test('no wage, income or yen anywhere in the sheet', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4), shift('2026-12-08', 'ローソン新宿', 4)]));
    assert.doesNotMatch(note, /98765|¥|円|給与|時給|収入|wage|pay/i);
});

test('the sheet is one table and says it is a personal reference record with the rule source and date', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4)]));
    assert.equal(note.split('\n').filter(line => /^\| ---/.test(line)).length, 1);
    assert.match(note, /本人が自分の勤務記録から作成した参考記録です。公的な様式ではありません。/);
    assert.match(note, /１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）/);
    assert.match(note, /<https:\/\/www\.moj\.go\.jp\/isa\/applications\/procedures\/nyuukokukanri07_00003\.html>\u30002026-12-10閲覧/);
    assert.match(note, /^---\ntype: japan-work-hours-declaration\nemployer: "ローソン新宿"/);
    assert.match(note, /^cssclasses: \["jws-hours-sheet"\]$/m);
});

test('aliases count as this employer and appear as its scheduled shifts; paid leave and samples are left out', () => {
    const s = summarizeDeclaration(input([
        shift('2026-12-10', 'Lawson', 4, { startTime: '18:00', endTime: '22:00' }),
        shift('2026-12-11', '松屋高田馬場', 8, { isPaidLeave: true }),
        shift('2026-12-12', '松屋高田馬場', 5, { isSample: true })
    ]));
    assert.equal(s.otherHours, 0);
    assert.deepEqual(s.otherWorkplaces, []);
    const note = buildDeclarationNote(input([shift('2026-12-10', 'Lawson', 4, { startTime: '18:00', endTime: '22:00' })]));
    assert.match(note, /12\/10（木） \|  \| 4 \| 18:00\u2060–\u206022:00 \|/);
    assert.match(note, /この期間はありません/);
});

// Review P7 #1: the dashboard and pay give a shift whose store is not in settings to the first store
// (findStoreConfig). The sheet must agree, or the employer's own hours are handed over as another workplace's.
test('a shift with an empty or unknown store name belongs to the same store as on the dashboard', () => {
    const odd = [shift('2026-12-08', '', 5), shift('2026-12-09', '昔の店', 3), shift('2026-12-10', '  ', 2)];
    for (const s of odd) assert.equal(displayName(s.storeName), findStoreConfig({ storeConfigs: stores } as never, s.storeName).name);

    // For the first store (the dialog's default) they are its own shifts, not another workplace.
    const forFirst = summarizeDeclaration(input(odd));
    assert.equal(forFirst.otherHours, 0);
    assert.deepEqual(forFirst.otherWorkplaces, []);
    const note = buildDeclarationNote(input(odd));
    assert.doesNotMatch(note, /\|  \| 他の勤務先 計/, 'no column with an empty header');
    assert.match(note, /12\/8（火） \|  \| 5 \| 17:00/);
    assert.match(note, /計10時間（他の勤務先0時間・当店10時間）/);

    // For another store they are the first store's hours, under its name.
    const forSecond = summarizeDeclaration(input(odd, { employer: stores[1], showOtherNames: true }));
    assert.deepEqual(forSecond.otherWorkplaces, ['ローソン新宿']);
    assert.equal(forSecond.otherHours, 10);
});

test('a store removed from settings is another workplace, as pay keeps it apart; only empty or unreadable names are the first store', () => {
    // Saved with pay at a store since removed (pay keeps its old wage: knowsStore is false and the wage is set).
    const removed = shift('2026-12-08', '昔の店', 5);
    const empty = shift('2026-12-09', '', 3);
    // A name in no settings and with no pay saved: pay recalculates it at the first store, so the sheet does too.
    const unreadable = shift('2026-12-10', '読めない店', 2, { calculatedWage: 0 });
    const odd = [removed, empty, unreadable];
    const resolve = storeNameResolver({ storeConfigs: stores } as never, odd);
    assert.equal(resolve('昔の店'), '昔の店');
    assert.equal(resolve(''), 'ローソン新宿');
    assert.equal(resolve('読めない店'), 'ローソン新宿');

    const forFirst = summarizeDeclaration(input(odd, { displayName: resolve, showOtherNames: true }));
    assert.deepEqual(forFirst.otherWorkplaces, ['昔の店']);
    assert.equal(forFirst.otherHours, 5);
    const note = buildDeclarationNote(input(odd, { displayName: resolve, showOtherNames: true }));
    assert.match(note, /計10時間（他の勤務先5時間・当店5時間）/);
    assert.doesNotMatch(note, /12\/8（火） \|[^\n]*17:00/, 'the removed store is not among this store\'s scheduled shifts');
});

test('the busiest 7 days combine both sides, and every window touching the period counts', () => {
    // 6 h on each of Dec 3-6 at another shop, then 4 h here on Dec 7 and 9: Dec 3-9 holds 32 h.
    const shifts = [
        ...['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map(d => shift(d, '松屋高田馬場', 6)),
        shift('2026-12-07', 'ローソン新宿', 4),
        shift('2026-12-09', 'ローソン新宿', 4)
    ];
    // The week of Nov 30 holds four of its days, so that sheet shows it.
    const before = summarizeDeclaration(input(shifts, { start: '2026-11-30', end: '2026-12-06' }));
    assert.deepEqual(before.peak, { start: '2026-12-03', end: '2026-12-09', total: 32, other: 24, here: 8, mixesVacation: false });
    assert.match(buildDeclarationNote(input(shifts, { start: '2026-11-30', end: '2026-12-06' })), /28時間を4時間超えています/);
    // The week of Dec 7 shows it too: Dec 3-9 reaches into it, and a busy week is never left out of a sheet it touches.
    const s = summarizeDeclaration(input(shifts));
    assert.deepEqual(s.peak, { start: '2026-12-03', end: '2026-12-09', total: 32, other: 24, here: 8, mixesVacation: false });
    assert.equal(s.otherHours, 0, 'only hours inside the period are listed as the other workplaces\' total');
});

// Review P7 #4.
test('with no hours at all there is no busiest-7-days line', () => {
    const note = buildDeclarationNote(input([]));
    assert.doesNotMatch(note, /最も多い連続7日間/);
    assert.equal(summarizeDeclaration(input([shift('2026-12-20', '松屋高田馬場', 9)])).peak, null, 'hours far outside the period do not count');
});

test('a week wholly inside the vacation shows no 7-day window reaching back into term days', () => {
    const shifts = [
        ...['2026-12-21', '2026-12-22', '2026-12-23'].map(d => shift(d, '松屋高田馬場', 6)),
        shift('2026-12-28', 'ローソン新宿', 4)
    ];
    const week = { start: '2026-12-28', end: '2027-01-03', vacationPeriods: [{ start: '2026-12-24', end: '2027-01-07' }] };
    assert.equal(summarizeDeclaration(input(shifts, week)).peak, null);
    const note = buildDeclarationNote(input(shifts, week));
    assert.doesNotMatch(note, /最も多い連続7日間/);
    assert.match(note, /長期休業中（1日8時間以内）：\*\* 7日/);
});

test('across consecutive sheets every 7-day window is compared exactly once', () => {
    const inside = (ws: string, start: string, end: string) => {
        let n = 0;
        for (let i = 0; i < 7; i++) { const d = moment(ws).add(i, 'days').format('YYYY-MM-DD'); if (d >= start && d <= end) n++; }
        return n;
    };
    const weeks = [0, 1, 2].map(i => declarationRange('week', moment('2026-11-30').add(i * 7, 'days').format('YYYY-MM-DD')));
    const months = ['2026-11-15', '2026-12-15', '2027-01-15'].map(d => declarationRange('month', d));
    for (const sheets of [weeks, months]) {
        for (let ws = moment(sheets[0].end).subtract(2, 'days'); ws.isBefore(moment(sheets[2].start).subtract(3, 'days')); ws.add(1, 'day')) {
            assert.equal(sheets.filter(p => inside(ws.format('YYYY-MM-DD'), p.start, p.end) >= 4).length, 1, ws.format('YYYY-MM-DD'));
        }
    }
});

test('exactly 28 hours is within the limit', () => {
    const shifts = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map(d => shift(d, '松屋高田馬場', 4));
    assert.match(buildDeclarationNote(input(shifts)), /計28時間（他の勤務先28時間・当店0時間）、28時間まで残り0時間/);
});

test('long vacation days follow the 8-hour day and a mixed week is flagged', () => {
    const shifts = [shift('2026-12-12', '松屋高田馬場', 5), shift('2026-12-12', 'ローソン新宿', 4), shift('2026-12-08', '松屋高田馬場', 3)];
    const note = buildDeclarationNote(input(shifts, { vacationPeriods: [{ start: '2026-12-12', end: '2027-01-05' }] }));
    assert.match(note, /長期休業中（1日8時間以内）：\*\* 2日、8時間を超えた日 12\/12（土） 計9時間/);
    assert.match(note, /12\/12（土） \| 5 \| 5 \| 4 \| 17:00\u2060–\u206021:00 \| 長期休業・8時間超 \|/);
    assert.match(note, /12\/13（日） \|  \|  \|  \|  \| 長期休業 \|/);
    assert.match(note, /長期休業が混ざる週の数え方は公式ページに書かれていないため/);
});

test('a period wholly inside the vacation has no 28-hour line', () => {
    const note = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 7)], { vacationPeriods: [{ start: '2026-11-20', end: '2026-12-31' }] }));
    assert.doesNotMatch(note, /最も多い連続7日間/);
    assert.match(note, /8時間を超えた日 なし/);
});

test('week runs Monday to Sunday, month is the calendar month', () => {
    assert.deepEqual(declarationRange('week', '2026-12-10'), { start: '2026-12-07', end: '2026-12-13' });
    assert.deepEqual(declarationRange('week', '2026-12-13'), { start: '2026-12-07', end: '2026-12-13' });
    assert.deepEqual(declarationRange('month', '2027-02-14'), { start: '2027-02-01', end: '2027-02-28' });
});

test('file name keeps the store name but drops characters a file system or link cannot hold', () => {
    assert.match(declarationFileName('A/B: 店 #1', '2026-12-01', '2026-12-31'), /^勤務時間の申告 A-B- 店 -1 [0-9a-z]{1,4} 2026-12-01 to 2026-12-31\.md$/);
});

// Existing users: the dashboard's shift list comes from the shared function and must not change.
const wageSettings = {
    baseWage: 1200, morningWage: 1300, eveningWage: 1440, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0,
    overtimeRate: 1.25, customHolidays: [], storeConfigs: stores
} as never;

test('shared expansion: one-off shifts, recurring days, exceptions, date bounds and duplicates as before', () => {
    const data = {
        shifts: [
            { id: 'm1', date: '2026-12-08', startTime: '17:00', endTime: '21:00', storeName: 'ローソン新宿', calculatedHours: 0, calculatedWage: 0, breakConfirmed: true },
            { id: 'gone', date: '2026-12-09', startTime: '10:00', endTime: '12:00', storeName: '昔の店', calculatedHours: 2, calculatedWage: 2400 }
        ] as Shift[],
        recurringShifts: [
            { id: 'r-tue', dayOfWeek: 2, startTime: '17:00', endTime: '21:00', storeName: 'ローソン新宿' },
            { id: 'r-thu', dayOfWeek: 4, startTime: '09:00', endTime: '13:00', storeName: '松屋高田馬場', exceptions: ['2026-12-10'] },
            { id: 'r-sat', dayOfWeek: 6, startTime: '10:00', endTime: '14:00', storeName: '松屋高田馬場', startDate: '2026-12-13' }
        ]
    };
    const out = expandShiftsInRange(data, wageSettings, moment('2026-12-07'), moment('2026-12-13'));
    assert.deepEqual(out.map(s => `${s.id}|${s.date}|${s.calculatedHours}`), [
        'm1|2026-12-08|4',
        'gone|2026-12-09|2'
    ]);
    assert.equal(out[1].calculatedWage, 2400, 'a removed store keeps its saved pay');
    const next = expandShiftsInRange(data, wageSettings, moment('2026-12-14'), moment('2026-12-20'));
    assert.deepEqual(next.map(s => s.id), ['recurring::r-tue::2026-12-15', 'recurring::r-thu::2026-12-17', 'recurring::r-sat::2026-12-19']);
});

test('no new setting: the command keeps its choices in the dialog only', () => {
    const settingsSource = readFileSync('src/settings.ts', 'utf8');
    assert.doesNotMatch(settingsSource, /declaration|showOtherNames/i);
    const dashboardSource = readFileSync('src/dashboardView.ts', 'utf8');
    assert.match(dashboardSource, /expandShiftsInRange\(this\.plugin\.shiftData, this\.plugin\.settings, start, end\)/);
});

test('URLs are angle-bracket links, so the Japanese punctuation after them is not swallowed into the link', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4)]));
    for (const url of note.match(/https?:\/\/[^\s<>]+/g) ?? []) assert.match(url, /^https:\/\/[\x21-\x7e]+$/, url);
    assert.match(note, /<https:\/\/laws\.e-gov\.go\.jp\/law\/356M50000010054>/);
});

test('the sheet keeps its own print class first and adds the note class from settings once', () => {
    const note = buildDeclarationNote(input([], { cssClasses: ['jws-hours-sheet', 'jws-note'] }));
    assert.match(note, /^cssclasses: \["jws-hours-sheet","jws-note"\]$/m);
});

test('the sheet styles reach only the sheet and its dialog, so other notes and dialogs look the same', () => {
    const css = readFileSync('src/styles/plugin.css', 'utf8');
    const block = css.slice(css.indexOf('/* Hours at other workplaces'));
    const selectors = block.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
    for (const selector of selectors.map(s => s.trim()).filter(s => !s.startsWith('@media'))) {
        for (const part of selector.replace(/\([^)]*\)/g, '()').split(',')) assert.match(part, /jws-hours-sheet|jws-declaration-(dialog|date)/, part);
    }
});

test('two shifts here in one day share one line, with the day total in its own column', () => {
    const note = buildDeclarationNote(input([
        shift('2026-12-08', 'ローソン新宿', 3.5, { startTime: '07:00', endTime: '10:30' }),
        shift('2026-12-08', 'Lawson', 4, { startTime: '17:00', endTime: '21:00' })
    ]));
    assert.match(note, /12\/8（火） \|  \| 7\.5 \| 07:00⁠–⁠10:30、17:00⁠–⁠21:00 \|/);
});

test('more than three vacation days over 8 hours are counted in the summary and marked in the table', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
    const note = buildDeclarationNote(input(days.map(d => shift(d, '松屋高田馬場', 9)), { vacationPeriods: [{ start: '2026-12-01', end: '2027-01-05' }] }));
    assert.match(note, /8時間を超えた日 4日（表の備考欄に「8時間超」）/);
    assert.equal(note.match(/長期休業・8時間超/g)?.length, 4);
    assert.match(note, /備考の「8時間超」は他の勤務先と当店の合計で判断しています。/);
});

// Review P7 #2: saving the same employer and period again must keep what the person wrote.
const first = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 4)]));
const second = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 4), shift('2026-12-09', '松屋高田馬場', 3)], { now: new Date('2026-12-11T03:00:00Z') }));

test('saving again over an untouched sheet gives the fresh sheet', () => {
    assert.equal(mergeDeclarationNote(first, second), second);
});

test('saving again keeps the name, added notes and added properties, and updates the hours', () => {
    const edited = first
        .replace(/氏名：＿+/, '氏名：山田 花子')
        .replace('---\n\n#', 'tags:\n  - 提出済み\n---\n\n#')
        .replace(/(\| 12\/13（日）[^\n]*\n)/, '$1\n12/9 は店長に口頭で伝えました。\n')
        + '\n追記：12月分は 12/15 に提出。\n';
    const merged = mergeDeclarationNote(edited, second);
    assert.ok(merged);
    assert.match(merged, /氏名：山田 花子/);
    assert.match(merged, /作成日：2026-12-11/);
    assert.match(merged, /12\/9 は店長に口頭で伝えました。/);
    assert.match(merged, /追記：12月分は 12\/15 に提出。/);
    assert.match(merged, /^tags:\n {2}- 提出済み$/m);
    assert.match(merged, /計7時間/);
    // Saving a third time does not repeat anything.
    const again = mergeDeclarationNote(merged, second);
    assert.equal(again, merged);
});

test('a sheet whose generated lines were corrected by hand is never overwritten', () => {
    const corrected = first.replace(/(12\/8（火） \| )4( \| )4/, '$15$25');
    assert.notEqual(corrected, first);
    assert.equal(mergeDeclarationNote(corrected, second), null);
    assert.equal(mergeDeclarationNote(first.replace(/^sheet_hash: .*\n/m, ''), second), null, 'a note without the hash is not assumed to be untouched');
    assert.equal(numberedFileName('勤務時間の申告 A 2026-12-01 to 2026-12-31.md', 2), '勤務時間の申告 A 2026-12-01 to 2026-12-31 (2).md');
});

test('saving passes through the merge and falls back to a new numbered note with a notice', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    const save = main.slice(main.indexOf('async saveDeclarationNote'), main.indexOf('async exportIcs'));
    assert.match(save, /new Notice\(/);
    assert.match(save, /displayName: storeNameResolver\(this\.settings, \[\.\.\.this\.shiftData\.shifts, \.\.\.shifts\]\)/);
    assert.match(save, /resaveTarget\(/);
    assert.doesNotMatch(save, /writeVaultFile\(name, (content|fresh)\)/, 'never a bare overwrite of the existing sheet');
});

test('a corrected sheet saved again updates the newest untouched numbered copy instead of adding (3), (4), …', () => {
    const name = '勤務時間の申告 A 2026-12-01 to 2026-12-31.md';
    const corrected = first.replace(/(12\/8（火） \| )4( \| )4/, '$15$25');
    // Main note corrected by hand, (2) as the plugin wrote it: (2) is updated.
    let files = new Map([[name, corrected], [numberedFileName(name, 2), first]]);
    let target = resaveTarget(name, f => files.get(f) ?? null, second);
    assert.equal(target.path, numberedFileName(name, 2));
    assert.equal(target.content, mergeDeclarationNote(first, second));
    assert.equal(target.created, false);
    // Saving the same again lands on (2) again.
    files.set(target.path, target.content);
    assert.equal(resaveTarget(name, f => files.get(f) ?? null, second).path, numberedFileName(name, 2));
    // (2) corrected too: a new (3), with the fresh sheet.
    files = new Map([[name, corrected], [numberedFileName(name, 2), corrected]]);
    target = resaveTarget(name, f => files.get(f) ?? null, second);
    assert.deepEqual(target, { path: numberedFileName(name, 3), content: second, created: true });
    // Untouched main note: merged in place, as before.
    target = resaveTarget(name, f => (f === name ? first : null), second);
    assert.deepEqual(target, { path: name, content: mergeDeclarationNote(first, second), created: false });
    // No note yet.
    assert.deepEqual(resaveTarget(name, () => null, second), { path: name, content: second, created: true });
});

test('the printed table can never be wider than the page', () => {
    const css = readFileSync('src/styles/plugin.css', 'utf8');
    const print = css.slice(css.indexOf('@media print', css.indexOf('/* Hours at other workplaces')));
    assert.match(print, /\.print \.jws-hours-sheet table \{ width: 100%; table-layout: fixed; \}/);
    assert.match(print, /table th \{[^}]*white-space: normal; overflow-wrap: anywhere;/);
});

test('two stores whose names differ only in characters a file name cannot hold get two files', () => {
    assert.notEqual(declarationFileName('A/B', '2026-12-07', '2026-12-13'), declarationFileName('A-B', '2026-12-07', '2026-12-13'));
    assert.equal(declarationFileName('A-B', '2026-12-07', '2026-12-13'), '勤務時間の申告 A-B 2026-12-07 to 2026-12-13.md', 'a name that needs no change keeps its file name');
});

test('an emptied period is not saved as the last one picked', () => {
    const modal = readFileSync('src/declarationModal.ts', 'utf8');
    assert.doesNotMatch(modal, /value \|\| date;/);
});

test('hours stored rounded to two places add up to whole minutes: six times 4 h 40 min is exactly 28', () => {
    const six = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'].map(d => shift(d, '松屋高田馬場', 4.67));
    const sum = summarizeDeclaration(input(six));
    assert.equal(sum.peak?.total, 28);
});

test('a night shift counts on the days it was worked: 22:00–06:00 is 2 h on its date and 6 h the next day', () => {
    const night = { ...shift('2026-12-14', '松屋高田馬場', 8), startTime: '22:00', endTime: '06:00' };
    const pieces = splitByDay(night as never);
    assert.deepEqual(pieces.map((p: { date: string; startTime: string; endTime: string; calculatedHours: number }) => [p.date, p.startTime, p.endTime, p.calculatedHours]), [['2026-12-14', '22:00', '24:00', 2], ['2026-12-15', '00:00', '06:00', 6]]);
    const day = { ...shift('2026-12-15', '松屋高田馬場', 5), startTime: '12:00', endTime: '17:00' };
    const s = summarizeDeclaration(input([night, day] as never, { start: '2026-12-15', end: '2026-12-21', vacationPeriods: [{ start: '2026-12-01', end: '2026-12-31' }] }));
    assert.deepEqual(s.vacationDaysOver.map((d: { date: string; hours: number }) => [d.date, d.hours]), [['2026-12-15', 11]]);
});

const vacation = { vacationPeriods: [{ start: '2026-12-07', end: '2026-12-13' }] };
const night = shift('2026-12-12', stores[0].name, 9, { startTime: '22:00', endTime: '07:00' });

test('vacation night: 22:00–07:00 warns on the start date', () => {
    const data = input([Object.freeze(night)], vacation);
    const s = summarizeDeclaration(data);
    assert.deepEqual(s.vacationDaysOver.map(d => [d.date, d.hours]), [['2026-12-12', 9]]);
    assert.deepEqual([...s.hereByDay.values()].map(rows => rows[0].calculatedHours), [2, 7]);
    const note = buildDeclarationNote(data);
    assert.match(note, /12\/12（土）.*9時間/);
    assert.match(note, /日をまたぐ勤務は開始日に計上/);
    assert.match(note, /12\/12（土） \| .*長期休業・8時間超/);
    assert.doesNotMatch(note, /12\/13（日） \| .*8時間超/);
    assert.equal(mergeDeclarationNote(note, note), note);
});

test('vacation night: a recorded hour leaves exactly 8 h', () => {
    const saved = { ...night, breakMinutes: 60 };
    const shifts = expandShiftsInRange({ shifts: [saved], recurringShifts: [] }, wageSettings, moment(night.date), moment(night.date));
    assert.equal(shifts[0].calculatedHours, 8);
    assert.deepEqual(summarizeDeclaration(input(shifts, vacation)).vacationDaysOver, []);
    assert.equal(saved.calculatedHours, 9);
});

test('vacation night: two separate 5 h shifts stay separate', () => {
    const shifts = [
        shift('2026-12-12', stores[0].name, 5, { startTime: '18:00', endTime: '23:00' }),
        shift('2026-12-13', stores[0].name, 5, { startTime: '01:00', endTime: '06:00' })
    ];
    assert.deepEqual(summarizeDeclaration(input(shifts, vacation)).vacationDaysOver, []);
});

test('vacation night: only the start date qualifies', () => {
    const last = input([night], { ...vacation, end: night.date });
    assert.equal(summarizeDeclaration(last).vacationDaysOver.length, 1);
    assert.equal(summarizeDeclaration(last).hereByDay.size, 1);
    assert.deepEqual(summarizeDeclaration(input([night], { ...vacation, start: '2026-12-13' })).vacationDaysOver, []);
    const term = summarizeDeclaration(input([night], { vacationPeriods: [{ start: '2026-12-13', end: '2026-12-31' }] }));
    assert.deepEqual(term.vacationDaysOver, []);
    assert.equal(term.peak?.total, 9);
});

test('vacation night: label 18:00–03:00 as 日またぎ勤務', () => {
    const evening = { ...night, startTime: '18:00', endTime: '03:00' };
    const note = buildDeclarationNote(input([evening], vacation));
    assert.match(note, /12\/12（土） 日またぎ勤務9時間/);
    assert.doesNotMatch(note, /夜勤/);
});

test('vacation night: explain both combined hours and overnight counting', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-09'].map(date =>
        shift(date, stores[0].name, 9, { startTime: '09:00', endTime: '18:00' }));
    for (const shifts of [[night, days[0]], [night, ...days]]) {
        const note = buildDeclarationNote(input(shifts, vacation));
        assert.match(note, /長期休業中の「計」は他の勤務先と当店の合計です。/);
        assert.match(note, /「8時間超」は1日の合計または1回の勤務で判断します。日をまたぐ勤務は開始日に計上し、表の時間は日付ごとに分けています。/);
    }
});

test('vacation night: keep a separate daily excess', () => {
    const day = shift(night.date, stores[0].name, 8, { startTime: '09:00', endTime: '17:00' });
    const data = input([night, day], vacation);
    assert.deepEqual(summarizeDeclaration(data).vacationDaysOver.map(d => [d.date, d.hours]), [[night.date, 10]]);
    assert.match(buildDeclarationNote(data), /12\/12（土） 計10時間 日またぎ勤務9時間/);
    const same = input([night, { ...day, startTime: '10:00', calculatedHours: 7 }], vacation);
    assert.match(buildDeclarationNote(same), /12\/12（土） 計9時間 日またぎ勤務9時間/);
});

// 2026-12-11 Gemini re-review
test('a mixed week whose only day in the period is a long-vacation day is still checked against 28 hours', () => {
    const shifts = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map(d => shift(d, '松屋高田馬場', 6));
    shifts.push(shift('2026-12-14', 'ローソン新宿', 8));
    const s = summarizeDeclaration(input(shifts, { start: '2026-12-14', end: '2026-12-20', vacationPeriods: [{ start: '2026-12-14', end: '2026-12-31' }] }));
    assert.equal(s.peak?.total, 32);
    assert.equal(s.peak?.mixesVacation, true);
});

test('the sheet says how the busiest 7 days were picked, as it picks them', () => {
    const note = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 7)]));
    assert.doesNotMatch(note, /4日以上/);
    assert.match(note, /対象期間の授業期間の日を1日でも含む7日間/);
});

test('a shift with the same start and end is not split into a made-up day', () => {
    const pieces = splitByDay(shift('2026-12-14', 'ローソン新宿', 0, { startTime: '09:00', endTime: '09:00' }));
    assert.equal(pieces.length, 1);
    assert.equal(pieces[0].date, '2026-12-14');
});

test('the sheet loads the night shift that ends on the first day of its earliest window', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    assert.match(main, /expandShiftsInRange\(this\.shiftData, this\.settings, moment\(start, 'YYYY-MM-DD'\)\.subtract\(7, 'days'\)/);
    const night = shift('2026-11-30', '松屋高田馬場', 8, { startTime: '22:00', endTime: '06:00' });
    const rest = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map(d => shift(d, '松屋高田馬場', 5));
    const s = summarizeDeclaration(input([night, ...rest, shift('2026-12-07', 'ローソン新宿', 4)]));
    assert.equal(s.peak?.total, 30);
});

// 2026-12-11 patch rule: nothing the person corrected is overwritten
test('a sheet whose hours property was corrected by hand is not overwritten, and a $$ in a property stays', () => {
    assert.equal(mergeDeclarationNote(first.replace(/^other_hours: .*$/m, 'other_hours: 99'), second), null);
    const withPrice = first.replace('---\n\n#', () => 'note: costs $$5\n---\n\n#');
    const merged = mergeDeclarationNote(withPrice, second);
    assert.ok(merged);
    assert.match(merged, /^note: costs \$\$5$/m);
});

test('the sheet says how breaks were counted: confirmed ones taken off, unconfirmed days as scheduled', () => {
    const note = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 7)]));
    assert.match(note, /休憩時間は、確認済みの日は差し引き、未確認の日はシフトどおりの時間で数えています。/);
    assert.doesNotMatch(note, /休憩時間と有給休暇は含めていません/);
});
